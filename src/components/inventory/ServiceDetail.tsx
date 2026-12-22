import type { ReactNode } from 'react';
import { Server } from 'lucide-react';
import type { Entity } from '../../types';
import { StatusDot } from '../ui/primitives';
import { serviceName } from '../../lib/serviceNames';
import { publicHostFor } from '../../lib/domainUtils';
import { ConnectionsSection } from './ConnectionsSection';
import { ObjectActionButtons } from './ObjectActions';

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function portInfo(service: Entity): { port: number; proto: string; label: string } {
  const raw = propValue(service, 'Port');
  const match = raw.match(/^(\d+)\/(\w+)/);
  const port = match ? Number(match[1]) : 0;
  const proto = (match?.[2] || (service.name.includes('/udp') ? 'udp' : 'tcp')).toLowerCase();
  const label = serviceName(port, propValue(service, 'Service'), proto);
  return { port, proto, label };
}

interface DirNode {
  name: string;
  path: string;
  children: DirNode[];
  directory?: Entity;
}

function buildTree(directories: Entity[]): DirNode[] {
  const root: DirNode = { name: '', path: '', children: [] };
  for (const directory of directories) {
    const path = propValue(directory, 'Path') || directory.name;
    const parts = path.split('/').filter(Boolean);
    let node = root;
    let current = '';
    for (const part of parts) {
      current += `/${part}`;
      let child = node.children.find((item) => item.name === part);
      if (!child) {
        child = { name: part, path: current, children: [] };
        node.children.push(child);
      }
      node = child;
    }
    node.directory = directory;
  }
  const sort = (nodes: DirNode[]) => {
    nodes.sort((left, right) => left.name.localeCompare(right.name));
    nodes.forEach((node) => sort(node.children));
  };
  sort(root.children);
  return root.children;
}

function DirectoryBranch({
  node,
  depth = 0,
  isLast = true,
  ancestorLines = [],
}: {
  node: DirNode;
  depth?: number;
  isLast?: boolean;
  ancestorLines?: boolean[];
}) {
  const note = node.directory ? propValue(node.directory, 'Note') : '';
  return (
    <div>
      <div className="service-tree__row">
        {depth > 0 ? (
          <span className="service-tree__prefix" aria-hidden="true">
            {ancestorLines.map((line, index) => (
              <span key={index}>{line ? '│  ' : '   '}</span>
            ))}
            <span>{isLast ? '└─' : '├─'}</span>
          </span>
        ) : null}
        <span className="service-tree__name" title={node.path}>
          {node.name}
        </span>
        {note ? <span className="service-tree__note">note</span> : null}
      </div>
      {node.children.map((child, index) => (
        <DirectoryBranch
          key={child.path}
          node={child}
          depth={depth + 1}
          isLast={index === node.children.length - 1}
          ancestorLines={depth === 0 ? [] : [...ancestorLines, !isLast]}
        />
      ))}
    </div>
  );
}

export function DirectoryTree({ directories }: { directories: Entity[] }) {
  const tree = buildTree(directories);
  return (
    <div className="service-tree">
      {tree.map((node) => (
        <DirectoryBranch key={node.path} node={node} />
      ))}
    </div>
  );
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

export function ServiceDetail({
  service,
  entities,
  onSelectEntity,
  onBack,
}: {
  service: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
  onBack: () => void;
}) {
  const info = portInfo(service);
  const rawParent = service.parentId
    ? entities.find((entity) => entity.id === service.parentId)
    : undefined;
  const parent = rawParent ? publicHostFor(rawParent, entities) : undefined;
  const directories = entities.filter(
    (entity) => entity.kind === 'directory' && entity.parentId === service.id,
  );
  const output = propValue(service, 'Output');
  const scheme =
    propValue(directories[0] ?? service, 'Scheme') ||
    (info.port === 443 || info.port === 8443 || info.port === 9443 ? 'https' : 'http');
  const web =
    directories.length > 0 ||
    output.toLowerCase().includes('http') ||
    [80, 443, 8000, 8080, 8443, 8888, 9090, 9443].includes(info.port);

  const properties = ([
    ['Port', `${info.port}/${info.proto}`],
    ['Protocol', info.proto.toUpperCase()],
    ['Service', info.label || propValue(service, 'Service')],
    ['Parent', parent ? `${parent.name} (${parent.kind})` : ''],
    ['Source', propValue(service, 'Source')],
    ['Web scheme', web ? scheme : ''],
    ['Web paths', directories.length ? String(directories.length) : ''],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <div className="machine-detail service-detail">
      <header className="machine-detail__hero">
        <ObjectActionButtons />
        <button
          type="button"
          className="machine-detail__icon-button"
          onClick={onBack}
          aria-label="Back to machine"
          title="Back to machine"
        >
          <span className="service-detail__icon">
            <Server size={38} strokeWidth={1.3} />
          </span>
        </button>
        <div className="machine-detail__identity">
          <div className="eyebrow">
            PORT {info.port}/{info.proto}
            {parent ? ` · ${parent.name}` : ''}
          </div>
          <h1 className="machine-detail__title">
            <button
              type="button"
              className="machine-detail__back"
              onClick={onBack}
              title="Back to machine"
            >
              {info.label ? `${info.label} · ${info.port}/${info.proto}` : `Port ${info.port}/${info.proto}`}
            </button>
          </h1>
          <div className="machine-detail__subtitle">
            {parent ? `${parent.name} · ${parent.kind}` : service.subtitle}
          </div>
        </div>
        <div className="machine-detail__status">
          <StatusDot status={service.status} />
          {service.status}
        </div>
      </header>

      <Section title="Port properties">
        <div className="machine-detail__props">
          {properties.map(([label, value]) => (
            <div className="machine-detail__prop" key={label}>
              <span className="machine-detail__prop-label">{label}</span>
              <span className="machine-detail__prop-value">{value}</span>
            </div>
          ))}
        </div>
      </Section>

      {output ? (
        <Section title="Service output">
          <pre className="service-detail__output">{output}</pre>
        </Section>
      ) : null}

      {web ? (
        <Section title="Web paths" count={directories.length}>
          {directories.length ? (
            <>
              <div className="service-detail__url">
                {scheme}://{parent?.name || service.subtitle}:{info.port}
              </div>
              <DirectoryTree directories={directories} />
            </>
          ) : (
            <div className="machine-detail__empty">No web paths discovered.</div>
          )}
        </Section>
      ) : null}

      <ConnectionsSection
        entity={service}
        entities={entities}
        onSelectEntity={onSelectEntity}
      />
    </div>
  );
}