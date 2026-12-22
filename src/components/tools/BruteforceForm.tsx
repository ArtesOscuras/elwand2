import type { Entity, WorkspaceFile } from '../../types';

type Values = Record<string, string | boolean>;
type Protocol = 'ftp' | 'ssh' | 'smb' | 'kerberos' | 'rdp' | 'ldap' | 'mssql' | 'mysql' | 'pgsql';

const PROTOCOLS: [Protocol, string][] = [
  ['ftp', 'FTP'],
  ['ssh', 'SSH'],
  ['smb', 'SMB'],
  ['kerberos', 'Kerberos'],
  ['rdp', 'RDP'],
  ['ldap', 'LDAP'],
  ['mssql', 'MSSQL'],
  ['mysql', 'MySQL'],
  ['pgsql', 'PGSQL'],
];

const PORTS: Record<Protocol, number> = {
  ftp: 21,
  ssh: 22,
  smb: 445,
  kerberos: 88,
  rdp: 3389,
  ldap: 389,
  mssql: 1433,
  mysql: 3306,
  pgsql: 5432,
};

function machineId(entity: Entity): string {
  return entity.props.find((prop) => prop.label === 'Machine ID')?.value ?? '';
}

function machineIp(entity: Entity): string {
  return entity.props.find((prop) => prop.label === 'IP')?.value ?? entity.name;
}

function fileOptions(files: WorkspaceFile[]): string[] {
  return files
    .filter((file) => file.path.endsWith('.txt') || file.kind === 'text')
    .map((file) => file.path)
    .sort();
}

function Datalist({ id, items }: { id: string; items: string[] }) {
  return (
    <datalist id={id}>
      {items.map((item) => (
        <option value={item} key={item} />
      ))}
    </datalist>
  );
}

export function BruteforceForm({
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
  const protocol = (String(values.protocol ?? 'ssh') || 'ssh') as Protocol;
  const kerberos = protocol === 'kerberos';
  const target = String(values.target ?? '');
  const port = String(values.port ?? (kerberos ? '88' : String(PORTS[protocol])));
  const userSrc = String(values.user_src ?? 'inventory');
  const passSrc = String(values.pass_src ?? 'inventory');
  const kerbMode = String(values.kerb_mode ?? 'userenum');
  const kerbUserSrc = String(values.kerb_user_src ?? 'inventory');
  const kerbPassSrc = String(values.kerb_pass_src ?? 'inventory');
  const lists = fileOptions(files);
  const machines = entities
    .filter((entity) => entity.kind === 'machine')
    .filter((entity) => {
      const ip = machineIp(entity);
      return !(ip.startsWith('127.') || ip === '::1');
    })
    .sort((left, right) => Number(machineId(left)) - Number(machineId(right)));
  const kdcTargets = entities.filter(
    (entity) =>
      entity.kind === 'machine' || entity.kind === 'domain' || entity.kind === 'subdomain',
  );

  const selectProtocol = (next: Protocol) => {
    setValue('protocol', next);
    setValue('port', String(PORTS[next]));
  };

  return (
    <div className="scanner-form">
      <div className="scanner-tabs" role="tablist" aria-label="Bruteforce protocol">
        {PROTOCOLS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={protocol === id}
            className={`scanner-tab ${protocol === id ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => selectProtocol(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {!kerberos ? (
        <>
          <div className="scanner-panel">
            <div className="scanner-section-label">Target</div>
            <div className="scanner-list">
              {machines.length === 0 ? (
                <div className="scanner-empty">No inventoried machines yet.</div>
              ) : null}
              {machines.map((entity) => {
                const ip = machineIp(entity);
                return (
                  <button
                    key={entity.id}
                    type="button"
                    className={`scanner-row ${target === ip ? 'is-active' : ''}`}
                    disabled={running}
                    onClick={() => setValue('target', ip)}
                  >
                    <span className="scanner-row__id">#{machineId(entity) || '—'}</span>
                    <span className="scanner-row__ip">{ip}</span>
                    <span className="scanner-row__meta">{entity.subtitle}</span>
                  </button>
                );
              })}
            </div>
            <div className="fuzzer-grid">
              <label className="tool-field">
                <span className="tool-field__label">Or type a target</span>
                <input
                  className="tool-input"
                  value={target}
                  placeholder="IP, machine ID or domain"
                  disabled={running}
                  onChange={(event) => setValue('target', event.target.value)}
                />
              </label>
              <label className="tool-field" style={{ maxWidth: 140 }}>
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
          </div>

          <div className="fuzzer-grid">
            <label className="tool-field">
              <span className="tool-field__label">Users</span>
              <select
                className="tool-input"
                value={userSrc}
                disabled={running}
                onChange={(event) => setValue('user_src', event.target.value)}
              >
                <option value="inventory">From inventory</option>
                <option value="people">From people with DICMA</option>
                <option value="file">From file</option>
              </select>
            </label>
            {userSrc === 'file' ? (
              <label className="tool-field">
                <span className="tool-field__label">Users file</span>
                <input
                  className="tool-input"
                  list="bruteforce-users"
                  value={String(values.user_file ?? '')}
                  placeholder="name or path"
                  disabled={running}
                  onChange={(event) => setValue('user_file', event.target.value)}
                />
                <Datalist id="bruteforce-users" items={lists} />
              </label>
            ) : (
              <div />
            )}

            <label className="tool-field">
              <span className="tool-field__label">Passwords</span>
              <select
                className="tool-input"
                value={passSrc}
                disabled={running}
                onChange={(event) => setValue('pass_src', event.target.value)}
              >
                <option value="inventory">From inventory</option>
                <option value="file">From file</option>
              </select>
            </label>
            {passSrc === 'file' ? (
              <label className="tool-field">
                <span className="tool-field__label">Passwords file</span>
                <input
                  className="tool-input"
                  list="bruteforce-passwords"
                  value={String(values.pass_file ?? '')}
                  placeholder="name or path"
                  disabled={running}
                  onChange={(event) => setValue('pass_file', event.target.value)}
                />
                <Datalist id="bruteforce-passwords" items={lists} />
              </label>
            ) : (
              <div />
            )}

            <label className="tool-field">
              <span className="tool-field__label">Threads</span>
              <input
                className="tool-input"
                type="number"
                min={1}
                max={50}
                value={String(values.threads ?? '10')}
                disabled={running}
                onChange={(event) => setValue('threads', event.target.value)}
              />
            </label>
          </div>
        </>
      ) : (
        <>
          <div className="scanner-panel">
            <div className="scanner-section-label">DC / KDC</div>
            <div className="scanner-list">
              {kdcTargets.length === 0 ? (
                <div className="scanner-empty">No machines or domains available.</div>
              ) : null}
              {kdcTargets.map((entity) => {
                const value = entity.kind === 'machine' ? machineIp(entity) : entity.name;
                return (
                  <button
                    key={entity.id}
                    type="button"
                    className={`scanner-row ${target === value ? 'is-active' : ''}`}
                    disabled={running}
                    onClick={() => setValue('target', value)}
                  >
                    <span className="scanner-row__id">
                      {entity.kind === 'machine' ? `#${machineId(entity) || '—'}` : entity.kind}
                    </span>
                    <span className="scanner-row__ip">{value}</span>
                    <span className="scanner-row__meta">{entity.subtitle}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="fuzzer-grid">
            <label className="tool-field">
              <span className="tool-field__label">DC / KDC</span>
              <input
                className="tool-input"
                value={target}
                placeholder="IP, machine ID or domain"
                disabled={running}
                onChange={(event) => setValue('target', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Domain (realm)</span>
              <input
                className="tool-input"
                value={String(values.kerb_domain ?? '')}
                placeholder="ACME.INTERNAL"
                disabled={running}
                onChange={(event) => setValue('kerb_domain', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Mode</span>
              <select
                className="tool-input"
                value={kerbMode}
                disabled={running}
                onChange={(event) => setValue('kerb_mode', event.target.value)}
              >
                <option value="userenum">User enumeration</option>
                <option value="bruteuser">Bruteforce password</option>
              </select>
            </label>
            <label className="tool-field" style={{ maxWidth: 140 }}>
              <span className="tool-field__label">Port</span>
              <input
                className="tool-input"
                type="number"
                value={port}
                disabled
              />
            </label>

            {kerbMode === 'userenum' ? (
              <>
                <label className="tool-field">
                  <span className="tool-field__label">Users</span>
                  <select
                    className="tool-input"
                    value={kerbUserSrc}
                    disabled={running}
                    onChange={(event) => setValue('kerb_user_src', event.target.value)}
                  >
                    <option value="inventory">From inventory</option>
                    <option value="people">From people with DICMA</option>
                    <option value="file">From file</option>
                  </select>
                </label>
                {kerbUserSrc === 'file' ? (
                  <label className="tool-field">
                    <span className="tool-field__label">Users file</span>
                    <input
                      className="tool-input"
                      list="kerberos-users"
                      value={String(values.kerb_user_file ?? '')}
                      placeholder="name or path"
                      disabled={running}
                      onChange={(event) => setValue('kerb_user_file', event.target.value)}
                    />
                    <Datalist id="kerberos-users" items={lists} />
                  </label>
                ) : (
                  <div />
                )}
              </>
            ) : (
              <>
                <label className="tool-field">
                  <span className="tool-field__label">Username</span>
                  <input
                    className="tool-input"
                    value={String(values.kerb_user ?? '')}
                    placeholder="single user"
                    disabled={running}
                    onChange={(event) => setValue('kerb_user', event.target.value)}
                  />
                </label>
                <label className="tool-field">
                  <span className="tool-field__label">Passwords</span>
                  <select
                    className="tool-input"
                    value={kerbPassSrc}
                    disabled={running}
                    onChange={(event) => setValue('kerb_pass_src', event.target.value)}
                  >
                    <option value="inventory">From inventory</option>
                    <option value="file">From file</option>
                  </select>
                </label>
                {kerbPassSrc === 'file' ? (
                  <label className="tool-field">
                    <span className="tool-field__label">Passwords file</span>
                    <input
                      className="tool-input"
                      list="kerberos-passwords"
                      value={String(values.kerb_pass_file ?? '')}
                      placeholder="name or path"
                      disabled={running}
                      onChange={(event) => setValue('kerb_pass_file', event.target.value)}
                    />
                    <Datalist id="kerberos-passwords" items={lists} />
                  </label>
                ) : (
                  <div />
                )}
              </>
            )}

            <label className="tool-field">
              <span className="tool-field__label">Threads</span>
              <input
                className="tool-input"
                type="number"
                min={1}
                max={500}
                value={String(values.kerb_threads ?? '200')}
                disabled={running}
                onChange={(event) => setValue('kerb_threads', event.target.value)}
              />
            </label>
            <label className="tool-check">
              <input
                type="checkbox"
                checked={Boolean(values.kerb_safe)}
                disabled={running}
                onChange={(event) => setValue('kerb_safe', event.target.checked)}
              />
              Safe mode
            </label>
          </div>
        </>
      )}
    </div>
  );
}
