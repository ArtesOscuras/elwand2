import type { ReactNode } from 'react';
import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { machineIcon } from '../../lib/machineIcons';
import { serviceName } from '../../lib/serviceNames';
import {
  directoriesForServices,
  hostDomainFor,
  machinesForDomain,
  propValue,
  rootDomainFor,
  servicesForDomain,
  subdomainsForDomain,
} from '../../lib/domainUtils';
import { DirectoryTree } from './ServiceDetail';
import { DomainFavicon } from './DomainFavicon';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';

function machineId(entity: Entity): string {
  return propValue(entity, 'Machine ID');
}

function serviceInfo(service: Entity): { port: number; proto: string; label: string } {
  const raw = propValue(service, 'Port');
  const match = raw.match(/^(\d+)\/(\w+)/);
  const port = match ? Number(match[1]) : 0;
  const proto = (match?.[2] || 'tcp').toLowerCase();
  return {
    port,
    proto,
    label: serviceName(port, propValue(service, 'Service'), proto),
  };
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

export function DomainDetail({
  domain,
  entities,
  onSelectEntity,
  onBack,
}: {
  domain: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const root = rootDomainFor(domain, entities);
  const rootName = root?.name || propValue(domain, 'Parent') || domain.name;
  const machines = machinesForDomain(domain, root, entities);
  const subdomains = subdomainsForDomain(domain, entities);
  const services = servicesForDomain(domain, entities);
  const directories = directoriesForServices(services, entities);
  const hostDomain = hostDomainFor(domain, entities);
  const endpointParents = new Set(
    [domain.id, hostDomain?.id].filter((id): id is string => Boolean(id)),
  );
  const endpoints = entities.filter(
    (entity) =>
      entity.kind === 'endpoint' &&
      entity.parentId &&
      endpointParents.has(entity.parentId),
  );
  const protocol = propValue(domain, 'Protocol');
  const endpointScheme = propValue(endpoints[0] ?? domain, 'Scheme') || 'https';
  const webPathCount = directories.length + endpoints.length;
  const source = propValue(domain, 'Source');

  const properties = ([
    ['ID', domain.name],
    ['Root domain', rootName],
    ['Kind', domain.kind],
    ['Protocol', protocol],
    ['First seen', domain.firstSeen],
    ['Last seen', domain.lastSeen],
    ['Source', source],
    ['Machines', machines.length ? String(machines.length) : ''],
    ['Subdomains', subdomains.length ? String(subdomains.length) : ''],
    ['Services', services.length ? String(services.length) : ''],
    ['Web paths', webPathCount ? String(webPathCount) : ''],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail domain-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <DomainFavicon
          domain={domain.name}
          fallbackDomain={rootName}
          protocol={protocol}
          className="machine-detail__domain-favicon"
        />
        <div className="machine-detail__identity">
          <div className="eyebrow">
            {domain.kind === 'subdomain' ? 'SUBDOMAIN' : 'DOMAIN'} ID · {domain.name}
          </div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to domains"
            >
              {domain.name}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            ROOT {rootName}
            {protocol ? ` · ${protocol}` : ''}
          </div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={domain.status} />
          {domain.status}
        </div>
      </header>

      <Section title="Domain properties">
        <div className="machine-detail__props">
          {properties.map(([label, value]) => (
            <div className="machine-detail__prop" key={label}>
              <span className="machine-detail__prop-label">{label}</span>
              <span className="machine-detail__prop-value">{value}</span>
            </div>
          ))}
        </div>
      </Section>

      {subdomains.length ? (
        <Section title="Subdomains" count={subdomains.length}>
          <div className="machine-detail__ports domain-detail__subdomains">
            {subdomains.map((subdomain) => {
              const method = propValue(subdomain, 'Method');
              return (
                <button
                  type="button"
                  className="machine-detail__port domain-detail__subdomain"
                  key={subdomain.id}
                  onClick={() => onSelectEntity(subdomain.id)}
                >
                  <span className="domain-detail__subdomain-name">{subdomain.name}</span>
                  {method ? (
                    <span className="domain-detail__subdomain-method">{method}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      <Section title="Machines" count={machines.length}>
        {machines.length ? (
          <div className="domain-detail__machines">
            {machines.map((machine) => (
              <button
                type="button"
                className="domain-detail__machine"
                key={machine.id}
                onClick={() => onSelectEntity(machine.id)}
              >
                <img src={machineIcon(machine)} alt="" />
                <span className="domain-detail__machine-id">
                  #{machineId(machine) || '—'}
                </span>
                <span className="domain-detail__item-name">{machine.name}</span>
                <span className="domain-detail__item-meta">
                  {propValue(machine, 'Hostname') || propValue(machine, 'Device')}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="machine-detail__empty">No machines linked.</div>
        )}
      </Section>

      <Section title="Services" count={services.length}>
        {services.length ? (
          <div className="domain-detail__items">
            {services.map((service) => {
              const info = serviceInfo(service);
              const output = propValue(service, 'Output');
              return (
                <button
                  type="button"
                  className="domain-detail__item"
                  key={service.id}
                  onClick={() => onSelectEntity(service.id)}
                >
                  <span className="domain-detail__item-name">
                    {info.label ? `${info.label} · ` : ''}{info.port}/{info.proto}
                  </span>
                  <span className="domain-detail__item-meta">
                    {output ? output.split('\n')[0].slice(0, 90) : 'service'}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="machine-detail__empty">No services discovered.</div>
        )}
      </Section>

      {endpoints.length ? (
        <Section title="Directory tree" count={endpoints.length}>
          <div className="domain-detail__web-group">
            <div className="service-detail__url">
              {endpointScheme}://{domain.name}
            </div>
            <DirectoryTree directories={endpoints} />
          </div>
        </Section>
      ) : null}

      {services.map((service) => {
        const serviceDirectories = directories.filter(
          (directory) => directory.parentId === service.id,
        );
        if (!serviceDirectories.length) return null;
        const info = serviceInfo(service);
        const scheme =
          propValue(serviceDirectories[0], 'Scheme') ||
          (info.port === 443 || info.port === 8443 ? 'https' : 'http');
        return (
          <Section
            title={`${info.label || info.proto.toUpperCase()} · ${info.port}/${info.proto} paths`}
            count={serviceDirectories.length}
            key={service.id}
          >
            <div className="domain-detail__web-group">
              <div className="service-detail__url">
                {scheme}://{domain.name}:{info.port}
              </div>
              <DirectoryTree directories={serviceDirectories} />
            </div>
          </Section>
        );
      })}

      <ConnectionsSection
        entity={domain}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}
