import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Bot, CircleStop, Sparkles } from 'lucide-react';

// Original Elwand console spinner frames (150 ms per frame).
const SPINNER_FRAMES = [
  '\u280b',
  '\u2819',
  '\u2839',
  '\u2838',
  '\u283c',
  '\u2834',
  '\u2826',
  '\u2827',
  '\u2807',
  '\u280f',
];

function draftStorageId(draftKey: string) {
  return `nice-elwand-prompt-draft:${draftKey}`;
}

function loadDraft(draftKey: string) {
  try {
    return window.localStorage.getItem(draftStorageId(draftKey)) ?? '';
  } catch {
    return '';
  }
}

export function PromptBar({
  mode,
  busy,
  contextPct,
  draftKey = 'default',
  onSubmit,
  onStop,
}: {
  mode: 'agent' | 'consultor';
  busy: boolean;
  contextPct?: number | null;
  draftKey?: string;
  onSubmit: (text: string) => void;
  onStop: () => void;
}) {
  const [value, setValue] = useState(() => loadDraft(draftKey));
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const contextLabel =
    typeof contextPct === 'number' ? ` (${contextPct}%)` : '';

  useEffect(() => {
    if (!busy) {
      setSpinnerFrame(0);
      return;
    }
    setSpinnerFrame(0);
    try {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        return;
      }
    } catch {
      // matchMedia unavailable: keep the animation.
    }
    const timer = window.setInterval(() => {
      setSpinnerFrame((frame) => (frame + 1) % SPINNER_FRAMES.length);
    }, 150);
    return () => window.clearInterval(timer);
  }, [busy]);

  useLayoutEffect(() => {
    try {
      if (value) {
        window.localStorage.setItem(draftStorageId(draftKey), value);
      } else {
        window.localStorage.removeItem(draftStorageId(draftKey));
      }
    } catch {
      // localStorage may be unavailable (private mode/quota); typing still works.
    }
  }, [draftKey, value]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 160);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  }, [value]);

  const send = () => {
    const text = value.trim();
    if (!text || busy) return;
    setValue('');
    onSubmit(text);
  };

  return (
    <div className="prompt-bar">
      <span
        className="prompt-bar__mode"
        title={
          typeof contextPct === 'number'
            ? `Context used: ${contextPct}%`
            : undefined
        }
      >
        {mode === 'consultor' ? (
          <Sparkles size={11} strokeWidth={1.8} />
        ) : (
          <Bot size={11} strokeWidth={1.8} />
        )}
        {mode}
        {contextLabel}
        <span
          className={`prompt-bar__spinner ${
            busy ? 'is-active' : ''
          } ${mode === 'consultor' ? 'is-consultor' : ''}`}
          aria-hidden="true"
        >
          {SPINNER_FRAMES[spinnerFrame]}
        </span>
      </span>
      <textarea
        ref={inputRef}
        className="prompt-bar__input"
        value={value}
        rows={1}
        wrap="soft"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            send();
          }
        }}
        spellCheck={false}
        aria-label="Agent prompt"
      />
      <span className="prompt-bar__hint">
        <span className="kbd">⏎</span>
      </span>
      {busy ? (
        <button
          type="button"
          className="prompt-bar__send prompt-bar__send--stop"
          onClick={onStop}
          title="Stop current turn"
          aria-label="Stop current turn"
        >
          <CircleStop size={15} />
        </button>
      ) : (
        <button
          type="button"
          className="prompt-bar__send"
          onClick={send}
          title="Send"
          aria-label="Send prompt"
        >
          <ArrowUp size={15} />
        </button>
      )}
    </div>
  );
}
