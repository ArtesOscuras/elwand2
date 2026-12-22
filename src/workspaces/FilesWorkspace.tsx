import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  Search,
} from 'lucide-react';
import type { WorkspaceFile } from '../types';
import {
  FILE_KIND_ICON,
  FILE_KIND_LABEL,
} from '../lib/fileMeta';
import { MarkdownDoc } from '../components/markdown/MarkdownDoc';
import { Tag } from '../components/ui/primitives';

type TreeNode =
  | {
      type: 'folder';
      name: string;
      path: string;
      children: TreeNode[];
      count: number;
    }
  | {
      type: 'file';
      name: string;
      path: string;
      file: WorkspaceFile;
    };

const FILE_TREE_KEY = 'nice-elwand-files-expanded-v2';

function expandedFromStorage(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FILE_TREE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function countFiles(folder: TreeNode & { type: 'folder' }): number {
  return folder.children.reduce(
    (total, child) =>
      total + (child.type === 'file' ? 1 : countFiles(child)),
    0,
  );
}

function buildTree(files: WorkspaceFile[]): TreeNode & { type: 'folder' } {
  const root: TreeNode & { type: 'folder' } = {
    type: 'folder',
    name: '',
    path: '',
    children: [],
    count: 0,
  };

  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const path = parts.slice(0, index + 1).join('/');
      let child = node.children.find(
        (item): item is TreeNode & { type: 'folder' } =>
          item.type === 'folder' && item.path === path,
      );
      if (!child) {
        child = {
          type: 'folder',
          name: parts[index],
          path,
          children: [],
          count: 0,
        };
        node.children.push(child);
      }
      node = child;
    }
    node.children.push({
      type: 'file',
      name: parts[parts.length - 1],
      path: file.path,
      file,
    });
  }

  const sort = (folder: TreeNode & { type: 'folder' }) => {
    folder.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of folder.children) {
      if (child.type === 'folder') sort(child);
    }
    folder.count = countFiles(folder);
  };
  sort(root);
  return root;
}

function CodeView({ file }: { file: WorkspaceFile }) {
  const lines = file.content.split('\n');
  return (
    <div className="code-view">
      {lines.map((line, index) => {
        const hash = line.indexOf('#');
        const slash = line.indexOf('//');
        let commentAt = -1;
        if (hash >= 0 && (slash < 0 || hash < slash)) commentAt = hash;
        else if (slash >= 0) commentAt = slash;
        return (
          <div className="code-line" key={index}>
            <span className="code-line__no">{index + 1}</span>
            <span className="code-line__text">
              {commentAt >= 0 ? (
                <>
                  <span>{line.slice(0, commentAt)}</span>
                  <span className="code-comment">{line.slice(commentAt)}</span>
                </>
              ) : (
                line || ' '
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function BinaryView({ file }: { file: WorkspaceFile }) {
  const rows = Array.from({ length: 28 }, (_, row) => {
    const offset = (row * 16).toString(16).padStart(8, '0');
    const bytes = Array.from({ length: 16 }, (_, col) => {
      const value = (row * 37 + col * 13 + 11) % 256;
      return value.toString(16).padStart(2, '0');
    });
    const ascii = Array.from({ length: 16 }, (_, col) => {
      const value = (row * 37 + col * 13 + 11) % 256;
      return value >= 32 && value <= 126 ? String.fromCharCode(value) : '.';
    }).join('');
    return `${offset}  ${bytes.slice(0, 8).join(' ')}  ${bytes
      .slice(8)
      .join(' ')}  |${ascii}|`;
  });
  return (
    <div className="binary-view">
      <div className="binary-view__meta">
        {file.name} · {file.size} · binary content not rendered
      </div>
      <pre>{rows.join('\n')}</pre>
    </div>
  );
}

function FilePreview({ file }: { file: WorkspaceFile }) {
  const isMarkdown = file.kind === 'markdown';
  const isCode = !isMarkdown && file.kind !== 'binary';
  const previewLines = file.content.split('\n').length;
  const truncated = file.lines > previewLines;

  const download = () => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = file.name;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="files__preview">
      <div className="files__preview-head">
        <div className="files__preview-title">
          <span className="files__path">{file.path}</span>
          <span className="files__preview-sub">
            {FILE_KIND_LABEL[file.kind]} · {file.size} · {file.lines.toLocaleString()} lines · updated {file.updated}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              void navigator.clipboard?.writeText(
                file.absolutePath || file.path,
              );
            }}
          >
            <Copy size={11} /> Path
          </button>
          <button type="button" className="btn btn--sm" onClick={download}>
            <Download size={11} /> Download
          </button>
        </div>
      </div>

      <div className="files__preview-body" key={file.path}>
        {file.missing ? (
          <div className="files__missing">
            <strong>Content not embedded</strong>
            <span>
              This file is referenced by the session, but its bytes are not inside
              session.json. Re-export the session with the workingdirectory/ folder
              to preview the real content.
            </span>
          </div>
        ) : null}
        {isMarkdown ? (
          <MarkdownDoc content={file.content} />
        ) : file.kind === 'binary' ? (
          <BinaryView file={file} />
        ) : isCode ? (
          <CodeView file={file} />
        ) : null}
        {truncated ? (
          <div className="files__truncated">
            Previewing {previewLines.toLocaleString()} of {file.lines.toLocaleString()} lines · full file lives in the session working directory
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TreeRows({
  node,
  depth,
  expanded,
  onToggle,
  selectedPath,
  onSelect,
  query,
}: {
  node: TreeNode & { type: 'folder' };
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  selectedPath: string;
  onSelect: (path: string) => void;
  query: string;
}) {
  const isOpen = expanded.has(node.path);

  return (
    <div>
      {node.path ? (
        <div
          className="file-row file-row--folder"
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => onToggle(node.path)}
          role="treeitem"
          aria-expanded={isOpen}
          tabIndex={0}
        >
          <span className="file-row__chevron">
            {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </span>
          <Folder size={13} className="file-row__icon" />
          <span className="file-row__name">{node.name}</span>
          <span className="file-row__size">{node.count}</span>
        </div>
      ) : null}
      {isOpen || !node.path
        ? node.children.map((child) =>
            child.type === 'folder' ? (
              <TreeRows
                key={child.path}
                node={child}
                depth={node.path ? depth + 1 : depth}
                expanded={expanded}
                onToggle={onToggle}
                selectedPath={selectedPath}
                onSelect={onSelect}
                query={query}
              />
            ) : (
              <div
                key={child.path}
                className={`file-row ${selectedPath === child.path ? 'is-active' : ''}`}
                data-file-path={child.path}
                style={{ paddingLeft: 8 + (node.path ? depth + 1 : depth) * 12 + 14 }}
                onClick={() => onSelect(child.path)}
                role="treeitem"
                aria-selected={selectedPath === child.path}
                tabIndex={0}
              >
                {(() => {
                  const Icon = FILE_KIND_ICON[child.file.kind];
                  return <Icon size={12} className="file-row__icon" />;
                })()}
                <span className="file-row__name">{child.name}</span>
                <span className="file-row__size">{child.file.size}</span>
              </div>
            ),
          )
        : null}
    </div>
  );
}

export function FilesWorkspace({
  files,
  selectedPath,
  onSelect,
}: {
  files: WorkspaceFile[];
  selectedPath: string;
  onSelect: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(expandedFromStorage);
  const [query, setQuery] = useState('');
  const treeBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(FILE_TREE_KEY, JSON.stringify([...expanded]));
    } catch {
      // ignore unavailable storage
    }
  }, [expanded]);

  useEffect(() => {
    const rows = treeBodyRef.current?.querySelectorAll<HTMLElement>('[data-file-path]');
    if (!rows) return;
    for (const row of rows) {
      if (row.dataset.filePath === selectedPath) {
        row.scrollIntoView({ block: 'nearest' });
        break;
      }
    }
  }, [selectedPath, expanded, query, files]);

  const tree = useMemo(() => buildTree(files), [files]);
  const selected = files.find((file) => file.path === selectedPath) ?? files[0];
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return files.filter((file) =>
      `${file.path} ${file.kind} ${file.tags.join(' ')}`.toLowerCase().includes(q),
    );
  }, [files, query]);

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="files">
      <aside className="files__tree" aria-label="Working directory">
        <div className="files__tree-head">
          <span className="eyebrow">Working directory</span>
          <span className="mono" style={{ fontSize: 'var(--fs-8)', color: 'var(--text-muted)' }}>
            {files.length}
          </span>
        </div>
        <label className="search files__search">
          <Search size={12} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter files…"
            spellCheck={false}
            aria-label="Filter files"
          />
        </label>
        <div className="files__tree-body" role="tree" ref={treeBodyRef}>
          {query.trim() ? (
            matches.length ? (
              matches.map((file) => {
                const Icon = FILE_KIND_ICON[file.kind];
                return (
                  <div
                    key={file.path}
                    className={`file-row ${selectedPath === file.path ? 'is-active' : ''}`}
                    data-file-path={file.path}
                    onClick={() => onSelect(file.path)}
                  >
                    <Icon size={12} className="file-row__icon" />
                    <span className="file-row__name">{file.path}</span>
                  </div>
                );
              })
            ) : (
              <div className="empty">No files match</div>
            )
          ) : (
            <TreeRows
              node={tree}
              depth={0}
              expanded={expanded}
              onToggle={toggle}
              selectedPath={selectedPath}
              onSelect={onSelect}
              query={query}
            />
          )}
        </div>
        <div className="files__tree-foot">
          <span>{files.length} files</span>
          <span>·</span>
          <span>{files.filter((file) => !file.missing).length} with content</span>
        </div>
      </aside>

      {selected ? (
        <FilePreview file={selected} />
      ) : (
        <div className="empty">Select a file</div>
      )}
    </div>
  );
}
