import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Entity, WorkspaceFile } from '../../types';
import {
  DEFAULT_SHOW_CODES,
  DEFAULT_VHOST_SHOW_CODES,
  IMPERSONATION_PROFILES,
} from '../../console/tools';
import { toolWordlists } from '../../api/tools';
import { Button } from '../ui/primitives';

type Values = Record<string, string | boolean>;
type Mode = 'directory' | 'passive' | 'dns' | 'vhost';
type BrowseMode = 'machine' | 'domain';

const PASSIVE_SOURCES: [string, string][] = [
  ['source_ct', 'Certificate Transparency'],
  ['source_pdns', 'Passive DNS'],
  ['source_archives', 'Web archives'],
  ['source_dns', 'DNS records'],
  ['source_tls', 'TLS SAN'],
  ['source_reverse', 'Reverse DNS'],
];

interface TargetEntry {
  key: string;
  value: string;
  type: string;
  title: string;
  meta: string;
  search: string;
}

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value && value !== '—' ? value : '';
}

function machineId(entity: Entity): string {
  return (
    propValue(entity, 'Machine ID') || propValue(entity, 'Inventory ID')
  ).replace(/^#/, '');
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
    ''
  );
}

function domainKey(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, '');
}

function targetHost(value: string): string {
  const raw = value.trim();
  if (!raw) return '';
  if (raw.includes('://')) {
    try {
      return new URL(raw).hostname;
    } catch {
      return '';
    }
  }
  return raw.split('/')[0].split(':')[0];
}

function wordlistOptions(entities: Entity[], files: WorkspaceFile[]): string[] {
  // The fuzzer resolves wordlists by file name inside the session `lst/`
  // directory (then the shared and stock directories). Paths such as
  // `dictionaries/common.txt` or `lst/common.txt` are not valid here: they
  // duplicate the same dictionary and point to folders that may not exist.
  const names = new Set<string>();
  files
    .filter(
      (file) =>
        !file.missing &&
        (file.path.startsWith('dictionaries/') ||
          file.path.startsWith('lst/')),
    )
    .forEach((file) => names.add(file.name));
  entities
    .filter((entity) => entity.kind === 'dictionary')
    .forEach((entity) => names.add(entity.name));
  return Array.from(names).sort();
}

function WordlistPicker({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string;
  options: string[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="wordlist-picker" ref={rootRef}>
      <input
        className="tool-input"
        value={value}
        placeholder="common.txt or full path"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-controls="fuzzer-wordlist-options"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      <button
        type="button"
        className="wordlist-picker__toggle"
        aria-label="Show wordlists"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronDown size={14} />
      </button>
      {open ? (
        <div
          className="wordlist-picker__menu"
          id="fuzzer-wordlist-options"
          role="listbox"
        >
          {options.length === 0 ? (
            <div className="wordlist-picker__empty">No wordlists found</div>
          ) : (
            options.map((name) => (
              <button
                type="button"
                key={name}
                role="option"
                aria-selected={name === value}
                className={`wordlist-picker__option ${
                  name === value ? 'is-active' : ''
                }`}
                onClick={() => {
                  onChange(name);
                  setOpen(false);
                }}
              >
                {name}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export function FuzzerForm({
  sessionId,
  values,
  setValue,
  entities,
  files,
  running,
}: {
  sessionId: string;
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  entities: Entity[];
  files: WorkspaceFile[];
  running: boolean;
}) {
  const mode = (String(values.mode ?? 'directory') || 'directory') as Mode;
  const isDirectory = mode === 'directory';
  // Status-code and size filters are independent for Directory, DNS brute and
  // VHOST brute. They are stored under mode-scoped keys so editing one mode
  // does not change the others.
  const showCodesKey = `${mode}:show_codes`;
  const hideRangeKey = `${mode}:hide_range`;
  const threadsKey = `${mode}:threads`;
  const schemeKey = `${mode}:scheme`;
  const portKey = `${mode}:port`;
  const timeoutKey = `${mode}:timeout`;
  const defaultThreads = mode === 'dns' ? '20' : '100';
  const defaultScheme = mode === 'vhost' ? 'http' : 'https';
  const defaultPort = defaultScheme === 'https' ? '443' : '80';
  const defaultTimeout = mode === 'dns' ? '1' : '5';
  const defaultShowCodes =
    mode === 'vhost' ? DEFAULT_VHOST_SHOW_CODES : DEFAULT_SHOW_CODES;
  const currentScheme = String(values[schemeKey] ?? defaultScheme);
  const currentPort = String(values[portKey] ?? defaultPort);
  const dnsOnly = mode === 'dns' && Boolean(values.dns_only);
  const target = String(values.target ?? '');
  const [remoteWordlists, setRemoteWordlists] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [browse, setBrowse] = useState<BrowseMode>('machine');

  useEffect(() => {
    let cancelled = false;
    void toolWordlists(sessionId).then((items) => {
      if (!cancelled) setRemoteWordlists(items);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const wordlists = useMemo(() => {
    const names = new Set(remoteWordlists);
    wordlistOptions(entities, files).forEach((name) => names.add(name));
    return Array.from(names).sort();
  }, [remoteWordlists, entities, files]);

  const machines = entities
    .filter((entity) => entity.kind === 'machine')
    .filter((entity) => {
      const ip = machineIp(entity);
      return !(ip.startsWith('127.') || ip === '::1');
    })
    .sort(
      (left, right) =>
        Number(machineId(left) || Number.MAX_SAFE_INTEGER) -
          Number(machineId(right) || Number.MAX_SAFE_INTEGER) ||
        machineIp(left).localeCompare(machineIp(right)),
    );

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
  const domainParent = (name: string): string => {
    const key = domainKey(name);
    return (
      [...domainMap.keys()]
        .filter((other) => other !== key && key.endsWith(`.${other}`))
        .sort((left, right) => right.length - left.length)[0] ?? ''
    );
  };
  const domains = [...domainMap.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );

  const machineEntries: TargetEntry[] = machines.map((entity) => {
    const ip = machineIp(entity);
    const hostname = machineHostname(entity);
    const type = machineType(entity);
    const meta = [`#${machineId(entity) || '—'}`, hostname, type]
      .filter(Boolean)
      .join(' · ');
    return {
      key: entity.id,
      value: ip,
      type: 'MACHINE',
      title: ip,
      meta,
      search: [ip, hostname, type, entity.subtitle, entity.name]
        .join(' ')
        .toLowerCase(),
    };
  });

  const domainEntries: TargetEntry[] = domains.map((entity) => {
    const root = domainRoots.has(domainKey(entity.name));
    const parent = root ? '' : domainParent(entity.name);
    return {
      key: entity.id,
      value: entity.name,
      type: root ? 'ROOT' : 'SUB',
      title: entity.name,
      meta: parent ? `subdomain of ${parent}` : 'root domain',
      search: [entity.name, entity.subtitle, parent]
        .join(' ')
        .toLowerCase(),
    };
  });

  const effectiveBrowse: BrowseMode = isDirectory ? browse : 'domain';
  const searching = search.trim().length > 0;
  const needle = search.trim().toLowerCase();
  const searchEntries = isDirectory
    ? [...machineEntries, ...domainEntries]
    : domainEntries;
  const visible = searching
    ? searchEntries.filter((entry) => entry.search.includes(needle))
    : effectiveBrowse === 'machine'
      ? machineEntries
      : domainEntries;

  const selectTarget = (value: string) => {
    const scheme = String(
      values[`${mode}:scheme`] ?? (mode === 'vhost' ? 'http' : 'https'),
    );
    setValue(
      'target',
      isDirectory ? `${scheme}://${value}/FUZZ` : value,
    );
  };
  const selectScope = (scope: 'directory' | 'subdomains') => {
    if (scope === 'directory') {
      setValue('mode', 'directory');
      return;
    }
    if (isDirectory) {
      setValue('target', targetHost(target));
      setValue('mode', 'passive');
    }
  };
  const selectedHost = targetHost(target);

  return (
    <div className="scanner-form fuzzer-form">
      <div className="scanner-tabs" role="tablist" aria-label="Fuzzer scope">
        {(
          [
            ['directory', 'Directory'],
            ['subdomains', 'Subdomains'],
          ] as const
        ).map(([id, label]) => {
          const active = id === 'directory' ? isDirectory : !isDirectory;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`scanner-tab ${active ? 'is-active' : ''}`}
              disabled={running}
              onClick={() => selectScope(id)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {!isDirectory ? (
        <div
          className="scanner-tabs fuzzer-subtabs"
          role="tablist"
          aria-label="Subdomain mode"
        >
          {(
            [
              ['passive', 'PASSIVE'],
              ['dns', 'DNS BRUTE'],
              ['vhost', 'VHOST BRUTE'],
            ] as [Mode, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={`scanner-tab ${mode === id ? 'is-active' : ''}`}
              disabled={running}
              onClick={() => setValue('mode', id)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="fuzzer-target">
        <div className="fuzzer-target__head">
          {isDirectory ? (
            <div className="fuzzer-target__tabs" role="tablist" aria-label="Target type">
              {(
                [
                  ['machine', `Machines ${machines.length}`],
                  ['domain', `Domains ${domains.length}`],
                ] as [BrowseMode, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={effectiveBrowse === id}
                  className={`scanner-tab ${
                    effectiveBrowse === id && !searching ? 'is-active' : ''
                  }`}
                  disabled={running}
                  onClick={() => {
                    setBrowse(id);
                    setSearch('');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <span className="fuzzer-target__mode">Domains</span>
          )}
          <input
            className="tool-input fuzzer-target__search"
            value={search}
            placeholder="Search all targets…"
            disabled={running}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="scanner-section-label">
          {searching
            ? `Search results · ${visible.length}`
            : effectiveBrowse === 'machine'
              ? `Machines · ${machines.length}`
              : `Domains · ${domains.length}`}
        </div>
        <div className="scanner-list fuzzer-target__list">
          {visible.length === 0 ? (
            <div className="scanner-empty">
              {searching
                ? 'No targets match your search.'
                : 'No matching inventory targets.'}
            </div>
          ) : null}
          {visible.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`scanner-row ${
                selectedHost === entry.value ? 'is-active' : ''
              }`}
              disabled={running}
              onClick={() => selectTarget(entry.value)}
            >
              <span className="scanner-row__id">{entry.type}</span>
              <span className="scanner-row__ip">{entry.title}</span>
              <span className="scanner-row__meta">{entry.meta}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="tool-field">
        <span className="tool-field__label">Target</span>
        <input
          className="tool-input"
          value={target}
          placeholder={
            isDirectory
              ? 'https://sub.domain.com/FUZZ'
              : 'example.com'
          }
          disabled={running}
          onChange={(event) => setValue('target', event.target.value)}
        />
      </label>

      <div className="fuzzer-grid">
        {mode === 'passive' ? (
          <div className="fuzzer-sources">
            <div className="scanner-section-label">Passive sources</div>
            {PASSIVE_SOURCES.map(([key, label]) => (
              <label className="tool-check" key={key}>
                <input
                  type="checkbox"
                  checked={values[key] !== false}
                  disabled={running}
                  onChange={(event) => setValue(key, event.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        ) : null}

        {mode !== 'passive' ? (
          <label className="tool-field tool-field--wide">
            <span className="tool-field__label">Wordlist</span>
            <WordlistPicker
              value={String(values.wordlist ?? '')}
              options={wordlists}
              disabled={running}
              onChange={(value) => setValue('wordlist', value)}
            />
          </label>
        ) : null}

        {mode !== 'passive' && !dnsOnly ? (
          <label className="tool-field">
            <span className="tool-field__label">Threads</span>
            <input
              className="tool-input"
              type="number"
              min={1}
              max={200}
              value={String(values[threadsKey] ?? defaultThreads)}
              disabled={running}
              onChange={(event) => setValue(threadsKey, event.target.value)}
            />
            {mode === 'dns' ? (
              <span className="tool-field__help">
                Recommended: 16–32 to avoid saturating the resolver.
              </span>
            ) : null}
          </label>
        ) : null}

        {mode === 'directory' || mode === 'vhost' ? (
          <label className="tool-field">
            <span className="tool-field__label">HTTP method</span>
            <select
              className="tool-input"
              value={String(values.method ?? 'GET')}
              disabled={running}
              onChange={(event) => setValue('method', event.target.value)}
            >
              {['GET', 'HEAD'].map((method) => (
                <option value={method} key={method}>{method}</option>
              ))}
            </select>
          </label>
        ) : null}

        {mode === 'directory' || mode === 'vhost' ? (
          <label className="tool-field">
            <span className="tool-field__label">Scheme</span>
            <select
              className="tool-input"
              value={currentScheme}
              disabled={running}
              onChange={(event) => {
                const next = event.target.value;
                const nextPort = next === 'https' ? '443' : '80';
                const oldPort = currentScheme === 'https' ? '443' : '80';
                setValue(schemeKey, next);
                if (!currentPort || currentPort === oldPort) {
                  setValue(portKey, nextPort);
                }
              }}
            >
              <option value="https">https</option>
              <option value="http">http</option>
            </select>
          </label>
        ) : null}

        {mode === 'directory' || mode === 'vhost' ? (
          <label className="tool-field">
            <span className="tool-field__label">Port</span>
            <input
              className="tool-input"
              type="number"
              min={1}
              max={65535}
              value={currentPort}
              disabled={running}
              onChange={(event) => setValue(portKey, event.target.value)}
            />
          </label>
        ) : null}

        {mode !== 'passive' && !dnsOnly ? (
          <div className="tool-field tool-field--wide">
            <span className="tool-field__label">Show codes</span>
            <div className="tool-field__row">
              <input
                className="tool-input"
                value={String(values[showCodesKey] ?? defaultShowCodes)}
                placeholder="200,301,302,403…"
                disabled={running}
                onChange={(event) =>
                  setValue(showCodesKey, event.target.value)
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="tool-field__reset"
                disabled={running}
                title={`Reset to ${defaultShowCodes}`}
                onClick={() => setValue(showCodesKey, defaultShowCodes)}
              >
                Reset
              </Button>
            </div>
          </div>
        ) : null}

        {mode !== 'passive' && !dnsOnly ? (
          <label className="tool-field">
            <span className="tool-field__label">Hide size range</span>
            <input
              className="tool-input"
              value={String(values[hideRangeKey] ?? '')}
              placeholder="size or min-max"
              disabled={running}
              onChange={(event) =>
                setValue(hideRangeKey, event.target.value)
              }
            />
          </label>
        ) : null}

        {mode !== 'passive' ? (
          <label className="tool-check">
            <input
              type="checkbox"
              checked={Boolean(values.wildcard)}
              disabled={running}
              onChange={(event) => setValue('wildcard', event.target.checked)}
            />
            {dnsOnly
              ? 'Wildcard detection & IP filtering'
              : 'Wildcard detection'}
          </label>
        ) : null}

        {mode === 'directory' ? (
          <label className="tool-check">
            <input
              type="checkbox"
              checked={Boolean(values.follow)}
              disabled={running}
              onChange={(event) => setValue('follow', event.target.checked)}
            />
            Follow redirects
          </label>
        ) : null}

        {mode === 'directory' || mode === 'vhost' ? (
          <label className="tool-field">
            <span className="tool-field__label">Browser emulation</span>
            <select
              className="tool-input"
              value={String(values.impersonate_profile ?? 'chrome')}
              disabled={running}
              onChange={(event) =>
                setValue('impersonate_profile', event.target.value)
              }
            >
              {IMPERSONATION_PROFILES.map((option) => (
                <option value={option.value} key={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {mode !== 'passive' ? (
          <label className="tool-field">
            <span className="tool-field__label">Timeout (s)</span>
            <input
              className="tool-input"
              type="number"
              min={0.1}
              max={120}
              step={0.1}
              value={String(values[timeoutKey] ?? defaultTimeout)}
              disabled={running}
              onChange={(event) => setValue(timeoutKey, event.target.value)}
            />
          </label>
        ) : null}

        {mode === 'dns' ? (
          <label className="tool-check">
            <input
              type="checkbox"
              checked={Boolean(values.dns_only)}
              disabled={running}
              onChange={(event) => setValue('dns_only', event.target.checked)}
            />
            DNS only (resolve, no HTTP)
          </label>
        ) : null}
      </div>
    </div>
  );
}
