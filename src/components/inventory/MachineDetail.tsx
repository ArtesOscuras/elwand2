import type { ReactNode } from 'react';
import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';
import { machineIcon } from '../../lib/machineIcons';
import { serviceName } from '../../lib/serviceNames';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function machineId(entity: Entity): string {
  return propValue(entity, 'Machine ID');
}

function machineIp(entity: Entity): string {
  return propValue(entity, 'IP') || entity.name;
}

function machineType(entity: Entity): string {
  return (
    propValue(entity, 'Model') ||
    propValue(entity, 'Device') ||
    propValue(entity, 'OS') ||
    'device unknown'
  );
}

function servicePort(service: Entity): { port: number; proto: string; label: string } {
  const raw = propValue(service, 'Port');
  const match = raw.match(/^(\d+)\/(\w+)/);
  const port = match ? Number(match[1]) : Number.NaN;
  const proto = (match?.[2] || (service.name.includes('/udp') ? 'udp' : 'tcp')).toLowerCase();
  const label = serviceName(port, propValue(service, 'Service'), proto) || '—';
  return { port, proto, label };
}

function formatMethods(value: string): string {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.join(', ');
  } catch {
    // not JSON
  }
  return value;
}

function serviceOutput(service: Entity): string {
  return propValue(service, 'Output');
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="machine-detail__section">
      <div className="machine-detail__section-head">
        <span>{title}</span>
        {count !== undefined ? <span className="machine-detail__count">{count}</span> : null}
        <span className="machine-detail__rule" />
      </div>
      {children}
    </section>
  );
}

export function MachineDetail({
  machine,
  entities,
  onSelectEntity,
  onBack,
}: {
  machine: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const services = entities
    .filter((entity) => entity.kind === 'service' && entity.parentId === machine.id)
    .sort((left, right) => servicePort(left).port - servicePort(right).port);
  const tcp = services.filter((service) => servicePort(service).proto === 'tcp');
  const udp = services.filter((service) => servicePort(service).proto === 'udp');
  const web = services.filter((service) => serviceOutput(service));
  const serviceIds = new Set(services.map((service) => service.id));
  const directories = entities.filter(
    (entity) => entity.kind === 'directory' && entity.parentId && serviceIds.has(entity.parentId),
  );
  const domains = entities.filter(
    (entity) =>
      (entity.kind === 'domain' || entity.kind === 'subdomain') &&
      (entity.relations.some((relation) => relation.id === machine.id) ||
        machine.relations.some((relation) => relation.id === entity.id)),
  );
  const domainProp = propValue(machine, 'Domain');

  const properties = ([
    ['Machine ID', machineId(machine)],
    ['IPv4', machineIp(machine)],
    ['IPv6', propValue(machine, 'IPv6')],
    ['Hostname', propValue(machine, 'Hostname')],
    ['MAC', propValue(machine, 'MAC')],
    ['TTL', propValue(machine, 'TTL')],
    ['Type', machineType(machine)],
    ['Model', propValue(machine, 'Model')],
    ['OS', propValue(machine, 'OS')],
    ['Domain', domainProp],
    ['Methods', formatMethods(propValue(machine, 'Methods'))],
    ['First seen', machine.firstSeen],
    ['Last seen', machine.lastSeen],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <button
          type="button"
          className="machine-detail__icon-button"
          onClick={onBack}
          aria-label="Back to hosts"
          title="Back to hosts"
        >
          <img className="machine-detail__icon" src={machineIcon(machine)} alt="" />
        </button>
        <div className="machine-detail__identity">
          <div className="eyebrow">
            MACHINE #{machineId(machine) || '—'} · {machineIp(machine)}
          </div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to hosts"
            >
              {propValue(machine, 'Hostname') || machineIp(machine)}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            {propValue(machine, 'OS') || machineType(machine)}
          </div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={machine.status} />
          {machine.status}
        </div>
      </header>

      <Section title="Properties">
        <div className="machine-detail__props">
          {properties.map(([label, value]) => (
            <div className="machine-detail__prop" key={label}>
              <span className="machine-detail__prop-label">{label}</span>
              <span className="machine-detail__prop-value">{value}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Domains" count={domains.length}>
        {domains.length || domainProp ? (
          <div className="machine-detail__links">
            {domainProp && !domains.some((domain) => domain.name === domainProp) ? (
              <span className="machine-detail__link">{domainProp}</span>
            ) : null}
            {domains.map((domain) => (
              <button
                type="button"
                className="machine-detail__link"
                key={domain.id}
                onClick={() => onSelectEntity(domain.id)}
              >
                {domain.name}
              </button>
            ))}
          </div>
        ) : (
          <div className="machine-detail__empty">No domains linked.</div>
        )}
      </Section>

      <Section title="TCP ports" count={tcp.length}>
        {tcp.length ? (
          <div className="machine-detail__ports">
            {tcp.map((service) => {
              const info = servicePort(service);
              return (
                <button
                  type="button"
                  className="machine-detail__port"
                  key={service.id}
                  onClick={() => onSelectEntity(service.id)}
                >
                  <span className="machine-detail__port-number">{info.port}</span>
                  <span className="machine-detail__port-label">{info.label || 'tcp'}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="machine-detail__empty">TCP ports: not scanned yet.</div>
        )}
      </Section>

      <Section title="UDP ports" count={udp.length}>
        {udp.length ? (
          <div className="machine-detail__ports">
            {udp.map((service) => {
              const info = servicePort(service);
              return (
                <button
                  type="button"
                  className="machine-detail__port"
                  key={service.id}
                  onClick={() => onSelectEntity(service.id)}
                >
                  <span className="machine-detail__port-number">{info.port}</span>
                  <span className="machine-detail__port-label">{info.label || 'udp'}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="machine-detail__empty">UDP ports: not scanned yet.</div>
        )}
      </Section>

      {web.length ? (
        <Section title="Web services" count={web.length}>
          <div className="machine-detail__web">
            {web.map((service) => {
              const info = servicePort(service);
              return (
                <div className="machine-detail__web-row" key={service.id}>
                  <span className="machine-detail__web-port">{info.port}</span>
                  <span className="machine-detail__web-output">
                    {serviceOutput(service)}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>
      ) : null}

      {directories.length ? (
        <Section title="Web paths" count={directories.length}>
          <div className="machine-detail__paths">
            {directories.slice(0, 80).map((directory) => (
              <div className="machine-detail__path" key={directory.id}>
                <span>{directory.name}</span>
                <span>{directory.subtitle}</span>
              </div>
            ))}
            {directories.length > 80 ? (
              <div className="machine-detail__empty">
                +{directories.length - 80} more paths
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      <ConnectionsSection
        entity={machine}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}
