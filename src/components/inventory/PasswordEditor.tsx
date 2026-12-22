import { useEffect, useMemo, useRef, useState } from 'react';
import type { InventoryMutation } from '../../data/types';
import { Button } from '../ui/primitives';

type MutationReply = { text: string; tone: 'muted' | 'cmd' | 'ok' | 'warn' | 'err' }[];

function linesFrom(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0);
}

export function PasswordEditor({
  passwords,
  onMutate,
}: {
  passwords: string[];
  onMutate: (mutation: InventoryMutation) => Promise<MutationReply>;
}) {
  const [draft, setDraft] = useState(() => passwords.join('\n'));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('Ready');
  const baseRef = useRef<string[]>(passwords);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    setDraft(passwords.join('\n'));
    baseRef.current = passwords;
  }, [passwords]);

  const lines = useMemo(() => linesFrom(draft), [draft]);

  const setDirtyState = (value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  };

  const save = async () => {
    if (savingRef.current) return;
    const base = baseRef.current;
    const current = linesFrom(draft);
    const currentSet = new Set(current);
    const baseSet = new Set(base);
    const added = Array.from(new Set(current.filter((line) => !baseSet.has(line))));
    const removed = Array.from(new Set(base.filter((line) => !currentSet.has(line))));
    if (!added.length && !removed.length) {
      setDirtyState(false);
      setStatus('Saved');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setStatus('Saving…');
    try {
      for (const password of removed) {
        const reply = await onMutate({
          action: 'delete',
          kind: 'password',
          data: { password },
        });
        const error = reply.find((line) => line.tone === 'err');
        if (error) throw new Error(error.text);
      }
      for (const password of added) {
        const reply = await onMutate({
          action: 'add',
          kind: 'password',
          data: { password },
        });
        const error = reply.find((line) => line.tone === 'err');
        if (error) throw new Error(error.text);
      }
      baseRef.current = current;
      setDirtyState(false);
      setDraft(current.join('\n'));
      setStatus(
        `${current.length} password${current.length === 1 ? '' : 's'} saved`,
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="password-editor">
      <div className="password-editor__head">
        <div>
          <div className="eyebrow">PASSWORDS</div>
          <h2 className="password-editor__title">Password list</h2>
          <p className="password-editor__hint">
            One password per line. Edit, add or remove lines and save.
          </p>
        </div>
        <div className="password-editor__actions">
          <span className="password-editor__count">
            {lines.length} {lines.length === 1 ? 'entry' : 'entries'}
          </span>
          <Button
            size="sm"
            variant="primary"
            disabled={saving || !dirty}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>

      <textarea
        className="password-editor__input"
        value={draft}
        spellCheck={false}
        disabled={saving}
        placeholder="One password per line"
        onChange={(event) => {
          if (!dirtyRef.current) {
            dirtyRef.current = true;
            setDirty(true);
          }
          setDraft(event.target.value);
          setStatus('Unsaved changes');
        }}
        onBlur={() => {
          if (dirtyRef.current) void save();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void save();
          }
        }}
      />

      <div className="password-editor__footer">
        <span className={dirty ? 'is-dirty' : ''}>{status}</span>
        <span>Ctrl/⌘ + Enter to save · blur saves automatically</span>
      </div>
    </div>
  );
}
