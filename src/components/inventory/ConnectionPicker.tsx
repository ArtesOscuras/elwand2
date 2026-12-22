import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import type { Entity } from '../../types';
import { KIND_LABEL } from '../../lib/entityMeta';
import { propValue } from '../../lib/domainUtils';

export interface NewConnectionSelection {
  ids: string[];
  reason: string;
}

export function ConnectionPicker({
  entities,
  value,
  onChange,
  excludeId,
  excludeIds,
  label = 'Connections',
}: {
  entities: Entity[];
  value: NewConnectionSelection;
  onChange: (value: NewConnectionSelection) => void;
  excludeId?: string;
  excludeIds?: string[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entities
      .filter((entity) => {
        if (excludeId && entity.id === excludeId) return false;
        if (excludeIds?.includes(entity.id)) return false;
        if (!needle) return true;
        return `${entity.id} ${entity.name} ${entity.subtitle} ${entity.tags.join(' ')}`
          .toLowerCase()
          .includes(needle);
      })
      .sort((left, right) => {
        const kind = KIND_LABEL[left.kind].localeCompare(KIND_LABEL[right.kind]);
        if (kind !== 0) return kind;
        return left.name.localeCompare(right.name);
      })
      .slice(0, 300);
  }, [entities, excludeId, excludeIds, query]);

  const selected = new Set(value.ids);
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange({ ...value, ids: [...next] });
  };

  return (
    <div className="connection-picker">
      <button
        type="button"
        className="connection-picker__head"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <span>{label}</span>
        <span className="connection-picker__count">{value.ids.length}</span>
      </button>

      {open ? (
        <div className="connection-picker__body">
          <div className="connection-picker__search">
            <Search size={12} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search inventory objects…"
              spellCheck={false}
            />
          </div>
          <div className="connection-picker__list">
            {rows.length ? (
              rows.map((entity) => {
                const checked = selected.has(entity.id);
                const kind =
                  entity.kind === 'social' || entity.kind === 'group'
                    ? propValue(entity, 'Class') || KIND_LABEL[entity.kind]
                    : KIND_LABEL[entity.kind];
                return (
                  <label
                    className={`connection-picker__row ${
                      checked ? 'is-selected' : ''
                    }`}
                    key={entity.id}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(entity.id)}
                    />
                    <span className="connection-picker__kind">{kind}</span>
                    <span className="connection-picker__name">
                      {entity.name}
                    </span>
                  </label>
                );
              })
            ) : (
              <div className="connection-picker__empty">
                No objects match the search.
              </div>
            )}
          </div>
          <label className="connection-picker__reason">
            <span>Reason</span>
            <input
              value={value.reason}
              onChange={(event) =>
                onChange({ ...value, reason: event.target.value })
              }
              placeholder="add by user"
              spellCheck={false}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
