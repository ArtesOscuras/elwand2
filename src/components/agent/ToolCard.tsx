import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, TerminalSquare } from 'lucide-react';
import type { ToolCall } from '../../types';

export function ToolCard({ tool }: { tool: ToolCall }) {
  // New tool cards always start collapsed; expansion is only user-driven.
  const [open, setOpen] = useState(false);

  const statusLabel =
    tool.status === 'running' ? 'running' : tool.status === 'done' ? 'done' : 'error';

  return (
    <div className={`tool-card ${open ? '' : 'is-collapsed'}`}>
      <button
        type="button"
        className="tool-card__head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="tool-card__icon">
          <TerminalSquare size={11} strokeWidth={1.8} />
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span className="tool-card__name">{tool.name}</span>
        <span className="tool-card__args">{tool.args}</span>
        <span className={`tool-card__status is-${tool.status}`}>
          {tool.status === 'running' ? (
            <span className="spinner" />
          ) : tool.status === 'done' ? (
            <Check size={10} />
          ) : (
            <AlertTriangle size={10} />
          )}
          {statusLabel}
          <span style={{ opacity: 0.6 }}>· {tool.duration}</span>
        </span>
      </button>
      {open ? <div className="tool-card__body">{tool.output || '…'}</div> : null}
    </div>
  );
}
