import type { WorkspaceId } from '../../types';
import type { SessionStats } from '../../data/types';

const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

const WORKSPACE_LABEL: Record<WorkspaceId, string> = {
  sessions: 'sessions',
  agent: 'agent',
  inventory: 'inventory',
  graph: 'graph',
  files: 'files',
  tools: 'tools',
  reports: 'reports',
  skills: 'skills',
  wifi: 'wifi',
  services: 'services',
  traffic: 'traffic',
  shells: 'shells',
};

export function StatusBar({
  workspace,
  selectedName,
  agentRunning,
  inspectorOpen,
  terminalOpen,
  stats,
}: {
  workspace: WorkspaceId;
  selectedName?: string;
  agentRunning: boolean;
  inspectorOpen: boolean;
  terminalOpen: boolean;
  stats: SessionStats;
}) {
  return (
    <footer className="statusbar">
      <span className="statusbar__item">
        <span className={`status-dot ${agentRunning ? 'status-dot--online' : 'status-dot--unknown'}`} />
        local
      </span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">http api</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">queue 0</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item accent">{WORKSPACE_LABEL[workspace]}</span>
      {selectedName ? (
        <>
          <span className="statusbar__sep" />
          <span className="statusbar__item">sel · {selectedName}</span>
        </>
      ) : null}

      <span className="statusbar__spacer" />

      <span className="statusbar__item">msgs {stats.messages.toLocaleString()}</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">tools {stats.toolCalls.toLocaleString()}</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">tokens {(stats.apiTokens / 1000).toFixed(1)}k</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">artifacts {stats.files}</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">ctx 41.2k / 128k</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">
        inspector {inspectorOpen ? 'on' : 'off'} · term {terminalOpen ? 'on' : 'off'}
      </span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">v0.1.0</span>
      <span className="statusbar__sep" />
      <span className="statusbar__item">
        <span className="kbd">{MOD} K</span> commands
      </span>
    </footer>
  );
}
