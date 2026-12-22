import { useRef, useState } from 'react';
import type { Entity } from '../../types';
import { resolveToolTarget, type ToolInterface } from '../../api/tools';

type Values = Record<string, string | boolean>;
type Tab = 'scan' | 'tcp' | 'udp' | 'port';

const TAB_MODE: Record<Tab, string> = {
  scan: 'network',
  tcp: 'tcp',
  udp: 'udp',
  port: 'port',
};

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value && value !== '—' ? value : '';
}

function machineId(entity: Entity): string {
  const value =
    propValue(entity, 'Machine ID') || propValue(entity, 'Inventory ID');
  return value.replace(/^#/, '');
}

function machineIp(entity: Entity): string {
  return propValue(entity, 'IP') || entity.name;
}

function machineHostname(entity: Entity): string {
  return propValue(entity, 'Hostname');
}

function machineType(entity: Entity): string {
  return (
    propValue(entity, 'Device') ||
    propValue(entity, 'OS') ||
    entity.subtitle.split(' · ')[0] ||
    '—'
  );
}

function domainKey(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, '');
}

interface OpenPort {
  port: number;
  proto: string;
  label: string;
}

function servicePort(entity: Entity): OpenPort | null {
  const raw = propValue(entity, 'Port') || entity.name;
  const match = raw.match(/(\d+)\s*\/\s*(tcp|udp)/i);
  if (!match) {
    const number = raw.match(/^(\d+)/);
    if (!number) return null;
    return {
      port: Number(number[1]),
      proto: 'tcp',
      label: propValue(entity, 'Service'),
    };
  }
  return {
    port: Number(match[1]),
    proto: match[2].toLowerCase(),
    label: propValue(entity, 'Service'),
  };
}

function MachineButton({
  entity,
  active,
  disabled,
  tag,
  onSelect,
}: {
  entity: Entity;
  active: boolean;
  disabled: boolean;
  tag?: string;
  onSelect: () => void;
}) {
  const hostname = machineHostname(entity);
  return (
    <button
      type="button"
      className={`scanner-row ${active ? 'is-active' : ''}`}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="scanner-row__id">#{machineId(entity) || '—'}</span>
      <span className="scanner-row__ip">{machineIp(entity)}</span>
      {hostname ? (
        <span className="scanner-row__host">{hostname}</span>
      ) : null}
      <span className="scanner-row__meta">{machineType(entity)}</span>
      {tag ? <span className="scanner-row__tag">{tag}</span> : null}
    </button>
  );
}

function DomainButton({
  name,
  label,
  meta,
  active,
  disabled,
  onSelect,
}: {
  name: string;
  label: string;
  meta: string;
  active: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`scanner-row ${active ? 'is-active' : ''}`}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="scanner-row__id">{label}</span>
      <span className="scanner-row__ip">{name}</span>
      <span className="scanner-row__meta">{meta}</span>
    </button>
  );
}

function ipToInt(value: string): number | null {
  const parts = value.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inSubnet(ip: string, ifaceIp: string, netmask: string): boolean {
  const ipInt = ipToInt(ip);
  const ifaceInt = ipToInt(ifaceIp);
  const maskInt = ipToInt(netmask);
  if (ipInt === null || ifaceInt === null || maskInt === null) return false;
  return (ipInt & maskInt) === (ifaceInt & maskInt);
}

function intToIp(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

function cidrFromMask(netmask: string): number | null {
  const maskInt = ipToInt(netmask);
  if (maskInt === null) return null;
  let cidr = 0;
  for (let i = 31; i >= 0; i -= 1) {
    if ((maskInt >>> i) & 1) cidr += 1;
    else break;
  }
  return cidr;
}

function defaultScanRange(ip: string, netmask: string): string | null {
  const ipInt = ipToInt(ip);
  const maskInt = ipToInt(netmask);
  let cidr = cidrFromMask(netmask);
  if (ipInt === null || maskInt === null || cidr === null) return null;
  if (cidr >= 31 || 2 ** (32 - cidr) > 1024) cidr = 24;
  const bits = cidr === 0 ? 0 : (0xffffffff << (32 - cidr)) >>> 0;
  return `${intToIp((ipInt & bits) >>> 0)}/${cidr}`;
}

function modeTab(mode: string): Tab {
  if (mode === 'tcp') return 'tcp';
  if (mode === 'udp') return 'udp';
  if (mode === 'port') return 'port';
  return 'scan';
}

export function ScannerForm({
  sessionId,
  values,
  setValue,
  interfaces,
  entities,
  running,
}: {
  sessionId: string;
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  interfaces: ToolInterface[];
  entities: Entity[];
  running: boolean;
}) {
  const mode = String(values.mode ?? 'network');
  const tab = modeTab(mode);
  const target = String(values.target ?? '');
  const selected = String(values.selected ?? '');
  const port = String(values.port ?? '80');
  const [resolving, setResolving] = useState(false);
  const [domainError, setDomainError] = useState(false);
  const resolveSeq = useRef(0);
  const selectedInterface = String(values.interface ?? '');
  const machines = entities
    .filter((entity) => entity.kind === 'machine')
    .filter((entity) => {
      const ip = machineIp(entity);
      return !(ip.startsWith('127.') || ip === '::1');
    })
    .sort((left, right) => Number(machineId(left)) - Number(machineId(right)));
  const domainMap = new Map<string, Entity>();
  for (const entity of entities) {
    if (entity.kind !== 'domain' && entity.kind !== 'subdomain') continue;
    const key = domainKey(entity.name);
    if (!key || key === '[self]') continue;
    const current = domainMap.get(key);
    if (!current || (current.kind === 'subdomain' && entity.kind === 'domain')) {
      domainMap.set(key, entity);
    }
  }
  const domainRoots = new Set<string>();
  for (const key of domainMap.keys()) {
    const hasParent = [...domainMap.keys()].some(
      (other) => other !== key && key.endsWith(`.${other}`),
    );
    if (!hasParent) domainRoots.add(key);
  }
  const domains = [...domainMap.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  const domainLabel = (entity: Entity) =>
    entity.kind === 'domain' && domainRoots.has(domainKey(entity.name))
      ? 'ROOT'
      : 'SUB';
  const domainMeta = (entity: Entity) => {
    if (domainLabel(entity) === 'ROOT') return 'root domain';
    const key = domainKey(entity.name);
    const parent = [...domainMap.keys()]
      .filter((other) => other !== key && key.endsWith(`.${other}`))
      .sort((left, right) => right.length - left.length)[0];
    return parent ? `subdomain of ${parent}` : 'subdomain';
  };
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const selectedTarget =
    machines.find((entity) => machineIp(entity) === selected) ??
    domains.find((entity) => entity.name === selected) ??
    machines.find((entity) => machineIp(entity) === target);
  const targetMachineIds = new Set<string>();
  if (selectedTarget?.kind === 'machine') {
    for (const machine of machines) {
      if (machineIp(machine) === machineIp(selectedTarget)) {
        targetMachineIds.add(machine.id);
      }
    }
  } else if (selectedTarget) {
    for (const relation of selectedTarget.relations ?? []) {
      if (entityById.get(relation.id)?.kind === 'machine') {
        targetMachineIds.add(relation.id);
      }
    }
    for (const machine of machines) {
      const related = (machine.relations ?? []).some(
        (relation) => relation.id === selectedTarget.id,
      );
      const domain = propValue(machine, 'Domain');
      if (related || domain.toLowerCase() === selectedTarget.name.toLowerCase()) {
        targetMachineIds.add(machine.id);
      }
    }
  }
  if (target) {
    for (const machine of machines) {
      if (machineIp(machine) === target) targetMachineIds.add(machine.id);
    }
  }
  const targetMachineIps = new Set<string>();
  for (const id of targetMachineIds) {
    const machine = entityById.get(id);
    if (machine) targetMachineIps.add(machineIp(machine));
  }
  const openPorts: OpenPort[] = [];
  const seenPorts = new Set<number>();
  if (targetMachineIds.size > 0) {
    for (const entity of entities) {
      if (entity.kind !== 'service') continue;
      const parent = entity.parentId ? entityById.get(entity.parentId) : undefined;
      const belongs =
        (entity.parentId !== null &&
          entity.parentId !== undefined &&
          targetMachineIds.has(entity.parentId)) ||
        (entity.relations ?? []).some((relation) =>
          targetMachineIds.has(relation.id),
        ) ||
        Boolean(
          parent &&
            parent.kind === 'machine' &&
            targetMachineIps.has(machineIp(parent)),
        );
      if (!belongs) continue;
      const info = servicePort(entity);
      if (!info || seenPorts.has(info.port)) continue;
      seenPorts.add(info.port);
      openPorts.push(info);
    }
  }
  openPorts.sort((left, right) => left.port - right.port);
  const selectedIface = interfaces.find((item) => item.name === selectedInterface);
  const scanRange = String(values.range ?? '');
  const selectedCidr = selectedIface ? cidrFromMask(selectedIface.netmask) : null;
  const selectedDefaultRange = selectedIface
    ? defaultScanRange(selectedIface.ip, selectedIface.netmask)
    : null;
  const onInterface = (entity: Entity) =>
    Boolean(
      selectedIface &&
        inSubnet(machineIp(entity), selectedIface.ip, selectedIface.netmask),
    );
  const interfaceMachineCount = machines.filter(onInterface).length;

  const selectTab = (next: Tab) => {
    if (next === 'scan') {
      setValue('mode', target ? 'host' : 'network');
      return;
    }
    setValue('mode', TAB_MODE[next]);
  };

  const selectMachine = (ip: string) => {
    resolveSeq.current += 1;
    setResolving(false);
    setDomainError(false);
    setValue('selected', ip);
    setValue('target', ip);
  };

  const selectDomain = (name: string) => {
    setValue('selected', name);
    setValue('target', '');
    setDomainError(false);
    const seq = resolveSeq.current + 1;
    resolveSeq.current = seq;
    setResolving(true);
    void resolveToolTarget(sessionId, name)
      .then((result) => {
        if (resolveSeq.current !== seq) return;
        setValue('target', result.ip || name);
        setDomainError(!result.ip);
      })
      .catch(() => {
        if (resolveSeq.current !== seq) return;
        setValue('target', name);
        setDomainError(true);
      })
      .finally(() => {
        if (resolveSeq.current === seq) setResolving(false);
      });
  };

  const updateTarget = (value: string) => {
    resolveSeq.current += 1;
    setResolving(false);
    setDomainError(false);
    setValue('target', value);
    setValue('selected', value);
  };

  return (
    <div className="scanner-form">
      <div className="scanner-tabs" role="tablist" aria-label="Scanner mode">
        {(
          [
            ['scan', 'Scan'],
            ['tcp', 'TCP scan'],
            ['udp', 'UDP scan'],
            ['port', 'Port-inspector'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`scanner-tab ${tab === id ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => selectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'scan' ? (
        <>
          <div className="scanner-scan-grid scanner-scan-grid--fixed">
            <div className="scanner-panel">
            <div className="scanner-section-label">Network interfaces</div>
            <div className="scanner-list">
              {interfaces.length === 0 ? (
                <div className="scanner-empty">No active interfaces found.</div>
              ) : null}
              {interfaces.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  className={`scanner-row ${
                    mode === 'network' && selectedInterface === item.name ? 'is-active' : ''
                  }`}
                  disabled={running}
                  onClick={() => {
                    setValue('interface', item.name);
                    setValue('target', '');
                    setValue('range', '');
                    setValue('mode', 'network');
                  }}
                >
                  <span className="scanner-row__id">{item.name}</span>
                  <span className="scanner-row__ip">{item.ip}</span>
                  <span className="scanner-row__meta">{item.netmask}</span>
                </button>
              ))}
            </div>
            {selectedIface && mode === 'network' ? (
              <div className="scanner-iface-detail">
                <div>
                  <span>Address</span>
                  <b>{selectedIface.ip}</b>
                </div>
                <div>
                  <span>Netmask</span>
                  <b>
                    {selectedIface.netmask}
                    {selectedCidr !== null ? ` (/${selectedCidr})` : ''}
                  </b>
                </div>
                <div>
                  <span>Default scan</span>
                  <b>{selectedDefaultRange ?? '—'}</b>
                </div>
              </div>
            ) : null}
            {mode === 'network' ? (
              <label className="tool-field scanner-range">
                <span className="tool-field__label">Scan range</span>
                <input
                  className="tool-input"
                  value={scanRange}
                  placeholder={
                    selectedDefaultRange
                      ? `${selectedDefaultRange} (default)`
                      : 'e.g. 192.168.1.0/24'
                  }
                  disabled={running || !selectedIface}
                  onChange={(event) => setValue('range', event.target.value)}
                />
              </label>
            ) : null}
          </div>

          <div className="scanner-panel">
            <div className="scanner-section-label">
              Known machines · {machines.length}
              {selectedIface ? ` · ${interfaceMachineCount} on ${selectedIface.name}` : ''}
            </div>
            <div className="scanner-list scanner-list--scan">
              {machines.length === 0 ? (
                <div className="scanner-empty">
                  No inventoried machines yet. Run the network scan to discover hosts.
                </div>
              ) : null}
              {machines.map((entity) => (
                <MachineButton
                  key={entity.id}
                  entity={entity}
                  active={mode === 'host' && selected === machineIp(entity)}
                  disabled={running}
                  tag={onInterface(entity) ? 'on iface' : undefined}
                  onSelect={() => {
                    selectMachine(machineIp(entity));
                    setValue('mode', 'host');
                  }}
                />
              ))}
            </div>
            <div className="scanner-section-label">
              Domains · {domains.length}
            </div>
            <div className="scanner-list scanner-list--scan-domains">
              {domains.length === 0 ? (
                <div className="scanner-empty">No inventoried domains yet.</div>
              ) : null}
              {domains.map((entity) => (
                <DomainButton
                  key={entity.id}
                  name={entity.name}
                  label={domainLabel(entity)}
                  meta={domainMeta(entity)}
                  active={mode === 'host' && selected === entity.name}
                  disabled={running}
                  onSelect={() => {
                    selectDomain(entity.name);
                    setValue('mode', 'host');
                  }}
                />
              ))}
            </div>
          </div>
          </div>

          <div className="scanner-fixed-fields">
            <label className="tool-field scanner-target-field">
              <span className="tool-field__label">Target IP</span>
              <input
                className="tool-input"
                value={target}
                placeholder="IP, machine ID or domain"
                disabled={running}
                onChange={(event) => {
                  const next = event.target.value;
                  setValue('target', next);
                  setValue('mode', next.trim() ? 'host' : 'network');
                }}
              />
            </label>
          </div>
        </>
      ) : (
        <>
          <div className="scanner-target-select">
            <div className="scanner-panel">
              <div className="scanner-section-label">
                Machines · {machines.length}
              </div>
              <div className="scanner-list scanner-target-list">
                {machines.length === 0 ? (
                  <div className="scanner-empty">No inventoried machines yet.</div>
                ) : null}
                {machines.map((entity) => (
                  <MachineButton
                    key={entity.id}
                    entity={entity}
                    active={selected === machineIp(entity)}
                    disabled={running}
                    onSelect={() => selectMachine(machineIp(entity))}
                  />
                ))}
              </div>
            </div>

            <div className="scanner-panel">
              <div className="scanner-section-label">
                Domains · {domains.length}
              </div>
              <div className="scanner-list scanner-target-list">
                {domains.length === 0 ? (
                  <div className="scanner-empty">No inventoried domains yet.</div>
                ) : null}
                {domains.map((entity) => (
                  <DomainButton
                    key={entity.id}
                    name={entity.name}
                    label={domainLabel(entity)}
                    meta={domainMeta(entity)}
                    active={selected === entity.name}
                    disabled={running}
                    onSelect={() => selectDomain(entity.name)}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="scanner-fixed-fields">
            <label className="tool-field scanner-target-field">
              <span className="tool-field__label">Target IP</span>
              <input
                className="tool-input"
                value={target}
                placeholder="e.g. 192.168.1.10"
                disabled={running}
                onChange={(event) => updateTarget(event.target.value)}
              />
              <span className="tool-field__help">
                {resolving
                  ? `Resolving ${selected}...`
                  : domainError
                    ? `Could not resolve ${selected} to an IPv4. The scan will retry when it starts.`
                    : selected && selected !== target
                      ? `Resolved from ${selected}. Tests run against this IP.`
                      : 'Tests run against this IP. You can edit it.'}
              </span>
            </label>
          </div>

          {tab === 'port' ? (
            <>
              <div className="scanner-panel">
                <div className="scanner-section-label">
                  Open ports
                  {selectedTarget ? ` · ${selectedTarget.name}` : ''}
                </div>
                <div className="scanner-list scanner-port-list">
                  {openPorts.length === 0 ? (
                    <div className="scanner-empty">
                      {selectedTarget
                        ? 'No open ports recorded for this target.'
                        : 'Select a machine or domain to list its open ports.'}
                    </div>
                  ) : null}
                  {openPorts.map((item) => (
                    <button
                      key={`${item.port}/${item.proto}`}
                      type="button"
                      className={`scanner-row ${
                        Number(port) === item.port ? 'is-active' : ''
                      }`}
                      disabled={running}
                      onClick={() => setValue('port', String(item.port))}
                    >
                      <span className="scanner-row__id">
                        {item.port}/{item.proto}
                      </span>
                      <span className="scanner-row__meta">
                        {item.label || 'open'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="scanner-fixed-fields">
                <label className="tool-field scanner-port-field">
                  <span className="tool-field__label">Port</span>
                  <input
                    className="tool-input"
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    disabled={running}
                    onChange={(event) => setValue('port', event.target.value)}
                  />
                </label>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
