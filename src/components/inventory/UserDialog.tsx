import { useState } from 'react';
import { UserRound, X } from 'lucide-react';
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

export function UserDialog({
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
    username: string;
    machine: string;
    domain: string;
    groups: string;
    origin: string;
    source: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => Promise<void>;
  onUpdate?: (data: {
    username: string;
    machine: string;
    domain: string;
    groups: string;
    origin: string;
    source: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => Promise<void>;
}) {
  const [username, setUsername] = useState(
    entity ? propValue(entity, 'Username') || entity.name : '',
  );
  const [origin, setOrigin] = useState(
    entity ? propValue(entity, 'Origin') || 'manual' : 'manual',
  );
  const [machine, setMachine] = useState(
    entity ? propValue(entity, 'Machine') : '',
  );
  const [domain, setDomain] = useState(
    entity ? propValue(entity, 'Domain') : '',
  );
  const [groups, setGroups] = useState(entity ? propValue(entity, 'Groups') : '');
  const [source, setSource] = useState(
    entity ? propValue(entity, 'Source') || 'credentials.dbs' : 'credentials.dbs',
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
    if (!username.trim()) {
      setError('Username is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        username: username.trim(),
        machine: machine.trim(),
        domain: domain.trim(),
        groups: groups.trim(),
        origin: origin.trim() || 'manual',
        source: source.trim() || 'credentials.dbs',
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
      <div className="social-dialog user-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">{entity ? 'EDIT' : 'NEW'} · USER</div>
            <div className="social-dialog__title">
              <UserRound size={14} /> User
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
            <span>Username *</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="username"
              autoFocus
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Machine</span>
            <input
              value={machine}
              onChange={(event) => setMachine(event.target.value)}
              placeholder="machine IP or hostname"
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Domain</span>
            <input
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="domain name"
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Groups</span>
            <input
              value={groups}
              onChange={(event) => setGroups(event.target.value)}
              placeholder="Domain Admins, Users…"
              spellCheck={false}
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
            <span>Source</span>
            <input
              value={source}
              onChange={(event) => setSource(event.target.value)}
              placeholder="credentials.dbs"
              spellCheck={false}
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
