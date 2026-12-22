import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  CircleStop,
  Minimize2,
  Sparkles,
} from 'lucide-react';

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

export interface PromptProfile {
  id: string;
  name: string;
  builtin: boolean;
}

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
  compacting = false,
  contextPct,
  draftKey = 'default',
  profiles,
  activeProfile,
  profileError,
  queueCount = 0,
  onModeChange,
  onProfileChange,
  onCompact,
  onSubmit,
  onStop,
}: {
  mode: 'agent' | 'consultor';
  busy: boolean;
  compacting?: boolean;
  contextPct?: number | null;
  draftKey?: string;
  profiles: PromptProfile[];
  activeProfile: string;
  profileError?: string;
  queueCount?: number;
  onModeChange: (mode: 'agent' | 'consultor') => void;
  onProfileChange: (profile: string) => void;
  onCompact?: () => void;
  onSubmit: (text: string) => void;
  onStop: () => void;
}) {
  const [value, setValue] = useState(() => loadDraft(draftKey));
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const working = busy || compacting;
  const activeProfileName =
    profiles.find((profile) => profile.id === activeProfile)?.name ??
    activeProfile;

  useEffect(() => {
    if (!working) {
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
  }, [working]);

  useEffect(() => {
    if (!profileOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileOpen]);

  useEffect(() => {
    if (busy || compacting) setProfileOpen(false);
  }, [busy, compacting]);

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
    if (!text || busy || compacting) return;
    setValue('');
    onSubmit(text);
  };

  return (
    <div className="prompt-bar">
      <div className="prompt-bar__controls">
        <div className="prompt-bar__modes" role="group" aria-label="Agent mode">
          {(
            [
              ['agent', 'Agent', Bot],
              ['consultor', 'Consultor', Sparkles],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={`prompt-bar__mode-btn ${mode === id ? 'is-active' : ''}`}
              aria-pressed={mode === id}
              disabled={busy || compacting}
              onClick={() => onModeChange(id)}
            >
              <Icon size={11} strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>

        <div className="prompt-bar__profile" ref={profileMenuRef}>
          <button
            type="button"
            className="prompt-bar__profile-btn"
            disabled={busy || compacting}
            aria-haspopup="listbox"
            aria-expanded={profileOpen}
            title="Change profile"
            onClick={() => setProfileOpen((open) => !open)}
          >
            <span className="prompt-bar__label">profile</span>
            <span className="prompt-bar__profile-name">{activeProfileName}</span>
            <ChevronDown size={10} className="prompt-bar__chevron" />
          </button>
          {profileOpen ? (
            <div
              className="prompt-bar__profile-menu"
              role="listbox"
              aria-label="Profile"
            >
              {profiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  role="option"
                  aria-selected={profile.id === activeProfile}
                  className={`prompt-bar__profile-option ${
                    profile.id === activeProfile ? 'is-active' : ''
                  }`}
                  onClick={() => {
                    setProfileOpen(false);
                    onProfileChange(profile.id);
                  }}
                >
                  <span>{profile.name}</span>
                  {profile.id === activeProfile ? (
                    <Check size={11} strokeWidth={2} />
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="prompt-bar__action"
          disabled={!onCompact || busy || compacting}
          title="Compact conversation context"
          onClick={onCompact}
        >
          <Minimize2 size={11} strokeWidth={1.8} />
          {compacting ? 'compacting…' : 'compact'}
        </button>

        <span
          className={`prompt-bar__queue${queueCount > 0 ? ' is-active' : ''}`}
          title={`${queueCount} queued message${queueCount === 1 ? '' : 's'}`}
        >
          queue {queueCount}
        </span>

        {profileError ? (
          <span className="prompt-bar__error" title={profileError}>
            {profileError}
          </span>
        ) : null}

        <span className="prompt-bar__meta">
          {typeof contextPct === 'number' ? (
            <span
              className="prompt-bar__context"
              title={`Context used: ${contextPct}%`}
            >
              {contextPct}%
            </span>
          ) : null}
          <span
            className={`prompt-bar__spinner ${
              working ? 'is-active' : ''
            } ${mode === 'consultor' ? 'is-consultor' : ''}`}
            aria-hidden="true"
          >
            {SPINNER_FRAMES[spinnerFrame]}
          </span>
        </span>
      </div>

      <div className="prompt-bar__composer">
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
            disabled={!value.trim() || compacting}
            title="Send"
            aria-label="Send prompt"
          >
            <ArrowUp size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
