import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '../ui/primitives';
import type { Entity, WorkspaceFile } from '../../types';
import {
  previewFile,
  saveFile,
  searchFile,
  type FilePreview,
  type FileSearch,
} from '../../api/live';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function highlight(text: string, needle: string): ReactNode {
  const query = needle.trim();
  if (!query) return text;
  const lower = text.toLowerCase();
  const target = query.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lower.indexOf(target);
  while (index !== -1) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(
      <mark className="file-preview__match" key={`${index}-${cursor}`}>
        {text.slice(index, index + query.length)}
      </mark>,
    );
    cursor = index + query.length;
    index = lower.indexOf(target, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text;
}

export function FilePreviewDetail({
  entity,
  entities,
  onSelectEntity,
  sessionId,
  kindLabel,
  file,
  onBack,
  onRefresh,
}: {
  entity: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  sessionId: string;
  kindLabel: string;
  file?: WorkspaceFile;
  onBack: () => void;
  onRefresh?: () => void;
}) {
  const path = propValue(entity, 'Path') || entity.name;
  const embedded = file && !file.missing ? file : undefined;
  const fullDocument = kindLabel === 'POC' || kindLabel === 'Report';
  const previewLimit = fullDocument ? null : 1000;
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<FileSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const canEdit =
    kindLabel === 'POC' && Boolean(embedded) && embedded?.kind !== 'binary';

  useEffect(() => {
    if (embedded) {
      const all = embedded.content.split('\n');
      const previewLines =
        previewLimit === null ? all : all.slice(0, previewLimit);
      setPreview({
        ok: true,
        path: embedded.path,
        name: embedded.name,
        source: embedded.generatedBy,
        size: embedded.bytes,
        lines: previewLines,
        truncated: previewLimit !== null && all.length > previewLimit,
      });
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    previewFile(sessionId, path)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((exc: unknown) => {
        if (!cancelled) setError(exc instanceof Error ? exc.message : String(exc));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [embedded, previewLimit, path, sessionId]);

  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setSearch(null);
      setSearchError(null);
      setSearching(false);
      return;
    }
    if (embedded) {
      const all = embedded.content.split('\n');
      const lowered = needle.toLowerCase();
      const matches = all
        .map((text, index) => ({ line: index + 1, text }))
        .filter((match) => match.text.toLowerCase().includes(lowered));
      setSearch({
        ok: true,
        path: embedded.path,
        name: embedded.name,
        source: embedded.generatedBy,
        size: embedded.bytes,
        query: needle,
        matches: matches.slice(0, 200),
        truncated: matches.length > 200,
        scanned: all.length,
      });
      setSearchError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearch(null);
    setSearchError(null);
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchFile(sessionId, path, needle)
        .then((result) => {
          if (!cancelled) setSearch(result);
        })
        .catch((exc: unknown) => {
          if (!cancelled) {
            setSearchError(exc instanceof Error ? exc.message : String(exc));
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [embedded, path, query, sessionId]);

  const isSearch = query.trim().length > 0;

  const startEdit = () => {
    if (!embedded) return;
    setDraft(embedded.content);
    setEditing(true);
    setSaveError(null);
  };

  const cancelEdit = () => {
    setEditing(false);
    setDraft('');
    setSaveError(null);
  };

  const save = async () => {
    if (!embedded || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveFile(sessionId, embedded.path, draft);
      setEditing(false);
      onRefresh?.();
    } catch (exc) {
      setSaveError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  };

  const properties = ([
    ['Path', path],
    ['Type', propValue(entity, 'Type')],
    ['Created', propValue(entity, 'Created')],
    ['Source', preview?.source || propValue(entity, 'Source')],
    ['Size', preview ? formatSize(preview.size) : ''],
    ['Preview', preview ? `${preview.lines.length} lines` : ''],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail file-preview-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={entity} />
        <div className="machine-detail__identity">
          <div className="eyebrow">{kindLabel.toUpperCase()}</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title={`Back to ${kindLabel.toLowerCase()}s`}
            >
              {entity.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">{path}</div>
        </div>
        {canEdit && !editing ? (
          <div className="file-preview__head-actions">
            <Button size="sm" variant="ghost" onClick={startEdit}>
              Edit
            </Button>
          </div>
        ) : null}
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>{kindLabel} properties</span>
          <span className="machine-detail__rule" />
        </div>
        <div className="machine-detail__props">
          {properties.map(([label, value]) => (
            <div className="machine-detail__prop" key={label}>
              <span className="machine-detail__prop-label">{label}</span>
              <span className="machine-detail__prop-value">{value}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>{editing ? 'Edit POC' : isSearch ? 'Search results' : 'First lines'}</span>
          <span className="machine-detail__rule" />
        </div>
        {editing ? (
          <div className="file-preview__editor">
            <textarea
              className="file-preview__textarea"
              value={draft}
              disabled={saving}
              spellCheck={false}
              onChange={(event) => {
                setDraft(event.target.value);
                setSaveError(null);
              }}
            />
            <div className="file-preview__editor-actions">
              <Button size="sm" variant="ghost" onClick={cancelEdit} disabled={saving}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={() => void save()} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
            {saveError ? (
              <div className="file-preview__note file-preview__note--error">
                {saveError}
              </div>
            ) : null}
          </div>
        ) : (
          <>
        <label className="file-preview__search">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter lines…"
            spellCheck={false}
            aria-label="Filter file lines"
          />
          <span className="file-preview__search-count">
            {searching
              ? 'searching…'
              : search
                ? `${search.matches.length}${search.truncated ? '+' : ''} matches`
                : ''}
          </span>
        </label>
        {isSearch ? (
          searching ? (
            <div className="machine-detail__empty">Searching…</div>
          ) : searchError ? (
            <div className="machine-detail__empty">{searchError}</div>
          ) : search && search.matches.length ? (
            <>
              <div className="file-preview__code">
                {search.matches.map((match) => (
                  <div className="file-preview__line" key={match.line}>
                    <span className="file-preview__line-no">{match.line}</span>
                    <span className="file-preview__line-text">
                      {highlight(match.text, query)}
                    </span>
                  </div>
                ))}
              </div>
              {search.truncated ? (
                <div className="file-preview__note">
                  Showing the first {search.matches.length} matches; refine the filter.
                </div>
              ) : null}
            </>
          ) : (
            <div className="machine-detail__empty">
              No lines match “{query.trim()}”.
            </div>
          )
        ) : loading ? (
          <div className="machine-detail__empty">Loading first lines…</div>
        ) : error ? (
          <div className="machine-detail__empty">{error}</div>
        ) : preview && preview.lines.length ? (
          <>
            <div className="file-preview__code">
              {preview.lines.map((line, index) => (
                <div className="file-preview__line" key={index}>
                  <span className="file-preview__line-no">{index + 1}</span>
                  <span className="file-preview__line-text">{line || ' '}</span>
                </div>
              ))}
            </div>
            {preview.truncated ? (
              <div className="file-preview__note">
                Showing the first {preview.lines.length} lines.
              </div>
            ) : null}
          </>
        ) : (
          <div className="machine-detail__empty">The file is empty.</div>
        )}
          </>
        )}
      </section>

      <ConnectionsSection
        entity={entity}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}