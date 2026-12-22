import type { Entity } from '../../types';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function HandshakeDetail({
  handshake,
  entities,
  onSelectEntity,
  onBack,
}: {
  handshake: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const properties = ([
    ['File', propValue(handshake, 'File') || handshake.name],
    ['Size', propValue(handshake, 'Size')],
    ['Source', propValue(handshake, 'Source')],
    ['First seen', handshake.firstSeen],
    ['Last seen', handshake.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail handshake-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={handshake} />
        <div className="machine-detail__identity">
          <div className="eyebrow">HANDSHAKE</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to handshakes"
            >
              {handshake.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">captured WPA handshake</div>
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Handshake properties</span>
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
        entity={handshake}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}