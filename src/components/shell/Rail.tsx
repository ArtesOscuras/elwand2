import {
  Bot,
  Boxes,
  Command,
  FileText,
  FolderTree,
  GraduationCap,
  History,
  PanelBottom,
  PanelRight,
  Settings,
  Share2,
  Server,
  Wifi,
  Wrench,
} from 'lucide-react';
import type { WorkspaceId } from '../../types';

const WORKSPACES: {
  id: WorkspaceId;
  label: string;
  icon: typeof Bot;
  hotkey: string;
}[] = [
  { id: 'sessions', label: 'Sessions', icon: History, hotkey: '0' },
  { id: 'agent', label: 'Agent', icon: Bot, hotkey: '1' },
  { id: 'skills', label: 'Skills', icon: GraduationCap, hotkey: '2' },
  { id: 'graph', label: 'Graph', icon: Share2, hotkey: '3' },
  { id: 'inventory', label: 'Inventory', icon: Boxes, hotkey: '4' },
  { id: 'files', label: 'Files', icon: FolderTree, hotkey: '5' },
  { id: 'reports', label: 'Reports', icon: FileText, hotkey: '6' },
  { id: 'tools', label: 'Tools', icon: Wrench, hotkey: '7' },
  { id: 'wifi', label: 'Wifi', icon: Wifi, hotkey: '8' },
  { id: 'services', label: 'Process & Services', icon: Server, hotkey: '9' },
];

export function Rail({
  workspace,
  onChange,
  onPalette,
  onToggleInspector,
  onToggleTerminal,
  onOpenSettings,
}: {
  workspace: WorkspaceId;
  onChange: (workspace: WorkspaceId) => void;
  onPalette: () => void;
  onToggleInspector: () => void;
  onToggleTerminal: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <nav className="rail" aria-label="Workspaces">
      {WORKSPACES.map(({ id, label, icon: Icon, hotkey }) => (
        <button
          key={id}
          type="button"
          className={`rail__btn ${workspace === id ? 'is-active' : ''}`}
          onClick={() => onChange(id)}
          aria-label={label}
          aria-pressed={workspace === id}
        >
          <Icon size={18} strokeWidth={1.6} />
          <span className="rail__tip">
            {label} <span style={{ color: 'var(--text-muted)' }}>· {hotkey}</span>
          </span>
        </button>
      ))}

      <span className="rail__spacer" />
      <span className="rail__divider" />

      <button
        type="button"
        className="rail__btn"
        onClick={onToggleTerminal}
        aria-label="Toggle terminal"
      >
        <PanelBottom size={17} strokeWidth={1.6} />
        <span className="rail__tip">Terminal</span>
      </button>
      <button
        type="button"
        className="rail__btn"
        onClick={onToggleInspector}
        aria-label="Toggle inspector"
      >
        <PanelRight size={17} strokeWidth={1.6} />
        <span className="rail__tip">Inspector</span>
      </button>
      <button type="button" className="rail__btn" onClick={onPalette} aria-label="Command palette">
        <Command size={17} strokeWidth={1.6} />
        <span className="rail__tip">Commands · Ctrl K</span>
      </button>
      <button
        type="button"
        className="rail__btn"
        aria-label="Settings"
        onClick={onOpenSettings}
      >
        <Settings size={17} strokeWidth={1.6} />
        <span className="rail__tip">Settings</span>
      </button>
    </nav>
  );
}
