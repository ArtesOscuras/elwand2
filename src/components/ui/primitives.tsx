import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { EntityKind, EntityStatus, Risk } from '../../types';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  block?: boolean;
};

export function Button({
  variant = 'default',
  size = 'md',
  block,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    'btn',
    variant !== 'default' ? `btn--${variant}` : '',
    size === 'sm' ? 'btn--sm' : '',
    block ? 'btn--block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type="button" className={classes} {...rest}>
      {children}
    </button>
  );
}

export function Tag({
  children,
  tone,
  solid,
}: {
  children: ReactNode;
  tone?: 'danger' | 'warn';
  solid?: boolean;
}) {
  const classes = [
    'tag',
    solid ? 'tag--solid' : '',
    tone ? `tag--${tone}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return <span className={classes}>{children}</span>;
}

export function StatusPill({ children }: { children: ReactNode }) {
  return <span className="status-pill">{children}</span>;
}

export function StatusDot({ status }: { status: EntityStatus | 'critical' }) {
  return <span className={`status-dot status-dot--${status}`} />;
}

export function RiskMark({ risk }: { risk: Risk }) {
  return (
    <span className={`risk risk--${risk}`}>
      <span className="status-dot" style={{ background: 'currentColor' }} />
      {risk}
    </span>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="section-label">{children}</div>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function KindGlyph({ kind }: { kind: EntityKind }) {
  const letter =
    kind === 'machine'
      ? 'M'
      : kind === 'domain'
        ? 'D'
        : kind === 'service'
          ? 'S'
          : kind === 'credential'
            ? 'C'
            : kind === 'user'
              ? 'U'
              : kind === 'hash'
                ? 'H'
                : 'R';
  return <span className="kind-glyph">{letter}</span>;
}
