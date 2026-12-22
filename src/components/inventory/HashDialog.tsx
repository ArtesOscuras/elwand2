import { useEffect, useMemo, useState } from 'react';
import { Hash, X } from 'lucide-react';
import type { Entity } from '../../types';
import { propValue } from '../../lib/domainUtils';
import { loadHashcatModes, type HashcatMode } from '../../api/live';
import { Button } from '../ui/primitives';
import {
  ConnectionsField,
  connectionPayload,
  createConnectionsDraft,
} from './ConnectionsEditor';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

export interface HashFormData {
  type: string;
  hash: string;
  salt: string;
  peper: string;
  hascat_mode: string;
  origin: string;
  notes: string;
  connections: { id: string; reason: string }[];
  connection_updates: {
    id: string;
    connectionId?: string;
    old_reason: string;
    reason: string;
  }[];
  connection_removals: {
    id: string;
    connectionId?: string;
    reason: string;
  }[];
  id?: string;
}

export function HashDialog({
  entities,
  entity,
  onClose,
  onCreate,
  onUpdate,
}: {
  entities: Entity[];
  entity?: Entity;
  onClose: () => void;
  onCreate: (data: HashFormData) => Promise<void>;
  onUpdate?: (data: HashFormData) => Promise<void>;
}) {
  const [modes, setModes] = useState<HashcatMode[]>([]);
  const [hashType, setHashType] = useState(
    entity ? propValue(entity, 'Type') : '',
  );
  const [hashValue, setHashValue] = useState(
    entity ? propValue(entity, 'Hash') : '',
  );
  const [salt, setSalt] = useState(entity ? propValue(entity, 'Salt') : '');
  const [peper, setPeper] = useState(entity ? propValue(entity, 'Peper') : '');
  const [mode, setMode] = useState(entity ? propValue(entity, 'Mode') : '');
  const [origin, setOrigin] = useState(
    entity
      ? propValue(entity, 'Origin') || 'Added manually by user'
      : 'Added manually by user',
  );
  const [notes, setNotes] = useState(entity ? propValue(entity, 'Notes') : '');
  const [connections, setConnections] = useState(() =>
    createConnectionsDraft(entity),
  );
  const [saving, setSaving] = useState(false);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadHashcatModes().then((items) => {
      if (!cancelled) setModes(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const modesByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of modes) map.set(item.name, item.mode);
    return map;
  }, [modes]);

  const selectedExample =
    modes.find((item) => item.name === hashType)?.example ?? '';
  const typeMissing =
    Boolean(hashType) && !modes.some((item) => item.name === hashType);

  const submit = async () => {
    if (saving) return;
    if (!hashType.trim()) {
      setError('Select a hash type.');
      return;
    }
    if (!hashValue.trim()) {
      setError('Hash value is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: HashFormData = {
        type: hashType.trim(),
        hash: hashValue.trim(),
        salt: salt.trim(),
        peper: peper.trim(),
        hascat_mode: mode.trim(),
        origin: origin.trim() || 'Added manually by user',
        notes: notes.trim(),
        id: entity ? propValue(entity, 'Hash ID') : undefined,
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
      <div className="social-dialog hash-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">{entity ? 'EDIT' : 'NEW'} · HASH</div>
            <div className="social-dialog__title">
              <Hash size={14} /> {entity ? entity.name : 'Hash'}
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
            <span>Type *</span>
            <select
              className="social-dialog__select"
              value={hashType}
              onChange={(event) => {
                const next = event.target.value;
                setHashType(next);
                setMode(modesByName.get(next) ?? '');
              }}
            >
              <option value="">Select hashcat hash type…</option>
              {typeMissing ? (
                <option value={hashType}>{hashType}</option>
              ) : null}
              {modes.map((item) => (
                <option value={item.name} key={`${item.mode}-${item.name}`}>
                  {item.mode
                    ? `${item.mode.padEnd(6, '\u00A0')}${item.name}`
                    : item.name}
                </option>
              ))}
            </select>
          </label>

          {selectedExample ? (
            <div className="hash-dialog__example">
              Example: <code>{selectedExample}</code>
            </div>
          ) : null}

          <label className="social-dialog__field">
            <span>Hash *</span>
            <textarea
              value={hashValue}
              onChange={(event) => setHashValue(event.target.value)}
              rows={3}
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Salt</span>
            <input
              value={salt}
              onChange={(event) => setSalt(event.target.value)}
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Peper</span>
            <input
              value={peper}
              onChange={(event) => setPeper(event.target.value)}
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Hashcat mode</span>
            <input
              value={mode}
              onChange={(event) => setMode(event.target.value)}
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </label>

          <label className="social-dialog__field">
            <span>Origin</span>
            <input
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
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
