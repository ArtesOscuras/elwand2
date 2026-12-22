import { useState } from 'react';
import { Contact, X } from 'lucide-react';
import type { Entity } from '../../types';
import { propValue } from '../../lib/domainUtils';
import { Button } from '../ui/primitives';
import {
  ConnectionsField,
  connectionPayload,
  createConnectionsDraft,
} from './ConnectionsEditor';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

export function PersonDialog({
  entity,
  entities,
  onClose,
  onUpdate,
}: {
  entity: Entity;
  entities: Entity[];
  onClose: () => void;
  onUpdate: (data: Record<string, unknown>) => Promise<void>;
}) {
  const fullName = propValue(entity, 'Name') || entity.name;
  const [first, setFirst] = useState(fullName.split(' ')[0] ?? '');
  const [last, setLast] = useState(fullName.split(' ').slice(1).join(' '));
  const [role, setRole] = useState(propValue(entity, 'Role'));
  const [source, setSource] = useState(propValue(entity, 'Source') || 'manual');
  const [interests, setInterests] = useState(propValue(entity, 'Interests'));
  const [notes, setNotes] = useState(propValue(entity, 'Notes'));
  const [connections, setConnections] = useState(() =>
    createConnectionsDraft(entity),
  );
  const [saving, setSaving] = useState(false);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (saving) return;
    if (!first.trim() && !last.trim()) {
      setError('First or last name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onUpdate({
        id: propValue(entity, 'Person ID'),
        first_name: first.trim(),
        last_name: last.trim(),
        role: role.trim(),
        source: source.trim() || 'manual',
        interests: interests.trim(),
        notes: notes.trim(),
        entity_id: entity.id,
        ...connectionPayload(connections),
      });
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
      <div className="social-dialog person-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">EDIT · PERSON</div>
            <div className="social-dialog__title">
              <Contact size={14} /> {entity.name}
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
            <span>First name *</span>
            <input value={first} onChange={(event) => setFirst(event.target.value)} />
          </label>
          <label className="social-dialog__field">
            <span>Last name</span>
            <input value={last} onChange={(event) => setLast(event.target.value)} />
          </label>
          <label className="social-dialog__field">
            <span>Role</span>
            <input value={role} onChange={(event) => setRole(event.target.value)} />
          </label>
          <label className="social-dialog__field">
            <span>Source</span>
            <input value={source} onChange={(event) => setSource(event.target.value)} />
          </label>
          <label className="social-dialog__field">
            <span>Interests</span>
            <textarea
              value={interests}
              onChange={(event) => setInterests(event.target.value)}
              rows={3}
            />
          </label>
          <label className="social-dialog__field">
            <span>Notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
            />
          </label>

          <ConnectionsField
            entities={entities}
            entityId={entity.id}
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
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
}
