import { TerminalSquare } from 'lucide-react';
import type { Entity } from '../types';
import { StatusDot } from '../components/ui/primitives';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function shellId(entity: Entity): string {
  return propValue(entity, 'Shell ID') || propValue(entity, 'ID') || entity.name;
}

function shellTarget(entity: Entity): string {
  return (
    propValue(entity, 'IP') ||
    propValue(entity, 'Target') ||
    propValue(entity, 'Machine') ||
    entity.subtitle ||
    '—'
  );
}

function shellType(entity: Entity): string {
  return propValue(entity, 'Type') || 'shell';
}

function shellStatus(entity: Entity): string {
  return propValue(entity, 'Status') || entity.status;
}

export function ShellsWorkspace({
  entities,
  selectedId,
  onSelect,
}: {
  entities: Entity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const shells = entities
    .filter((entity) => entity.kind === 'shell')
    .sort((left, right) => {
      const leftId = Number(shellId(left));
      const rightId = Number(shellId(right));
      if (Number.isFinite(leftId) && Number.isFinite(rightId)) {
        return leftId - rightId;
      }
      return left.name.localeCompare(right.name);
    });
  const selected =
    shells.find((shell) => shell.id === selectedId) ?? shells[0] ?? null;
  const output =
    selected &&
    (propValue(selected, 'Output') ||
      propValue(selected, 'Buffer') ||
      propValue(selected, 'Last output'));

  return (
    <div className="shells-workspace">
      <header className="shells-head">
        <div>
          <div className="eyebrow">REMOTE ACCESS</div>
          <h1 className="shells-title">Shells</h1>
          <p className="shells-subtitle">
            Live shell sessions captured by Elwand. Select one to inspect its
            connection and current output.
          </p>
        </div>
        <span className="chip chip--ghost">{shells.length} sessions</span>
      </header>

      {shells.length === 0 ? (
        <div className="shells-empty">
          <TerminalSquare size={28} strokeWidth={1.4} />
          <strong>No shells connected yet</strong>
          <span>
            Start a shell listener or connect a remote shell from the agent.
          </span>
        </div>
      ) : (
        <div className="shells-body">
          <div className="shells-list">
            {shells.map((shell) => (
              <button
                type="button"
                key={shell.id}
                className={`shell-row ${
                  selected?.id === shell.id ? 'is-selected' : ''
                }`}
                onClick={() => onSelect(shell.id)}
              >
                <span className="shell-row__id">#{shellId(shell)}</span>
                <span className="shell-row__target">{shellTarget(shell)}</span>
                <span className="shell-row__type">{shellType(shell)}</span>
                <span className="shell-row__status">
                  <StatusDot status={shell.status} />
                  {shellStatus(shell)}
                </span>
              </button>
            ))}
          </div>

          {selected ? (
            <section className="shell-detail">
              <div className="shell-detail__head">
                <div>
                  <div className="eyebrow">SHELL #{shellId(selected)}</div>
                  <h2 className="shell-detail__title">{shellTarget(selected)}</h2>
                  <div className="shell-detail__subtitle">
                    {shellType(selected)} · {shellStatus(selected)}
                  </div>
                </div>
                <StatusDot status={selected.status} />
              </div>

              <div className="machine-detail__props shell-detail__props">
                {selected.props.map((prop) => (
                  <div className="machine-detail__prop" key={prop.label}>
                    <span className="machine-detail__prop-label">{prop.label}</span>
                    <span className="machine-detail__prop-value">{prop.value}</span>
                  </div>
                ))}
              </div>

              <div className="shell-terminal">
                <div className="shell-terminal__head">Output</div>
                {output ? (
                  <pre>{output}</pre>
                ) : (
                  <div className="shell-terminal__empty">
                    No output captured for this shell yet.
                  </div>
                )}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
