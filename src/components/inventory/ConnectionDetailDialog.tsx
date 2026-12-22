import { useState } from 'react';
import { ArrowRight, Trash2, X } from 'lucide-react';
import type { Entity, EntityConnection } from '../../types';
import { KIND_LABEL } from '../../lib/entityMeta';
import { propValue } from '../../lib/domainUtils';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

export function entityKindLabel(entity: Entity | undefined): string {
  if (!entity) return 'Object';
  if (entity.kind === 'social' || entity.kind === 'group') {
    return propValue(entity, 'Class') || KIND_LABEL[entity.kind];
  }
  return KIND_LABEL[entity.kind];
}

export function connectionKindLabel(
  entity: Entity | undefined,
  connection: EntityConnection,
): string {
  if (entity) return entityKindLabel(entity);
  if (connection.kind) {
    return (
      KIND_LABEL[connection.kind as keyof typeof KIND_LABEL] ??
      connection.kind
    );
  }
  return 'Object';
}

export function ConnectionDetailDialog({
  source,
  connection,
  entities,
  onClose,
  onSelectEntity,
  onSaveReason,
  onDelete,
}: {
  source: Entity;
  connection: EntityConnection;
  entities: Entity[];
  onClose: () => void;
  onSelectEntity: (id: string) => void;
  onSaveReason?: (
    sourceId: string,
    connection: EntityConnection,
    reason: string,
  ) => Promise<void>;
  onDelete?: (
    sourceId: string,
    connection: EntityConnection,
  ) => Promise<void>;
}) {
  const [reasonDraft, setReasonDraft] = useState(connection.reason);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscapeClose(onClose, !saving && !deleting);
  useReturnFocusToConsole();
  const target = entities.find((item) => item.id === connection.id);

  const saveReason = async () => {
    if (!onSaveReason || saving) return;
    const reason = reasonDraft.trim();
    if (!reason) {
      setError('Reason is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveReason(source.id, connection, reason);
      onClose();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!onDelete || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete(source.id, connection);
      onClose();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="connection-detail-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">CONNECTION</div>
            <div className="social-dialog__title">Relationship details</div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className="connection-detail-dialog__objects">
          <button
            type="button"
            className="connection-detail-dialog__object"
            onClick={() => {
              onSelectEntity(source.id);
              onClose();
            }}
          >
            <span className="connection-detail-dialog__kind">
              {entityKindLabel(source)}
            </span>
            <span className="connection-detail-dialog__name">
              {source.name}
            </span>
            <span className="connection-detail-dialog__id">{source.id}</span>
          </button>
          <ArrowRight size={16} className="connection-detail-dialog__arrow" />
          <button
            type="button"
            className="connection-detail-dialog__object"
            disabled={!target}
            onClick={() => {
              if (!target) return;
              onSelectEntity(target.id);
              onClose();
            }}
          >
            <span className="connection-detail-dialog__kind">
              {connectionKindLabel(target, connection)}
            </span>
            <span className="connection-detail-dialog__name">
              {connection.name || target?.name || connection.id}
            </span>
            <span className="connection-detail-dialog__id">
              {connection.id}
            </span>
          </button>
        </div>

        <div className="connection-detail-dialog__reason">
          <span>Reason</span>
          <textarea
            className="connection-detail-dialog__reason-input"
            value={reasonDraft}
            onChange={(event) => setReasonDraft(event.target.value)}
            rows={3}
            spellCheck={false}
          />
          {error ? <div className="social-dialog__error">{error}</div> : null}
        </div>

        <div className="social-dialog__actions">
          <button
            type="button"
            className="btn btn--sm btn--danger"
            onClick={() => void remove()}
            disabled={!onDelete || deleting}
          >
            <Trash2 size={12} /> Delete connection
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void saveReason()}
            disabled={!onSaveReason || saving || !reasonDraft.trim()}
          >
            {saving ? 'Saving…' : 'Save reason'}
          </button>
          <button type="button" className="btn btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
