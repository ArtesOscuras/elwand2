import { useState } from 'react';
import { Cookie, X } from 'lucide-react';
import type { Entity } from '../../types';
import { Button } from '../ui/primitives';
import { propValue } from '../../lib/domainUtils';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';
import {
  ConnectionsField,
  connectionPayload,
  createConnectionsDraft,
  type ConnectionsDraft,
} from './ConnectionsEditor';

export interface CookieFormData {
  name: string;
  value: string;
  domain: string;
  subdomain: string;
  user: string;
  type: string;
  notes: string;
  path: string;
  secure: boolean;
  http_only: boolean;
  same_site: string;
  expires: string;
  active_webfetch: boolean;
  active_browser: boolean;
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

const COOKIE_TYPES = [
  'session',
  'auth',
  'csrf',
  'preference',
  'tracking',
  'analytics',
  'custom',
];

function cookieField(entity: Entity | undefined, label: string): string {
  if (!entity) return '';
  return propValue(entity, label);
}

export function CookieDialog({
  entities,
  entity,
  onClose,
  onCreate,
  onUpdate,
}: {
  entities: Entity[];
  entity?: Entity;
  onClose: () => void;
  onCreate: (data: CookieFormData) => Promise<void>;
  onUpdate?: (data: CookieFormData) => Promise<void>;
}) {
  const [name, setName] = useState(entity ? cookieField(entity, 'Name') : '');
  const [value, setValue] = useState(
    entity ? cookieField(entity, 'Value') : '',
  );
  const [domain, setDomain] = useState(
    entity ? cookieField(entity, 'Domain') : '',
  );
  const [subdomain, setSubdomain] = useState(
    entity ? cookieField(entity, 'Subdomain') : '',
  );
  const [user, setUser] = useState(entity ? cookieField(entity, 'User') : '');
  const [cookieType, setCookieType] = useState(
    entity ? cookieField(entity, 'Type') : '',
  );
  const [notes, setNotes] = useState(
    entity ? cookieField(entity, 'Notes') : '',
  );
  const [path, setPath] = useState(
    entity ? cookieField(entity, 'Path') || '/' : '/',
  );
  const [secure, setSecure] = useState(
    entity ? cookieField(entity, 'Secure') === 'yes' : false,
  );
  const [httpOnly, setHttpOnly] = useState(
    entity ? cookieField(entity, 'HttpOnly') === 'yes' : false,
  );
  const [sameSite, setSameSite] = useState(
    entity ? cookieField(entity, 'SameSite') : '',
  );
  const [expires, setExpires] = useState(() => {
    if (!entity) return '';
    const raw = cookieField(entity, 'Expires');
    return !raw || raw === 'session' ? '' : raw;
  });
  const [activeWebfetch, setActiveWebfetch] = useState(
    entity ? cookieField(entity, 'Active webfetch') === 'yes' : false,
  );
  const [activeBrowser, setActiveBrowser] = useState(
    entity ? cookieField(entity, 'Active browser') === 'yes' : false,
  );
  const [connections, setConnections] = useState<ConnectionsDraft>(() =>
    createConnectionsDraft(entity),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();

  const submit = async () => {
    if (saving) return;
    if (!name.trim()) {
      setError('Cookie name is required.');
      return;
    }
    if (!domain.trim() && !subdomain.trim()) {
      setError('Domain or subdomain is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: CookieFormData = {
        name: name.trim(),
        value: value.trim(),
        domain: domain.trim(),
        subdomain: subdomain.trim(),
        user: user.trim(),
        type: cookieType.trim(),
        notes: notes.trim(),
        path: path.trim() || '/',
        secure,
        http_only: httpOnly,
        same_site: sameSite,
        expires: expires.trim(),
        active_webfetch: activeWebfetch,
        active_browser: activeBrowser,
        ...connectionPayload(connections),
      };
      if (entity && onUpdate) await onUpdate(payload);
      else await onCreate(payload);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      setSaving(false);
    }
  };

  const field = (
    label: string,
    value: string,
    onChange: (next: string) => void,
    options: {
      placeholder?: string;
      required?: boolean;
      mono?: boolean;
      list?: string;
      type?: string;
    } = {},
  ) => (
    <label className="social-dialog__field">
      <span>
        {label}
        {options.required ? ' *' : ''}
      </span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={options.placeholder}
        list={options.list}
        type={options.type || 'text'}
        spellCheck={false}
        style={
          options.mono || options.type === 'password'
            ? { fontFamily: 'var(--font-mono)' }
            : undefined
        }
      />
    </label>
  );

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="social-dialog cookie-dialog"
        role="dialog"
        aria-modal="true"
      >
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">{entity ? 'EDIT' : 'NEW'} · COOKIE</div>
            <div className="social-dialog__title">
              <Cookie size={14} /> Cookie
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
          {field('Name', name, setName, {
            placeholder: 'sessionid, csrf_token…',
            required: true,
            mono: true,
          })}
          {field('Value', value, setValue, {
            placeholder: 'Cookie value',
            mono: true,
          })}
          <div className="cookie-dialog__row">
            {field('Domain', domain, setDomain, {
              placeholder: 'example.com',
              mono: true,
            })}
            {field('Subdomain / host', subdomain, setSubdomain, {
              placeholder: 'app.example.com (optional)',
              mono: true,
            })}
          </div>
          <div className="cookie-dialog__row">
            {field('User', user, setUser, {
              placeholder: 'Associated user (optional)',
            })}
            {field('Type', cookieType, setCookieType, {
              placeholder: 'session, auth, csrf…',
              list: 'cookie-types',
            })}
            <datalist id="cookie-types">
              {COOKIE_TYPES.map((item) => (
                <option value={item} key={item} />
              ))}
            </datalist>
          </div>
          <div className="cookie-dialog__row">
            {field('Path', path, setPath, {
              placeholder: '/',
              mono: true,
            })}
            <label className="social-dialog__field">
              <span>SameSite</span>
              <select
                className="social-dialog__select"
                value={sameSite}
                onChange={(event) => setSameSite(event.target.value)}
              >
                <option value="">Unset</option>
                <option value="Lax">Lax</option>
                <option value="Strict">Strict</option>
                <option value="None">None</option>
              </select>
            </label>
          </div>
          {field('Expires', expires, setExpires, {
            placeholder: 'session (empty), Unix timestamp or ISO date',
            mono: true,
          })}
          <div className="cookie-dialog__checks">
            <label>
              <input
                type="checkbox"
                checked={secure}
                onChange={(event) => setSecure(event.target.checked)}
              />
              Secure
            </label>
            <label>
              <input
                type="checkbox"
                checked={httpOnly}
                onChange={(event) => setHttpOnly(event.target.checked)}
              />
              HttpOnly
            </label>
            <label>
              <input
                type="checkbox"
                checked={activeWebfetch}
                onChange={(event) => setActiveWebfetch(event.target.checked)}
              />
              Active for webfetch
            </label>
            <label>
              <input
                type="checkbox"
                checked={activeBrowser}
                onChange={(event) => setActiveBrowser(event.target.checked)}
              />
              Active for browser
            </label>
          </div>
          <label className="social-dialog__field">
            <span>Notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
              placeholder="Where it was captured, scope or observations"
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
