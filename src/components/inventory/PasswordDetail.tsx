import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function PasswordDetail({
  password,
  entities,
  onSelectEntity,
  onBack,
}: {
  password: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const origin = propValue(password, 'Origin');
  const notes = propValue(password, 'Notes');
  const properties = ([
    ['Password', propValue(password, 'Value') || password.name],
    ['Origin', origin],
    ['Notes', notes],
    ['Source', propValue(password, 'Source')],
    ['First seen', password.firstSeen],
    ['Last seen', password.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail password-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={password} />
        <div className="machine-detail__identity">
          <div className="eyebrow">PASSWORD OBJECT</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to passwords"
            >
              {password.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">{origin || 'password'}</div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={password.status} />
          {password.status}
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Password properties</span>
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

      <ConnectionsSection
        entity={password}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}
