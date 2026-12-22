import type { Entity } from '../../types';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function personId(entity: Entity): string {
  return propValue(entity, 'Person ID');
}

export function PersonDetail({
  person,
  entities,
  onSelectEntity,
  onBack,
}: {
  person: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const company = propValue(person, 'Company');
  const role = propValue(person, 'Role');
  const subtitle = [role, company].filter(Boolean).join(' · ');
  const interests = propValue(person, 'Interests');

  const properties = ([
    ['Person ID', personId(person)],
    ['Name', propValue(person, 'Name') || person.name],
    ['Company', company],
    ['Domain', propValue(person, 'Domain')],
    ['Username', propValue(person, 'Username')],
    ['Role', role],
    ['LinkedIn', propValue(person, 'LinkedIn')],
    ['Source', propValue(person, 'Source')],
    ['First seen', person.firstSeen],
    ['Last seen', person.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail person-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={person} />
        <div className="machine-detail__identity">
          <div className="eyebrow">PERSON ID · {personId(person) || '—'}</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to people"
            >
              {person.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">{subtitle || 'person'}</div>
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Person properties</span>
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

      {interests ? (
        <section className="machine-detail__section">
          <div className="machine-detail__section-head">
            <span>Interests</span>
            <span className="machine-detail__rule" />
          </div>
          <p className="person-detail__interests">{interests}</p>
        </section>
      ) : null}

      <ConnectionsSection
        entity={person}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}