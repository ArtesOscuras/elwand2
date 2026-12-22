import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
} from 'lucide-react';
import type { ToolCall } from '../../types';
import { ToolCard } from './ToolCard';

export function ToolRun({ tools }: { tools: ToolCall[] }) {
  const [open, setOpen] = useState(false);
  const running = tools.some((tool) => tool.status === 'running');
  const errors = tools.filter((tool) => tool.status === 'error').length;
  const names = Array.from(new Set(tools.map((tool) => tool.name)));
  const total = tools.reduce((sum, tool) => sum + (parseFloat(tool.duration) || 0), 0);
  const summary =
    names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');

  return (
    <div className={`tool-run ${open ? '' : 'is-collapsed'}`}>
      <button
        type="button"
        className="tool-run__head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="tool-run__icon">
          <Layers size={12} strokeWidth={1.8} />
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span className="tool-run__title">Tool run</span>
        <span className="tool-run__count">{tools.length} calls</span>
        <span className="tool-run__names">{summary}</span>
        <span
          className={`tool-run__status ${
            running ? 'is-running' : errors ? 'is-error' : 'is-done'
          }`}
        >
          {running ? (
            <span className="spinner" />
          ) : errors ? (
            <AlertTriangle size={10} />
          ) : (
            <Check size={10} />
          )}
          {running
            ? 'running'
            : errors
              ? errors === 1
                ? '1 error'
                : `${errors} errors`
              : 'done'}
          {total > 0 ? <span style={{ opacity: 0.6 }}>· {total.toFixed(1)}s</span> : null}
        </span>
      </button>
      {open ? (
        <div className="tool-run__body">
          {tools.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
