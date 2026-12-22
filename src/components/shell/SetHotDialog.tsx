import { useState } from 'react';
import { Flame, X } from 'lucide-react';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { Button } from '../ui/primitives';

export function SetHotDialog({
  endpointName,
  initialReason = '',
  onSave,
  onCancel,
}: {
  endpointName: string;
  initialReason?: string;
  onSave: (reason: string) => Promise<void> | void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState(initialReason);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEscapeClose(onCancel, !saving);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(reason.trim());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <form
        className="social-dialog set-hot-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-hot-dialog-title"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="social-dialog__head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">SET HOT</div>
            <div
              className="social-dialog__title"
              id="set-hot-dialog-title"
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Flame size={14} />
              <span style={{ overflowWrap: 'anywhere' }}>{endpointName}</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancel}
            aria-label="Close"
            disabled={saving}
          >
            <X size={15} />
          </button>
        </div>

        <div className="social-dialog__form">
          <label className="social-dialog__field">
            <span>Reason</span>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why is this endpoint hot?"
              spellCheck={false}
              autoFocus
              disabled={saving}
            />
          </label>
          {error ? <div className="social-dialog__error">{error}</div> : null}
        </div>

        <div className="social-dialog__actions">
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </div>
  );
}
