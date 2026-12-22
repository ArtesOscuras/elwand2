import { useEffect } from 'react';

export function focusConsole() {
  window.requestAnimationFrame(() => {
    const input = document.getElementById('elwand-console-input');
    if (input instanceof HTMLInputElement) input.focus();
  });
}

export function useReturnFocusToConsole() {
  useEffect(() => () => focusConsole(), []);
}
