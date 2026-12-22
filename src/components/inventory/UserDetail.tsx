import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function userId(entity: Entity): string {
  return propValue(entity, 'User ID');
}

function userType(entity: Entity): string {
  return propValue(entity, 'Type');
}

export function UserDetail({
  user,
  entities,
  onSelectEntity,
  onBack,
}: {
  user: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const type = userType(user);
  const machine = propValue(user, 'Machine');
  const domain = propValue(user, 'Domain');
  const subtitle = [type, domain || machine].filter(Boolean).join(' · ');

  const properties = ([
    ['User ID', userId(user)],
    ['Username', propValue(user, 'Username') || user.name],
    ['Type', type],
    ['Machine', machine],
    ['Domain', domain],
    ['Origin', propValue(user, 'Origin')],
    ['Groups', propValue(user, 'Groups')],
    ['First seen', user.firstSeen],
    ['Last seen', user.lastSeen],
    ['Source', propValue(user, 'Source')],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail user-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={user} />
        <div className="machine-detail__identity">
          <div className="eyebrow">USER ID · {userId(user) || '—'}</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to users"
            >
              {user.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">{subtitle || 'user'}</div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={user.status} />
          {user.status}
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>User properties</span>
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
        entity={user}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}