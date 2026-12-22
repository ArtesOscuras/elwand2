import { useState } from 'react';
import type { Entity, WorkspaceFile } from '../../types';

type Values = Record<string, string | boolean>;
type Tab = 'wordlist' | 'mask';

const MODE_BY_TYPE: Record<string, string> = {
  ntlm: '1000',
  md5: '0',
  sha1: '100',
  'sha-1': '100',
  sha256: '1400',
  'sha-256': '1400',
  sha512: '1700',
  'sha-512': '1700',
  sha512crypt: '1800',
  bcrypt: '3200',
  netntlmv2: '5600',
  kerberoast: '13100',
  'as-rep': '18200',
  wpa: '22000',
  'wpa-pbkdf2': '22000',
};

function hashProp(entity: Entity, label: string): string {
  return entity.props.find((prop) => prop.label.toLowerCase() === label.toLowerCase())?.value ?? '';
}

function modeFor(hashType: string): string {
  const key = hashType.toLowerCase().replace(/\s+/g, '');
  for (const [name, mode] of Object.entries(MODE_BY_TYPE)) {
    if (key.includes(name.replace(/\s+/g, ''))) return mode;
  }
  return '';
}

function fileOptions(files: WorkspaceFile[]): string[] {
  return files
    .filter((file) => file.path.endsWith('.txt') || file.path.endsWith('.rule'))
    .map((file) => file.path)
    .sort();
}

export function HashcatForm({
  values,
  setValue,
  entities,
  files,
  running,
}: {
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  entities: Entity[];
  files: WorkspaceFile[];
  running: boolean;
}) {
  const [tab, setTab] = useState<Tab>('wordlist');
  const hashes = entities.filter((entity) => entity.kind === 'hash');
  const lists = fileOptions(files);
  const mask = String(values.mask ?? '');
  const mode = String(values.mode ?? '');
  const hash = String(values.hash ?? '');
  const device = String(values.device ?? 'auto');

  const pickHash = (entity: Entity) => {
    const value = hashProp(entity, 'Hash') || hashProp(entity, 'Value');
    const type = hashProp(entity, 'Type');
    setValue('hash', value);
    const detected = modeFor(type);
    if (detected) setValue('mode', detected);
  };

  return (
    <div className="scanner-form">
      <div className="scanner-tabs" role="tablist" aria-label="Hashcat mode">
        {(
          [
            ['wordlist', 'Hashcat wordlist'],
            ['mask', 'Hashcat mask'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`scanner-tab ${tab === id ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="scanner-panel">
        <div className="scanner-section-label">Inventory hashes</div>
        <div className="scanner-list" style={{ maxHeight: 130 }}>
          {hashes.length === 0 ? (
            <div className="scanner-empty">No hashes in this session. Paste one below.</div>
          ) : null}
          {hashes.map((entity) => {
            const value = hashProp(entity, 'Hash') || hashProp(entity, 'Value');
            const type = hashProp(entity, 'Type');
            return (
              <button
                key={entity.id}
                type="button"
                className={`scanner-row ${hash === value ? 'is-active' : ''}`}
                disabled={running}
                onClick={() => pickHash(entity)}
              >
                <span className="scanner-row__id">{type || 'hash'}</span>
                <span className="scanner-row__ip">
                  {value.length > 48 ? `${value.slice(0, 48)}…` : value}
                </span>
                <span className="scanner-row__meta">{modeFor(type) ? `mode ${modeFor(type)}` : ''}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="fuzzer-grid">
        <label className="tool-field tool-field--wide">
          <span className="tool-field__label">Hash value</span>
          <textarea
            className="tool-input tool-textarea"
            value={hash}
            placeholder="paste or select an inventory hash"
            disabled={running}
            onChange={(event) => setValue('hash', event.target.value)}
          />
        </label>
        <label className="tool-field">
          <span className="tool-field__label">Hash mode</span>
          <input
            className="tool-input"
            value={mode}
            placeholder="0, 1000, 13100…"
            disabled={running}
            onChange={(event) => setValue('mode', event.target.value)}
          />
        </label>
        <label className="tool-field">
          <span className="tool-field__label">Device</span>
          <select
            className="tool-input"
            value={device}
            disabled={running}
            onChange={(event) => setValue('device', event.target.value)}
          >
            <option value="auto">Auto</option>
            <option value="1">CPU</option>
            <option value="2">GPU</option>
          </select>
        </label>

        {tab === 'wordlist' ? (
          <>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Wordlist</span>
              <input
                className="tool-input"
                list="hashcat-wordlists"
                value={String(values.wordlist ?? '')}
                placeholder="rockyou.txt or full path"
                disabled={running}
                onChange={(event) => setValue('wordlist', event.target.value)}
              />
              <datalist id="hashcat-wordlists">
                {lists.map((item) => (
                  <option value={item} key={item} />
                ))}
              </datalist>
            </label>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Rules file</span>
              <input
                className="tool-input"
                list="hashcat-rules"
                value={String(values.rules ?? '')}
                placeholder="optional .rule file"
                disabled={running}
                onChange={(event) => setValue('rules', event.target.value)}
              />
              <datalist id="hashcat-rules">
                {lists.filter((item) => item.endsWith('.rule')).map((item) => (
                  <option value={item} key={item} />
                ))}
              </datalist>
            </label>
          </>
        ) : (
          <>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Mask</span>
              <input
                className="tool-input"
                value={mask}
                placeholder="?l?l?l?l?d?d?d?d"
                disabled={running}
                onChange={(event) => setValue('mask', event.target.value)}
              />
              <span className="tool-field__help">?l=a-z · ?u=A-Z · ?d=0-9 · ?s=space · ?a=all</span>
            </label>
            <div className="hashcat-quick">
              {[
                ['?l?l?l?l?l?l', '6 lower'],
                ['?l?l?l?l?d?d?d?d', '4 lower + 4 digits'],
                ['?u?l?l?l?l?l?d?d', 'common password'],
                ['?d?d?d?d?d?d?d?d', '8 digits'],
                ['?a?a?a?a?a?a', '6 printable'],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className="hashcat-mask"
                  disabled={running}
                  onClick={() => setValue('mask', value)}
                >
                  <strong>{label}</strong>
                  <span>{value}</span>
                </button>
              ))}
            </div>
            {['1', '2', '3', '4'].map((key) => (
              <label className="tool-field" key={key}>
                <span className="tool-field__label">Custom charset -{key}</span>
                <input
                  className="tool-input"
                  value={String(values[`cs${key}`] ?? '')}
                  placeholder={key === '1' ? '?l?d' : key === '2' ? '?u?d' : key === '3' ? '?s' : '?l?u?d'}
                  disabled={running}
                  onChange={(event) => setValue(`cs${key}`, event.target.value)}
                />
              </label>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
