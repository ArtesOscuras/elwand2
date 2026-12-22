import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: CommandItem[];
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((command) => {
      const haystack = `${command.label} ${command.group} ${command.hint ?? ''}`.toLowerCase();
      return q.split(/\s+/).every((part) => haystack.includes(part));
    });
  }, [commands, query]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  if (!open) return null;

  const run = (command: CommandItem | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const groups = Array.from(new Set(filtered.map((command) => command.group)));

  return (
    <div
      className="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((value) => Math.min(filtered.length - 1, value + 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((value) => Math.max(0, value - 1));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            run(filtered[active]);
          }
        }}
      >
        <div className="palette__input-row">
          <Search size={15} style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            className="palette__input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Type a command or jump to a workspace…"
            spellCheck={false}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette__list">
          {filtered.length === 0 ? (
            <div className="palette__empty">No matching command</div>
          ) : (
            groups.map((group) => (
              <div key={group}>
                <div className="palette__group">{group}</div>
                {filtered
                  .filter((command) => command.group === group)
                  .map((command) => {
                    const index = filtered.indexOf(command);
                    return (
                      <button
                        type="button"
                        key={command.id}
                        className={`palette__item ${index === active ? 'is-active' : ''}`}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => run(command)}
                      >
                        <span className="palette__item-label">{command.label}</span>
                        {command.hint ? (
                          <span className="palette__item-hint">{command.hint}</span>
                        ) : null}
                        {index === active ? (
                          <CornerDownLeft size={12} style={{ color: 'var(--text-muted)' }} />
                        ) : null}
                      </button>
                    );
                  })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
