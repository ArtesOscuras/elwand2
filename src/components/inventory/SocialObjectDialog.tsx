import { useState } from 'react';
import {
  Building2,
  FileText,
  House,
  Landmark,
  Phone,
  Share2,
  X,
  type LucideIcon,
} from 'lucide-react';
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

const SUBTYPES: Record<string, string[]> = {
  'social-profile': [
    'linkedin',
    'instagram',
    'facebook',
    'x',
    'github',
    'tiktok',
    'youtube',
    'telegram',
    'other',
  ],
  phone: ['mobile', 'landline', 'whatsapp', 'telegram', 'signal'],
  document: ['contract', 'invoice', 'receipt', 'report', 'identity', 'other'],
  property: ['house', 'building', 'apartment', 'location'],
};

const CLASS_ICON: Record<string, LucideIcon> = {
  'social-profile': Share2,
  phone: Phone,
  'bank-account': Landmark,
  company: Building2,
  document: FileText,
  property: House,
};

const PRIMARY_FIELD: Record<string, string> = {
  'social-profile': 'url',
  phone: 'number',
  'bank-account': 'iban',
  company: 'company_name',
  document: 'filename',
  property: 'address',
};

function valuesFromEntity(entity: Entity, objectClass: string): Record<string, string> {
  const get = (label: string) => propValue(entity, label);
  const type = get('Type');
  if (objectClass === 'social-profile') {
    return { type, url: get('URL') };
  }
  if (objectClass === 'phone') {
    return { type, number: get('Number') };
  }
  if (objectClass === 'bank-account') {
    if (type.toLowerCase().includes('crypto')) {
      return {
        account_kind: 'crypto-wallet',
        address: get('Address'),
        network: get('Network'),
      };
    }
    return {
      account_kind: 'bank',
      iban: get('IBAN'),
      holder: get('Holder'),
      bank: get('Bank'),
      swift: get('SWIFT'),
    };
  }
  if (objectClass === 'company') {
    return {
      company_name: get('Node label') || entity.name,
      registration: get('Registration'),
    };
  }
  if (objectClass === 'document') {
    return {
      filename: get('File') || entity.name,
      doc_type: type,
      extension: get('Extension'),
      path: get('Path'),
    };
  }
  if (objectClass === 'property') {
    return {
      type,
      address: get('Address'),
      tenant: get('Tenant'),
      owner: get('Owner'),
    };
  }
  return { account_kind: 'bank', doc_type: '' };
}

interface FormData {
  object_type: string;
  metadata: Record<string, string>;
  notes: string;
  connections: { id: string; reason: string }[];
}

export function SocialObjectDialog({
  objectClass,
  classLabel,
  entities,
  entity,
  onClose,
  onCreate,
  onUpdate,
}: {
  objectClass: string;
  classLabel: string;
  entities: Entity[];
  entity?: Entity;
  onClose: () => void;
  onCreate: (data: FormData) => Promise<void>;
  onUpdate?: (data: FormData) => Promise<void>;
}) {
  const Icon = CLASS_ICON[objectClass] ?? Share2;
  const [values, setValues] = useState<Record<string, string>>(() =>
    entity
      ? valuesFromEntity(entity, objectClass)
      : { account_kind: 'bank', doc_type: '' },
  );
  const [notes, setNotes] = useState(entity ? propValue(entity, 'Notes') : '');
  const [connections, setConnections] = useState(() =>
    createConnectionsDraft(entity),
  );
  const [saving, setSaving] = useState(false);
  useEscapeClose(onClose, !saving);
  useReturnFocusToConsole();
  const [error, setError] = useState<string | null>(null);

  const setValue = (key: string, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };

  const accountKind = values.account_kind || 'bank';
  const primaryField =
    objectClass === 'bank-account'
      ? accountKind === 'crypto-wallet'
        ? 'address'
        : 'iban'
      : PRIMARY_FIELD[objectClass];

  const submit = async () => {
    if (saving) return;
    const primary = values[primaryField]?.trim() ?? '';
    if (!primary) {
      setError(
        objectClass === 'social-profile'
          ? 'Profile URL is required.'
          : objectClass === 'phone'
            ? 'Phone number is required.'
            : objectClass === 'bank-account'
              ? accountKind === 'crypto-wallet'
                ? 'Wallet address is required.'
                : 'IBAN is required.'
              : objectClass === 'company'
                ? 'Company name is required.'
                : objectClass === 'property'
                  ? 'Address is required.'
                  : 'Filename is required.',
      );
      return;
    }
    setSaving(true);
    setError(null);
    const metadata: Record<string, string> = { ...values };
    delete metadata.account_kind;
    const docType = metadata.doc_type ?? '';
    delete metadata.doc_type;
    if (objectClass === 'document' && docType) {
      metadata.document_type = docType;
    }
    metadata[primaryField] = primary;
    let objectType = '';
    if (objectClass === 'bank-account') {
      objectType = accountKind;
    } else if (objectClass === 'document') {
      objectType = docType.trim();
    } else {
      objectType = (values.type ?? '').trim();
    }
    try {
      const payload = {
        object_type: objectType,
        metadata: Object.fromEntries(
          Object.entries(metadata).filter(([, value]) => value !== ''),
        ),
        notes: notes.trim(),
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
    key: string,
    label: string,
    options: {
      placeholder?: string;
      list?: string;
      required?: boolean;
      mono?: boolean;
    } = {},
  ) => (
    <label className="social-dialog__field">
      <span>
        {label}
        {options.required ? ' *' : ''}
      </span>
      <input
        value={values[key] ?? ''}
        onChange={(event) => setValue(key, event.target.value)}
        placeholder={options.placeholder}
        list={options.list}
        spellCheck={false}
        style={options.mono ? { fontFamily: 'var(--font-mono)' } : undefined}
      />
      {options.list ? (
        <datalist id={options.list}>
          {[...new Set([...(SUBTYPES[objectClass] ?? []), ...(SUBTYPES[key] ?? [])])].map(
            (item) => (
              <option value={item} key={item} />
            ),
          )}
        </datalist>
      ) : null}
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
        className={`social-dialog social-dialog--${objectClass}`}
        role="dialog"
        aria-modal="true"
      >
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">
              {entity ? 'EDIT' : 'NEW'} · SOCIAL-MISC · {classLabel}
            </div>
            <div className="social-dialog__title">
              <Icon size={14} /> {classLabel}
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
          {objectClass === 'social-profile' ? (
            <>
              {field('type', 'Network', {
                placeholder: 'linkedin, instagram, github…',
                list: 'social-profile-networks',
              })}
              {field('url', 'URL', {
                placeholder: 'https://linkedin.com/in/username',
                required: true,
                mono: true,
              })}
            </>
          ) : null}

          {objectClass === 'phone' ? (
            <>
              {field('type', 'Type', {
                placeholder: 'mobile, whatsapp, telegram…',
                list: 'phone-types',
              })}
              {field('number', 'Number', {
                placeholder: '+34 600 000 000',
                required: true,
                mono: true,
              })}
            </>
          ) : null}

          {objectClass === 'bank-account' ? (
            <>
              <label className="social-dialog__field">
                <span>Kind</span>
                <select
                  className="social-dialog__select"
                  value={accountKind}
                  onChange={(event) => setValue('account_kind', event.target.value)}
                >
                  <option value="bank">Bank account</option>
                  <option value="crypto-wallet">Crypto wallet</option>
                </select>
              </label>
              {accountKind === 'crypto-wallet' ? (
                <>
                  {field('address', 'Wallet address', {
                    placeholder: '0x…, bc1…, 4…',
                    required: true,
                    mono: true,
                  })}
                  {field('network', 'Network', {
                    placeholder: 'bitcoin, ethereum, monero…',
                    mono: true,
                  })}
                </>
              ) : (
                <>
                  {field('iban', 'IBAN', {
                    placeholder: 'ES00 0000 0000 0000 0000 0000',
                    required: true,
                    mono: true,
                  })}
                  {field('holder', 'Holder', {
                    placeholder: 'Account holder',
                  })}
                  {field('bank', 'Bank', {
                    placeholder: 'Bank name',
                  })}
                  {field('swift', 'SWIFT / BIC', {
                    placeholder: 'SWIFT code',
                    mono: true,
                  })}
                </>
              )}
            </>
          ) : null}

          {objectClass === 'company' ? (
            <>
              {field('company_name', 'Company name', {
                placeholder: 'Company legal or trade name',
                required: true,
              })}
              {field('registration', 'Registration number', {
                placeholder: 'NIF, CIF, VAT, company number…',
                mono: true,
              })}
            </>
          ) : null}

          {objectClass === 'document' ? (
            <>
              {field('filename', 'Filename', {
                placeholder: 'contract-2026.pdf',
                required: true,
                mono: true,
              })}
              {field('doc_type', 'Type', {
                placeholder: 'contract, invoice, receipt…',
                list: 'document-types',
              })}
              {field('extension', 'Extension', {
                placeholder: 'pdf, docx, jpg…',
                mono: true,
              })}
              {field('path', 'Path', {
                placeholder: 'workingdirectory path (optional)',
                mono: true,
              })}
            </>
          ) : null}

          {objectClass === 'property' ? (
            <>
              {field('type', 'Type', {
                placeholder: 'house, apartment, building, location…',
                list: 'property-types',
              })}
              {field('address', 'Address', {
                placeholder: 'Postal address',
                required: true,
              })}
              {field('tenant', 'Tenant', {
                placeholder: 'Tenant, if known',
              })}
              {field('owner', 'Owner', {
                placeholder: 'Owner, if known',
              })}
            </>
          ) : null}

          <label className="social-dialog__field">
            <span>Notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Description, source or observations"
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
