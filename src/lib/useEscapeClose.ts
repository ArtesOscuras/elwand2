import { useEffect } from 'react';

export function useEscapeClose(
  onClose: () => void,
  enabled = true,
  capture = false,
) {
  useEffect(() => {
    if (!enabled) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (capture) event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', handler, capture);
    return () => window.removeEventListener('keydown', handler, capture);
  }, [capture, enabled, onClose]);
}
