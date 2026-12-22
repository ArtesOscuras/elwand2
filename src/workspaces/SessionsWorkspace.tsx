import { useMemo, useState } from 'react';
import {
  Check,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { SessionMeta } from '../data/types';
import { Button, StatusDot, Tag } from '../components/ui/primitives';

type Dialog =
  | { type: 'create' }
  | { type: 'rename'; session: SessionMeta }
  | { type: 'import' }
  | { type: 'delete'; session: SessionMeta }
  | null;

function formatUpdated(value: string): string {
  if (!value) return '—';
  const text = value.replace('T', ' ');
  return text.length >= 16 ? text.slice(0, 16) : text;
}

export function SessionsWorkspace({
  sessions,
  activeId,
  selectedId,
  onSelect,
  onCreate,
  onActivate,
  onRename,
  onDelete,
  onImport,
  busy,
  error,
  onClearError,
}: {
  sessions: SessionMeta[];
  activeId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: (payload: { name: string; target: string; notes: string }) => void;
  onActivate: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onImport: (path: string) => void;
  busy: boolean;
  error: string | null;
  onClearError: () => void;
}) {
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [notes, setNotes] = useState('');
  const [importPath, setImportPath] = useState('file.zip');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((session) =>
      `${session.name} ${session.id} ${session.target} ${session.notes}`
        .toLowerCase()
        .includes(q),
    );
  }, [sessions, query]);

  const openCreate = () => {
    onClearError();
    setName('');
    setTarget('');
    setNotes('');
    setDialog({ type: 'create' });
  };

  const openRename = (session: SessionMeta) => {
    onClearError();
    setName(session.name);
    setDialog({ type: 'rename', session });
  };

  const openImport = () => {
    onClearError();
    setImportPath('file.zip');
    setDialog({ type: 'import' });
  };

  const submit = () => {
    if (!dialog) return;
    if (dialog.type === 'create') {
      onCreate({ name: name.trim(), target: target.trim(), notes: notes.trim() });
    } else if (dialog.type === 'rename') {
      onRename(dialog.session.id, name.trim());
    } else if (dialog.type === 'import') {
      onImport(importPath.trim());
    } else if (dialog.type === 'delete') {
      onDelete(dialog.session.id);
    }
    setDialog(null);
  };

  return (
    <div className="sessions">
      <div className="toolbar">
        <label className="search sessions__search">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search sessions…"
            spellCheck={false}
            aria-label="Search sessions"
          />
        </label>
        <span className="toolbar__count">
          {filtered.length} of {sessions.length} sessions
        </span>
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="primary" onClick={openCreate} disabled={busy}>
          <Plus size={12} /> New session
        </Button>
        <Button size="sm" onClick={openImport} disabled={busy}>
          <Upload size={12} /> Import ZIP
        </Button>
      </div>

      {error ? (
        <div className="session-error">
          <span>{error}</span>
          <button type="button" className="icon-btn" onClick={onClearError} aria-label="Dismiss">
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div className="sessions__body">
        <div className="table-wrap">
          <table className="table sessions__table">
            <thead>
              <tr>
                <th style={{ width: 22 }} />
                <th>Name</th>
                <th style={{ width: 190 }}>Target</th>
                <th style={{ width: 150 }}>Updated</th>
                <th style={{ width: 240 }}>Session ID</th>
                <th style={{ width: 210 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((session) => {
                const active = session.id === activeId;
                return (
                  <tr
                    key={session.id}
                    className={selectedId === session.id ? 'is-selected' : ''}
                    onClick={() => onSelect(session.id)}
                    onDoubleClick={() => {
                      if (!active) onActivate(session.id);
                    }}
                  >
                    <td>
                      <StatusDot status={active ? 'online' : 'unknown'} />
                    </td>
                    <td>
                      <span className="cell-name">
                        {session.name}
                        {active ? <Tag solid>active</Tag> : null}
                      </span>
                    </td>
                    <td className="cell-sub">{session.target || '—'}</td>
                    <td className="cell-sub">{formatUpdated(session.updated)}</td>
                    <td className="cell-sub mono">{session.id}</td>
                    <td>
                      <span className="session-actions">
                        {active ? (
                          <span className="session-actions__active">
                            <Check size={11} /> current
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              onActivate(session.id);
                            }}
                            disabled={busy}
                          >
                            <Play size={11} /> Activate
                          </Button>
                        )}
                        <Button
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            openRename(session);
                          }}
                          disabled={busy}
                        >
                          <Pencil size={11} /> Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={(event) => {
                            event.stopPropagation();
                            onClearError();
                            setDialog({ type: 'delete', session });
                          }}
                          disabled={busy || active}
                          title={active ? 'Switch to another session first' : 'Delete session'}
                        >
                          <Trash2 size={11} /> Delete
                        </Button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 ? (
            <div className="empty">
              {sessions.length === 0
                ? 'No sessions found. Create one to start.'
                : 'No sessions match the search.'}
            </div>
          ) : null}
        </div>
      </div>

      {dialog ? (
        <div
          className="session-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <div className="session-modal" role="dialog" aria-modal="true">
            <div className="session-modal__head">
              <span>
                {dialog.type === 'create'
                  ? 'New session'
                  : dialog.type === 'rename'
                    ? 'Rename session'
                    : dialog.type === 'import'
                      ? 'Import session ZIP'
                      : 'Delete session'}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDialog(null)}
                aria-label="Close"
              >
                <X size={14} />
              </button>
            </div>
            <div className="session-modal__body">
              {dialog.type === 'create' ? (
                <>
                  <label className="session-field">
                    <span>Name</span>
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="acme-internal"
                      autoFocus
                    />
                  </label>
                  <label className="session-field">
                    <span>Target</span>
                    <input
                      value={target}
                      onChange={(event) => setTarget(event.target.value)}
                      placeholder="10.10.14.0/24"
                    />
                  </label>
                  <label className="session-field">
                    <span>Notes</span>
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      rows={3}
                      placeholder="Optional context for this engagement"
                    />
                  </label>
                </>
              ) : null}
              {dialog.type === 'rename' ? (
                <label className="session-field">
                  <span>Name</span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    autoFocus
                  />
                </label>
              ) : null}
              {dialog.type === 'import' ? (
                <>
                  <label className="session-field">
                    <span>ZIP path on the server</span>
                    <input
                      value={importPath}
                      onChange={(event) => setImportPath(event.target.value)}
                      placeholder="file.zip"
                      autoFocus
                    />
                  </label>
                  <p className="session-modal__hint">
                    Relative paths resolve from the Elwand project root. The ZIP must contain
                    a session.json.
                  </p>
                </>
              ) : null}
              {dialog.type === 'delete' ? (
                <p className="session-modal__text">
                  Delete <strong>{dialog.session.name}</strong>? This removes its
                  directory and cannot be undone.
                </p>
              ) : null}
            </div>
            <div className="session-modal__actions">
              <Button size="sm" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={dialog.type === 'delete' ? 'danger' : 'primary'}
                onClick={submit}
                disabled={
                  busy ||
                  (dialog.type === 'create' && !name.trim()) ||
                  (dialog.type === 'rename' && !name.trim()) ||
                  (dialog.type === 'import' && !importPath.trim())
                }
              >
                {dialog.type === 'create'
                  ? 'Create'
                  : dialog.type === 'rename'
                    ? 'Rename'
                    : dialog.type === 'import'
                      ? 'Import'
                      : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
