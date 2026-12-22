import type { Entity } from '../../types';
import { KIND_LABEL } from '../../lib/entityMeta';
import { StatusDot } from '../ui/primitives';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function SocialObjectDetail({
  entity,
  entities,
  onSelectEntity,
  onBack,
}: {
  entity: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const objectClass = propValue(entity, 'Class') || KIND_LABEL[entity.kind];
  const objectType = propValue(entity, 'Type');
  const socialId = propValue(entity, 'Social ID') || entity.id;
  const connections = entity.connections ?? [];
  const properties = entity.props
    .filter((prop) => prop.label !== 'Node label')
    .map((prop) => [prop.label, prop.value === '—' ? '' : prop.value] as [
      string,
      string,
    ])
    .filter(([, value]) => value);
  if (entity.firstSeen && entity.firstSeen !== '—') {
    properties.push(['Created', entity.firstSeen]);
  }
  if (entity.lastSeen && entity.lastSeen !== '—') {
    properties.push(['Updated', entity.lastSeen]);
  }

  return (
    <div className="machine-detail social-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={entity} />
        <div className="machine-detail__identity">
          <div className="eyebrow">
            {objectClass.toUpperCase()} · {socialId}
          </div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to category"
            >
              {entity.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            {objectType || objectClass.toLowerCase()}
          </div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={entity.status} />
          {entity.status}
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>{objectClass} properties</span>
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
        entity={entity}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}
