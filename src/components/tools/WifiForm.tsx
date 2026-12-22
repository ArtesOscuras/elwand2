type Values = Record<string, string | boolean>;

export function WifiForm({
  values,
  setValue,
  wifiInterfaces,
  fallbackInterfaces,
  running,
}: {
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  wifiInterfaces: string[];
  fallbackInterfaces: string[];
  running: boolean;
}) {
  const mode = String(values.mode ?? 'deauth');
  const csa = mode === 'csa';
  const interfaces = wifiInterfaces.length ? wifiInterfaces : fallbackInterfaces;
  const action = mode === 'scan' ? 'scan' : 'deauth';

  return (
    <div className="scanner-form">
      <div className="scanner-tabs" role="tablist" aria-label="WiFi operator mode">
        {(
          [
            ['deauth', 'Deauther'],
            ['csa', 'CSA Spoof'],
          ] as [string, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={(id === 'csa') === csa}
            className={`scanner-tab ${(id === 'csa') === csa ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => setValue('mode', id === 'csa' ? 'csa' : 'deauth')}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="fuzzer-grid">
        <label className="tool-field">
          <span className="tool-field__label">Interface</span>
          <select
            className="tool-input"
            value={String(values.interface ?? '')}
            disabled={running}
            onChange={(event) => setValue('interface', event.target.value)}
          >
            {interfaces.length === 0 ? (
              <option value="">No WiFi interface found</option>
            ) : null}
            {interfaces.map((name) => (
              <option value={name} key={name}>{name}</option>
            ))}
          </select>
          <span className="tool-field__help">Monitor-mode adapter required for TX.</span>
        </label>

        {!csa ? (
          <label className="tool-field">
            <span className="tool-field__label">Action</span>
            <select
              className="tool-input"
              value={action}
              disabled={running}
              onChange={(event) => setValue('mode', event.target.value)}
            >
              <option value="scan">Scan networks</option>
              <option value="deauth">Deauth</option>
            </select>
          </label>
        ) : (
          <label className="tool-field">
            <span className="tool-field__label">SSID</span>
            <input
              className="tool-input"
              value={String(values.ssid ?? '')}
              placeholder="network name"
              disabled={running}
              onChange={(event) => setValue('ssid', event.target.value)}
            />
          </label>
        )}

        {action === 'deauth' || csa ? (
          <>
            <label className="tool-field">
              <span className="tool-field__label">Target BSSID</span>
              <input
                className="tool-input"
                value={String(values.bssid ?? '')}
                placeholder="AA:BB:CC:DD:EE:FF"
                disabled={running}
                onChange={(event) => setValue('bssid', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Client (optional)</span>
              <input
                className="tool-input"
                value={String(values.client ?? '')}
                placeholder="broadcast if empty"
                disabled={running}
                onChange={(event) => setValue('client', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Channel</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.channel ?? '')}
                placeholder="target channel"
                disabled={running}
                onChange={(event) => setValue('channel', event.target.value)}
              />
            </label>
          </>
        ) : null}

        {!csa && action === 'deauth' ? (
          <>
            <label className="tool-field">
              <span className="tool-field__label">Count</span>
              <input
                className="tool-input"
                type="number"
                min={1}
                max={500}
                value={String(values.count ?? '64')}
                disabled={running}
                onChange={(event) => setValue('count', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Reason</span>
              <input
                className="tool-input"
                type="number"
                min={1}
                max={99}
                value={String(values.reason ?? '7')}
                disabled={running}
                onChange={(event) => setValue('reason', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Interval</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.interval ?? '0.005')}
                disabled={running}
                onChange={(event) => setValue('interval', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">TX rate</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.rate ?? '2')}
                disabled={running}
                onChange={(event) => setValue('rate', event.target.value)}
              />
            </label>
          </>
        ) : null}

        {csa ? (
          <>
            <label className="tool-field">
              <span className="tool-field__label">Duration</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.duration ?? '60')}
                disabled={running}
                onChange={(event) => setValue('duration', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Target channel</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.target_chan ?? '0')}
                disabled={running}
                onChange={(event) => setValue('target_chan', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Attack window</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.attack_window ?? '8')}
                disabled={running}
                onChange={(event) => setValue('attack_window', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">Observe window</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.observe_window ?? '4')}
                disabled={running}
                onChange={(event) => setValue('observe_window', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">CSA interval</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.csa_interval ?? '0.02')}
                disabled={running}
                onChange={(event) => setValue('csa_interval', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">CSA TX rate</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.tx_rate ?? '2')}
                disabled={running}
                onChange={(event) => setValue('tx_rate', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">CSA count</span>
              <input
                className="tool-input"
                type="number"
                value={String(values.count ?? '3')}
                disabled={running}
                onChange={(event) => setValue('count', event.target.value)}
              />
            </label>
          </>
        ) : null}
      </div>
    </div>
  );
}
