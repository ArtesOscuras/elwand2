const lastClicks = new Map<string, number>();
const triggeredAt = new Map<string, number>();
const pending = new Map<
  string,
  { action: () => void; x: number; y: number; time: number }
>();

/**
 * Detect double clicks from ordinary click events.
 *
 * Native dblclick can be lost when a click triggers a React render that
 * replaces the event target. Keeping the timing outside the component makes
 * the gesture survive those re-renders.
 */
export function registerClick(
  key: string,
  action?: () => void,
  x?: number,
  y?: number,
  threshold = 500,
): boolean {
  const now = performance.now();
  const previous = lastClicks.get(key) ?? 0;
  if (now - previous <= threshold) {
    lastClicks.delete(key);
    pending.delete(key);
    triggeredAt.set(key, now);
    return true;
  }
  lastClicks.set(key, now);
  if (action && Number.isFinite(x) && Number.isFinite(y)) {
    pending.set(key, { action, x: Number(x), y: Number(y), time: now });
  } else {
    pending.delete(key);
  }
  return false;
}

/**
 * If the second click falls through to the pane (for example because React
 * re-rendered the node between clicks), recover the pending double click.
 */
export function runOrphanDouble(
  x: number,
  y: number,
  threshold = 500,
  distance = 18,
): boolean {
  const now = performance.now();
  for (const [key, item] of pending) {
    if (now - item.time > threshold) {
      pending.delete(key);
      continue;
    }
    if (Math.hypot(x - item.x, y - item.y) <= distance) {
      pending.delete(key);
      lastClicks.delete(key);
      triggeredAt.set(key, now);
      item.action();
      return true;
    }
  }
  return false;
}

/**
 * Native dblclick is used as a fallback. If the pointer-based detector
 * already handled the gesture, ignore the native event.
 */
export function nativeDoubleAllowed(key: string, windowMs = 750): boolean {
  const now = performance.now();
  const previous = triggeredAt.get(key) ?? 0;
  if (now - previous <= windowMs) {
    triggeredAt.delete(key);
    return false;
  }
  return true;
}
