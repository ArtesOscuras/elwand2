import type { Entity } from '../../types';
import { entityIcon } from '../../lib/entityMeta';

export function DetailIcon({
  entity,
  size = 30,
}: {
  entity: Entity;
  size?: number;
}) {
  const Icon = entityIcon(entity);
  return (
    <div className="machine-detail__entity-icon" aria-hidden="true">
      <Icon size={size} strokeWidth={1.4} />
    </div>
  );
}
