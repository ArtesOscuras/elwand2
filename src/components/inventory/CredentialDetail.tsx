import type { Entity } from '../../types';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { DetailIcon } from './DetailIcon';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function CredentialDetail({
  credential,
  entities,
  onSelectEntity,
  onBack,
}: {
  credential: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const credentialId = propValue(credential, 'Credential ID');
  const properties = ([
    ['Credential ID', credentialId],
    ['Username', propValue(credential, 'Username')],
    ['Type', propValue(credential, 'Type')],
    ['Password', propValue(credential, 'Password')],
    ['Password origin', propValue(credential, 'Password origin')],
    ['Domain', propValue(credential, 'Domain')],
    ['NTLM', propValue(credential, 'NTLM')],
    ['Certificate', propValue(credential, 'Certificate')],
    ['Private key', propValue(credential, 'Private key')],
    ['Hash origin', propValue(credential, 'Hash origin')],
    ['Notes', propValue(credential, 'Notes')],
    ['Source', propValue(credential, 'Source')],
    ['First seen', credential.firstSeen],
    ['Last seen', credential.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail credential-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DetailIcon entity={credential} />
        <div className="machine-detail__identity">
          <div className="eyebrow">CREDENTIAL ID · {credentialId || '—'}</div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to credentials"
            >
              {propValue(credential, 'Username') || credential.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            {propValue(credential, 'Domain') || 'credential'}
          </div>
        </div>
      </header>

      <section className="machine-detail__section">
        <div className="machine-detail__section-head">
          <span>Credential properties</span>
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
        entity={credential}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}