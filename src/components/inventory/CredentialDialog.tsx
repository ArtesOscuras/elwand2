import { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import type { Entity } from '../../types';
import { Button } from '../ui/primitives';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';
import {
  ConnectionsField,
  connectionPayload,
  createConnectionsDraft,
} from './ConnectionsEditor';

export interface CredentialFormData {
  username: string;
  credential_type: string;
  secret: string;
  domain: string;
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
}

const CREDENTIAL_TYPES = [
  { value: 'password', label: 'Username + password' },
  { value: 'none', label: 'Username without password' },
  { value: 'ntlm', label: 'Username + NT hash' },
  { value: 'certificate', label: 'Certificate' },
  { value: 'ssh-key', label: 'SSH private key' },
];

export function CredentialDialog({
  entities,
  onClose,
  onCreate,
}: {
  entities: Entity[];
  onClose: () => void;
  onCreate: (data: CredentialFormData) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [credentialType, setCredentialType] = useState('password');
  const [secret, setSecret] = useState('');
  const [domain, setDomain] = useState('');
  const [notes, setNotes] = useState('');
  const [connections, setConnections] = useState(() =>
    createConnectionsDraft(),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();

  const needsSecret = credentialType !== 'none';
  const secretLabel =
    credentialType === 'ntlm'
      ? 'NT hash'
      : credentialType === 'certificate'
        ? 'Certificate'
        : credentialType === 'ssh-key'
          ? 'Private key'
          : 'Password';

  const submit = async () => {
    if (saving) return;
    if (!username.trim()) {
      setError('Username is required.');
      return;
    }
    if (needsSecret && !secret.trim()) {
      setError(`${secretLabel} is required.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onCreate({
        username: username.trim(),
        credential_type: credentialType,
        secret: secret.trim(),
        domain: domain.trim(),
        notes: notes.trim(),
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
      <div
        className="social-dialog credential-dialog"
        role="dialog"
        aria-modal="true"
      >
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">NEW · CREDENTIAL</div>
            <div className="social-dialog__title">
              <KeyRound size={14} /> Credential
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
            <span>Type</span>
            <select
              className="social-dialog__select"
              value={credentialType}
              onChange={(event) => {
                setCredentialType(event.target.value);
                setSecret('');
              }}
            >
              {CREDENTIAL_TYPES.map((item) => (
                <option value={item.value} key={item.value}>
                  {item.label}
                </option>
              ))}
              <option value="" disabled>
                Kerberos ticket (not implemented)
              </option>
            </select>
          </label>

          {needsSecret ? (
            <label className="social-dialog__field">
              <span>{secretLabel} *</span>
              {credentialType === 'certificate' ||
              credentialType === 'ssh-key' ? (
                <textarea
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  rows={5}
                  spellCheck={false}
                  style={{ fontFamily: 'var(--font-mono)' }}
                />
              ) : (
                <input
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  spellCheck={false}
                  style={{ fontFamily: 'var(--font-mono)' }}
                />
              )}
            </label>
          ) : (
            <div className="hash-dialog__example">
              This credential stores only the username, with no password or hash.
            </div>
          )}

          <label className="social-dialog__field">
            <span>Domain</span>
            <input
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="domain, if any"
              spellCheck={false}
              style={{ fontFamily: 'var(--font-mono)' }}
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
            {saving ? 'Saving…' : 'Create'}
          </Button>
        </div>
      </div>
    </div>
  );
}
