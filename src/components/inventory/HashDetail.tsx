import type { Entity } from '../../types';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function HashDetail({
  hash,
  entities,
  onSelectEntity,
  onBack,
}: {
  hash: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const hashId = propValue(hash, 'Hash ID');
  const properties = ([
    ['Hash ID', hashId],
    ['Type', propValue(hash, 'Type')],
    ['Hash', propValue(hash, 'Hash')],
    ['Salt', propValue(hash, 'Salt')],
    ['Peper', propValue(hash, 'Peper')],
    ['Hashcat mode', propValue(hash, 'Mode')],
    ['Origin', propValue(hash, 'Origin')],
    ['Notes', propValue(hash, 'Notes')],
    ['Obtained', propValue(hash, 'Obtained')],
    ['Source', propValue(hash, 'Source')],
    ['First seen', hash.firstSeen],
    ['Last seen', hash.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail hash-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={hash} />
        <div className="machine-detail__identity">
          <div className="eyebrow">HASH ID · {hashId || '—'}</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to hashes"
            >
              Hash #{hashId || '—'}
            </button>
          </h1>
          <div className="machine-detail__subtitle">{propValue(hash, 'Type') || 'hash'}</div>
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Hash properties</span>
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
        entity={hash}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}