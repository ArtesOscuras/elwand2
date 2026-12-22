import type { LucideIcon } from 'lucide-react';

export function ModuleWorkspace({
  eyebrow,
  title,
  description,
  note,
  icon: Icon,
  badge,
}: {
  eyebrow: string;
  title: string;
  description: string;
  note: string;
  icon: LucideIcon;
  badge?: string;
}) {
  return (
    <div className="tools-workspace">
      <header className="tools-head">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h1 className="tools-title">{title}</h1>
          <p className="tools-subtitle">{description}</p>
        </div>
        {badge ? <span className="chip chip--ghost">{badge}</span> : null}
      </header>

      <div className="empty">
        <Icon size={26} strokeWidth={1.4} />
        <span>{note}</span>
      </div>
    </div>
  );
}
