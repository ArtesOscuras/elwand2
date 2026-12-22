import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Entity } from '../../types';
import type { ToolBrowser } from '../../api/tools';
import { subdomainsForDomain, visibleRootDomains } from '../../lib/domainUtils';

type Values = Record<string, string | boolean>;

function targetValue(entity: Entity): string {
  if (entity.kind === 'machine') {
    return entity.props.find((prop) => prop.label === 'IP')?.value ?? entity.name;
  }
  return entity.name;
}

function machineId(entity: Entity): string {
  return entity.props.find((prop) => prop.label === 'Machine ID')?.value ?? '—';
}

function TargetRow({
  entity,
  selected,
  running,
  expanded,
  hasSubdomains,
  subdomain = false,
  onSelect,
  onToggle,
}: {
  entity: Entity;
  selected: boolean;
  running: boolean;
  expanded?: boolean;
  hasSubdomains?: boolean;
  subdomain?: boolean;
  onSelect: () => void;
  onToggle?: () => void;
}) {
  const value = targetValue(entity);
  const kind =
    entity.kind === 'machine'
      ? `#${machineId(entity)}`
      : entity.kind === 'domain'
        ? 'ROOT'
        : 'SUB';
  return (
    <button
      type="button"
      className={`scanner-row ${selected ? 'is-active' : ''} ${
        subdomain ? 'scanner-row--sub' : ''
      }`}
      disabled={running}
      onClick={onSelect}
      onDoubleClick={(event) => {
        if (!hasSubdomains || !onToggle) return;
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
      title={
        hasSubdomains
          ? 'Double-click to show or hide subdomains'
          : entity.subtitle
      }
    >
      <span className="scanner-row__chevron">
        {hasSubdomains ? (
          expanded ? (
            <ChevronDown size={12} />
          ) : (
            <ChevronRight size={12} />
          )
        ) : null}
      </span>
      <span className="scanner-row__id">{kind}</span>
      <span className="scanner-row__ip">{value}</span>
      <span className="scanner-row__meta">{entity.subtitle}</span>
    </button>
  );
}

export function WebrecorderForm({
  values,
  setValue,
  entities,
  browsers,
  running,
}: {
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  entities: Entity[];
  browsers: ToolBrowser[];
  running: boolean;
}) {
  const target = String(values.target ?? '');
  const url = String(values.url ?? '');
  const name = String(values.name ?? '');
  const scope = String(values.scope ?? '');
  const scopeEnabled = Boolean(values.scope_enabled);
  const browser = String(values.browser ?? '');

  const machines = useMemo(
    () =>
      entities
        .filter((entity) => {
          if (entity.kind !== 'machine') return false;
          const value = targetValue(entity).toLowerCase();
          return Boolean(value) && value !== '—' && value !== 'unknown';
        })
        .sort((left, right) => left.name.localeCompare(right.name)),
    [entities],
  );
  const domains = useMemo(() => visibleRootDomains(entities), [entities]);
  const subdomainsByDomain = useMemo(() => {
    const map = new Map<string, Entity[]>();
    for (const domain of domains) {
      map.set(
        domain.id,
        subdomainsForDomain(domain, entities).filter(
          (subdomain) => subdomain.name !== '[self]',
        ),
      );
    }
    return map;
  }, [domains, entities]);

  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(() => {
    const next = new Set<string>();
    for (const domain of visibleRootDomains(entities)) {
      if (
        subdomainsForDomain(domain, entities).some(
          (subdomain) => subdomain.name === target,
        )
      ) {
        next.add(domain.id);
      }
    }
    return next;
  });

  const toggleDomain = (id: string) => {
    setExpandedDomains((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectTarget = (value: string) => {
    setValue('target', value);
    if (!url.trim()) setValue('url', `https://${value}/`);
  };

  return (
    <div className="scanner-form">
      <div className="scanner-panel">
        <div className="scanner-section-label">Target</div>
        <div className="scanner-list scanner-list--webrecorder">
          {machines.length === 0 && domains.length === 0 ? (
            <div className="scanner-empty">
              No machines or root domains in this session.
            </div>
          ) : null}

          {machines.length ? (
            <div className="scanner-list__group">Machines</div>
          ) : null}
          {machines.map((entity) => (
            <TargetRow
              key={entity.id}
              entity={entity}
              selected={target === targetValue(entity)}
              running={running}
              onSelect={() => selectTarget(targetValue(entity))}
            />
          ))}

          {domains.length ? (
            <div className="scanner-list__group">Root domains</div>
          ) : null}
          {domains.map((entity) => {
            const subdomains = subdomainsByDomain.get(entity.id) ?? [];
            const open = expandedDomains.has(entity.id);
            return (
              <div key={entity.id} className="scanner-domain">
                <TargetRow
                  entity={entity}
                  selected={target === targetValue(entity)}
                  running={running}
                  expanded={open}
                  hasSubdomains={subdomains.length > 0}
                  onSelect={() => selectTarget(targetValue(entity))}
                  onToggle={() => toggleDomain(entity.id)}
                />
                {open
                  ? subdomains.map((subdomain) => (
                      <TargetRow
                        key={subdomain.id}
                        entity={subdomain}
                        subdomain
                        selected={target === targetValue(subdomain)}
                        running={running}
                        onSelect={() => selectTarget(targetValue(subdomain))}
                      />
                    ))
                  : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="fuzzer-grid">
        <label className="tool-field tool-field--wide">
          <span className="tool-field__label">URL</span>
          <input
            className="tool-input"
            value={url}
            placeholder="https://target/"
            disabled={running}
            onChange={(event) => setValue('url', event.target.value)}
          />
        </label>

        <label className="tool-field">
          <span className="tool-field__label">Navigation name</span>
          <input
            className="tool-input"
            value={name}
            placeholder="optional folder name"
            disabled={running}
            onChange={(event) => setValue('name', event.target.value)}
          />
        </label>

        <label className="tool-field">
          <span className="tool-field__label">Browser</span>
          <select
            className="tool-input"
            value={browser}
            disabled={running}
            onChange={(event) => setValue('browser', event.target.value)}
          >
            {browsers.length === 0 ? (
              <option value="">No Chromium browser found</option>
            ) : null}
            {browsers.map((item) => (
              <option value={item.path} key={item.path}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="tool-check">
          <input
            type="checkbox"
            checked={scopeEnabled}
            disabled={running}
            onChange={(event) => {
              setValue('scope_enabled', event.target.checked);
              if (!event.target.checked) setValue('scope', '');
            }}
          />
          Only capture matching domain
        </label>

        <label className="tool-field">
          <span className="tool-field__label">Scope domain</span>
          <input
            className="tool-input"
            value={scope}
            placeholder="example.com"
            disabled={running || !scopeEnabled}
            onChange={(event) => setValue('scope', event.target.value)}
          />
        </label>
      </div>
    </div>
  );
}
