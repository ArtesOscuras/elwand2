import { useEffect, useState } from 'react';
import {
  Activity,
  Globe,
  KeyRound,
  Radar,
  RefreshCw,
  Square,
  Terminal,
  Wifi,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { stopTool } from '../api/tools';
import { stopConsole } from '../api/console';
import {
  loadProcesses,
  loadServices,
  toggleService,
  type BackgroundService,
  type RunningProcess,
} from '../api/services';

const SERVICE_ICONS: Record<string, LucideIcon> = {
  mdns: Radar,
  revershell: Terminal,
  wifi: Wifi,
};

function elapsedLabel(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  if (value < 60) return `${value}s`;
  const minutes = Math.floor(value / 60);
  const rest = value % 60;
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

function processDisplayName(name: string): string {
  const text = name.toLowerCase();
  if (text.includes('active scan') || text.includes('scanner')) return 'Scanner';
  if (text.includes('tcp scan')) return 'TCP scan';
  if (text.includes('udp scan')) return 'UDP scan';
  if (text.includes('host identify')) return 'Host identify';
  if (text.includes('port inspector')) return 'Port inspector';
  if (text.includes('banner grab')) return 'Banner grab';
  if (text.includes('whatweb')) return 'WhatWeb';
  if (text.includes('nslookup')) return 'Nslookup';
  if (text.includes('ping')) return 'Ping';
  if (text.includes('dicma')) return 'DICMA';
  if (text.includes('fuzz')) return 'Fuzzer';
  if (text.includes('hashcat')) return 'Hashcat';
  if (
    text.includes('webrecorder') ||
    text.includes('recorder') ||
    text.includes('browser')
  ) {
    return 'Browser';
  }
  if (text.includes('bruteforce') || text.includes('brute')) return 'Bruteforce';
  return name;
}

function processIcon(process: RunningProcess): LucideIcon {
  const text = `${process.name} ${process.detail}`.toLowerCase();
  if (text.includes('scanner')) return Radar;
  if (
    text.includes('scan') ||
    text.includes('whatweb') ||
    text.includes('ping') ||
    text.includes('nslookup')
  ) {
    return Radar;
  }
  if (text.includes('wifi')) return Wifi;
  if (text.includes('hashcat') || text.includes('bruteforce')) return KeyRound;
  if (text.includes('recorder') || text.includes('browser')) return Globe;
  if (text.includes('fuzz')) return Activity;
  return Wrench;
}

export function ServicesWorkspace({
  view,
  sessionId,
}: {
  view: 'process' | 'services';
  sessionId: string;
}) {
  const [services, setServices] = useState<BackgroundService[]>([]);
  const [processes, setProcesses] = useState<RunningProcess[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [stopping, setStopping] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      if (view === 'process') {
        const next = await loadProcesses();
        setProcesses(next);
      } else {
        const next = await loadServices();
        setServices(next);
      }
      setError(null);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const load = () => {
      const request =
        view === 'process' ? loadProcesses() : loadServices();
      void request
        .then((next) => {
          if (cancelled) return;
          if (view === 'process') {
            setProcesses(next as RunningProcess[]);
          } else {
            setServices(next as BackgroundService[]);
          }
          setError(null);
        })
        .catch((exc: unknown) => {
          if (!cancelled) {
            setError(exc instanceof Error ? exc.message : String(exc));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    load();
    const timer = window.setInterval(load, view === 'process' ? 1000 : 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [view]);

  const toggle = async (service: BackgroundService) => {
    if (busy || !service.available) return;
    setBusy(service.key);
    setError(null);
    try {
      const result = await toggleService(service.key, !service.on);
      if (result.services) setServices(result.services);
      else await refresh();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const stopProcess = async (process: RunningProcess) => {
    if (stopping !== null) return;
    setStopping(process.id);
    setError(null);
    try {
      await Promise.allSettled([stopTool(sessionId), stopConsole(sessionId)]);
      await refresh();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      await refresh();
    } finally {
      setStopping(null);
    }
  };

  return (
    <div className="services-workspace">
      <header className="services-head">
        <div>
          <div className="eyebrow">ELWAND / PROCESS & SERVICES</div>
          <h1 className="services-title">
            {view === 'process' ? 'Running processes' : 'Background services'}
          </h1>
          <p className="services-subtitle">
            {view === 'process'
              ? 'Background tool threads currently registered by the Elwand engine.'
              : 'Listeners and capture services that run in the background while you work with the active session.'}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          title="Refresh"
          aria-label="Refresh"
          onClick={() => void refresh()}
        >
          <RefreshCw size={13} />
        </button>
      </header>

      {error ? <div className="services-error">{error}</div> : null}

      {view === 'process' ? (
        <div className="services-list">
          {processes.map((process) => {
            const Icon = processIcon(process);
            return (
              <div className="service-row is-on" key={process.id}>
                <span className="service-row__icon">
                  <Icon size={20} strokeWidth={1.5} />
                </span>
                <div className="service-row__body">
                  <div className="service-row__name">{processDisplayName(process.name)}</div>
                  <div className="service-row__desc">{process.detail}</div>
                  <div className="service-row__detail">
                    RUNNING · {elapsedLabel(process.elapsed)}
                  </div>
                </div>
                <button
                  type="button"
                  className="service-stop"
                  disabled={stopping !== null}
                  onClick={() => void stopProcess(process)}
                  title="Stop this process"
                >
                  <Square size={10} />{' '}
                  {stopping === process.id ? 'STOPPING' : 'STOP'}
                </button>
              </div>
            );
          })}
          {!processes.length && !loading ? (
            <div className="services-empty">No processes running.</div>
          ) : null}
        </div>
      ) : (
        <div className="services-list">
          {services.map((service) => {
            const Icon = SERVICE_ICONS[service.kind] ?? Radar;
            return (
              <div
                className={`service-row ${service.on ? 'is-on' : ''} ${
                  service.available ? '' : 'is-unavailable'
                }`}
                key={service.key}
              >
                <span className="service-row__icon">
                  <Icon size={20} strokeWidth={1.5} />
                </span>
                <div className="service-row__body">
                  <div className="service-row__name">{service.name}</div>
                  <div className="service-row__desc">
                    {service.description}
                  </div>
                  <div className="service-row__detail">{service.detail}</div>
                </div>
                <button
                  type="button"
                  className={`service-toggle ${service.on ? 'is-on' : ''}`}
                  disabled={
                    busy === service.key || loading || !service.available
                  }
                  onClick={() => void toggle(service)}
                >
                  {busy === service.key ? '…' : service.on ? 'ON' : 'OFF'}
                </button>
              </div>
            );
          })}
          {!services.length && !loading ? (
            <div className="services-empty">No background services found.</div>
          ) : null}
        </div>
      )}
    </div>
  );
}
