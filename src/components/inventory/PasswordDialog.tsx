import { useState } from 'react';
import { LockKeyhole, X } from 'lucide-react';
import { Button } from '../ui/primitives';
import type { Entity } from '../../types';
import { propValue } from '../../lib/domainUtils';
import {
  ConnectionsField,
  connectionPayload,
  createConnectionsDraft,
} from './ConnectionsEditor';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

export function PasswordDialog({
  entities,
  entity,
  onClose,
  onCreate,
  onUpdate,
}: {
  entities: Entity[];
  entity?: Entity;
  onClose: () => void;
  onCreate: (data: {
    password: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => Promise<void>;
  onUpdate?: (data: {
    password: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => Promise<void>;
}) {
  const [password, setPassword] = useState(
    entity ? propValue(entity, 'Value') || entity.name : '',
  );
  const [origin, setOrigin] = useState(
    entity ? propValue(entity, 'Origin') || 'manual' : 'manual',
  );
  const [notes, setNotes] = useState(entity ? propValue(entity, 'Notes') : '');
  const [connections, setConnections] = useState(() =>
    createConnectionsDraft(entity),
  );
  const [saving, setSaving] = useState(false);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (saving) return;
    if (!password.trim()) {
      setError('Password is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        password: password.trim(),
        origin: origin.trim() || 'manual',
        notes: notes.trim(),
        entity_id: entity?.id,
        ...connectionPayload(connections),
      };
      if (entity && onUpdate) await onUpdate(payload);
      else await onCreate(payload);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      setSaving(false);
    }
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="social-dialog password-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">{entity ? 'EDIT' : 'NEW'} · PASSWORD</div>
            <div className="social-dialog__title">
              <LockKeyhole size={14} /> Password
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
            disabled={saving}
          >
            <X size={15} />
          </button>
        </div>

        <div className="social-dialog__form">
          <label className="social-dialog__field">
            <span>Password *</span>
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="plaintext password"
              autoFocus
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>
          <label className="social-dialog__field">
            <span>Origin</span>
            <input
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
              placeholder="manual"
              spellCheck={false}
            />
          </label>
          <label className="social-dialog__field">
            <span>Notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Context or source"
              rows={3}
              spellCheck={false}
            />
          </label>

          <ConnectionsField
            entities={entities}
            entityId={entity?.id}
            value={connections}
            onChange={setConnections}
          />
          {error ? <div className="social-dialog__error">{error}</div> : null}
        </div>

        <div className="social-dialog__actions">
          <Button size="sm" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? 'Saving…' : entity ? 'Save' : 'Create'}
          </Button>
        </div>
      </div>
    </div>
  );
}
