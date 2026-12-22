import { useEffect, useMemo, useState } from 'react';
import type { Entity, WorkspaceFile } from '../types';
import { RadioTower, Search, Wrench } from 'lucide-react';
import { USER_TOOLS, type UserTool } from '../console/tools';
import { ToolModal } from '../components/tools/ToolModal';
import { RequestsTool } from '../components/tools/RequestsTool';
import { Button } from '../components/ui/primitives';

function ToolCard({ tool, onOpen }: { tool: UserTool; onOpen: (tool: UserTool) => void }) {
  const Icon = tool.icon;
  const disabled = Boolean(tool.disabled);
  return (
    <article
      className={`tool-card ${disabled ? 'is-disabled' : 'is-clickable'}`}
      role={disabled ? undefined : 'button'}
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : () => onOpen(tool)}
      onKeyDown={
        disabled
          ? undefined
          : (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpen(tool);
              }
            }
      }
    >
      <div className="tool-card__top">
        <span className="tool-card__icon">
          <Icon size={16} strokeWidth={1.7} />
        </span>
        <div className="tool-card__heading">
          <span className="tool-card__name">{tool.name}</span>
          <span className="tool-card__category">
            {disabled ? 'disabled' : 'workflow'}
          </span>
        </div>
      </div>
      <p className="tool-card__description">{tool.description}</p>
      <div className="tool-card__footer">
        <span className="tool-card__hint">
          {disabled
            ? 'temporarily disabled'
            : tool.id === 'requests'
              ? 'history + repeater · click to open'
              : `${tool.fields.length} options · click to open`}
        </span>
      </div>
    </article>
  );
}

export function ToolsWorkspace({
  sessionId,
  live,
  entities,
  files,
  onRefresh,
  onOpenTraffic,
  openToolId,
  openToolTab,
  onOpenToolConsumed,
}: {
  sessionId: string;
  live: boolean;
  entities: Entity[];
  files: WorkspaceFile[];
  onRefresh: () => void;
  onOpenTraffic: () => void;
  openToolId?: string | null;
  openToolTab?: string | null;
  onOpenToolConsumed?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedTool, setSelectedTool] = useState<UserTool | null>(null);
  const [toolTab, setToolTab] = useState<string | null>(null);

  useEffect(() => {
    if (!openToolId) return;
    const tool = USER_TOOLS.find((item) => item.id === openToolId);
    if (tool && !tool.disabled) {
      setToolTab(openToolTab ?? null);
      setSelectedTool(tool);
    }
    onOpenToolConsumed?.();
  }, [openToolId, openToolTab]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return USER_TOOLS;
    return USER_TOOLS.filter((tool) =>
      `${tool.name} ${tool.description}`.toLowerCase().includes(needle),
    );
  }, [query]);

  return (
    <div className="tools-workspace">
      <header className="tools-head">
        <div>
          <div className="eyebrow">ELWAND / MAIN TOOLS</div>
          <h1 className="tools-title">Tools</h1>
          <p className="tools-subtitle">
            The seven Elwand tool workflows. Configure one and run it against the
            active session; output streams below and inventory changes refresh
            automatically.
          </p>
        </div>
        <div className="tools-head__actions">
          <Button size="sm" variant="ghost" onClick={onOpenTraffic}>
            <RadioTower size={12} /> Traffic
          </Button>
          <label className="tools-search">
            <Search size={14} strokeWidth={1.7} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter tools…"
              spellCheck={false}
              aria-label="Filter tools"
            />
          </label>
        </div>
      </header>

      <section className="tools-section">
        <div className="tools-section__head">
          <span><Wrench size={12} /> Workflows</span>
          <span>{filtered.length}</span>
        </div>
        <div className="tools-grid">
          {filtered.map((tool) => (
            <ToolCard
              key={tool.id}
              tool={tool}
              onOpen={(next) => {
                if (next.disabled) return;
                setToolTab(null);
                setSelectedTool(next);
              }}
            />
          ))}
        </div>
      </section>

      {!filtered.length ? (
        <div className="empty">No tools match “{query.trim()}”</div>
      ) : null}

      {selectedTool ? (
        selectedTool.id === 'requests' ? (
          <RequestsTool
            sessionId={sessionId}
            live={live}
            onClose={() => setSelectedTool(null)}
            onRefresh={onRefresh}
          />
        ) : (
          <ToolModal
            tool={selectedTool}
            sessionId={sessionId}
            live={live}
            entities={entities}
            files={files}
            initialTab={toolTab}
            onClose={() => {
              setSelectedTool(null);
              setToolTab(null);
            }}
            onRefresh={onRefresh}
          />
        )
      ) : null}
    </div>
  );
}
