import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function CookieDetail({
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
  const cookieId = propValue(entity, 'Cookie ID');
  const name = propValue(entity, 'Name') || entity.name;
  const domain = propValue(entity, 'Domain');
  const subdomain = propValue(entity, 'Subdomain');
  const path = propValue(entity, 'Path') || '/';
  const activeWebfetch = propValue(entity, 'Active webfetch') === 'yes';
  const activeBrowser = propValue(entity, 'Active browser') === 'yes';
  const expiry = propValue(entity, 'Expires');
  const properties = (
    [
      ['Name', name],
      ['Value', propValue(entity, 'Value')],
      ['Domain', domain],
      ['Subdomain', subdomain],
      ['Path', path],
      ['User', propValue(entity, 'User')],
      ['Type', propValue(entity, 'Type')],
      ['Secure', propValue(entity, 'Secure')],
      ['HttpOnly', propValue(entity, 'HttpOnly')],
      ['SameSite', propValue(entity, 'SameSite')],
      ['Expires', expiry],
      ['Notes', propValue(entity, 'Notes')],
      ['Source', propValue(entity, 'Source')],
      ['Created', entity.firstSeen],
      ['Updated', entity.lastSeen],
    ] as [string, string][]
  ).filter(([, value]) => value && value !== '—');

  return (
    <div className="machine-detail social-detail cookie-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={entity} />
        <div className="machine-detail__identity">
          <div className="eyebrow">
            COOKIE · {cookieId || entity.id}
          </div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to cookies"
            >
              {name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            {[domain, subdomain, path].filter(Boolean).join(' · ') || 'cookie'}
          </div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={entity.status} />
          {entity.status}
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Cookie channels</span>
          <span className="machine-detail__rule" />
        </div>
        <div className="cookie-detail__channels">
          <div
            className={`cookie-channel ${activeWebfetch ? 'is-active' : ''}`}
          >
            <span className="cookie-channel__label">webfetch</span>
            <span className="cookie-channel__state">
              {activeWebfetch ? 'active' : 'inactive'}
            </span>
          </div>
          <div
            className={`cookie-channel ${activeBrowser ? 'is-active' : ''}`}
          >
            <span className="cookie-channel__label">browser</span>
            <span className="cookie-channel__state">
              {activeBrowser ? 'active' : 'inactive'}
            </span>
          </div>
        </div>
      </section>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Cookie profile</span>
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
