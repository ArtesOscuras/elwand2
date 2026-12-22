import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Link2, Search, X } from 'lucide-react';
import type { Entity } from '../../types';
import { KIND_LABEL, KIND_ORDER } from '../../lib/entityMeta';
import { Button } from '../ui/primitives';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

function groupLabel(entity: Entity): string {
  if (entity.kind === 'social' || entity.kind === 'group') {
    return (
      entity.props.find((prop) => prop.label === 'Class')?.value ||
      KIND_LABEL[entity.kind]
    );
  }
  return KIND_LABEL[entity.kind];
}

export function ConnectionDialog({
  source,
  entities,
  onClose,
  onCreate,
}: {
  source: Entity;
  entities: Entity[];
  onClose: () => void;
  onCreate: (targetIds: string[], reason: string) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('add by user');
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const map = new Map<string, Entity[]>();
    for (const entity of entities) {
      if (entity.id === source.id) continue;
      if (
        needle &&
        !`${entity.id} ${entity.name} ${entity.subtitle} ${entity.tags.join(' ')}`
          .toLowerCase()
          .includes(needle)
      ) {
        continue;
      }
      const label = groupLabel(entity);
      const rows = map.get(label) ?? [];
      rows.push(entity);
      map.set(label, rows);
    }
    return [...map.entries()]
      .map(([label, rows]) => ({
        label,
        rows: rows.sort((left, right) =>
          left.name.localeCompare(right.name),
        ),
      }))
      .sort((left, right) => {
        const leftKind = left.rows[0]?.kind;
        const rightKind = right.rows[0]?.kind;
        const leftRank = leftKind ? KIND_ORDER.indexOf(leftKind) : 999;
        const rightRank = rightKind ? KIND_ORDER.indexOf(rightKind) : 999;
        if (leftRank !== rightRank) return leftRank - rightRank;
        return left.label.localeCompare(right.label);
      });
  }, [entities, query, source.id]);

  const toggle = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroup = (label: string) => {
    setClosedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const submit = async () => {
    if (saving) return;
    if (!selected.size) {
      setError('Select at least one object.');
      return;
    }
    if (!reason.trim()) {
      setError('A reason is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onCreate([...selected], reason.trim());
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      setSaving(false);
    }
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="social-dialog connection-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">NEW CONNECTION</div>
            <div className="social-dialog__title">
              <Link2 size={13} /> {source.name}
            </div>
            <div className="connection-dialog__source">{source.id}</div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
            disabled={saving}
          >
            <X size={15} />
          </button>
        </div>

        <div className="social-dialog__form connection-dialog__form">
          <label className="social-dialog__field">
            <span>Connect to</span>
            <div className="connection-dialog__search">
              <Search size={12} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search inventory objects…"
                spellCheck={false}
                autoFocus
              />
            </div>
          </label>

          <div className="connection-dialog__tree">
            {groups.length ? (
              groups.map((group) => {
                const open = !closedGroups.has(group.label);
                return (
                  <div className="connection-dialog__group" key={group.label}>
                    <button
                      type="button"
                      className="connection-dialog__group-head"
                      aria-expanded={open}
                      onClick={() => toggleGroup(group.label)}
                    >
                      {open ? (
                        <ChevronDown size={11} />
                      ) : (
                        <ChevronRight size={11} />
                      )}
                      <span>{group.label}</span>
                      <span className="connection-dialog__group-count">
                        {group.rows.length}
                      </span>
                    </button>
                    {open
                      ? group.rows.map((entity) => {
                          const checked = selected.has(entity.id);
                          return (
                            <label
                              className={`connection-dialog__row ${
                                checked ? 'is-selected' : ''
                              }`}
                              key={entity.id}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggle(entity.id)}
                              />
                              <span className="connection-dialog__name">
                                {entity.name}
                              </span>
                              <span className="connection-dialog__meta">
                                {entity.subtitle}
                              </span>
                            </label>
                          );
                        })
                      : null}
                  </div>
                );
              })
            ) : (
              <div className="connection-dialog__empty">
                No objects match the search.
              </div>
            )}
          </div>

          <label className="social-dialog__field">
            <span>Reason</span>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why are these objects related?"
              spellCheck={false}
            />
          </label>

          {error ? <div className="social-dialog__error">{error}</div> : null}
        </div>

        <div className="social-dialog__actions">
          <span className="connection-dialog__selected">
            {selected.size} selected
          </span>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void submit()}
            disabled={saving || !selected.size || !reason.trim()}
          >
            {saving ? 'Creating…' : 'Create connection'}
          </Button>
        </div>
      </div>
    </div>
  );
}
