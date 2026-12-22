import { useState } from 'react';
import { Link2, RotateCcw, Trash2, X } from 'lucide-react';
import type { Entity } from '../../types';
import { KIND_LABEL } from '../../lib/entityMeta';
import { propValue } from '../../lib/domainUtils';
import { Button } from '../ui/primitives';
import { useEscapeClose } from '../../lib/useEscapeClose';
import {
  ConnectionPicker,
  type NewConnectionSelection,
} from './ConnectionPicker';

export interface ExistingConnectionDraft {
  id: string;
  name: string;
  kind: string;
  connectionId?: string;
  reason: string;
  originalReason: string;
  removed: boolean;
}

export interface ConnectionsDraft {
  selection: NewConnectionSelection;
  existing: ExistingConnectionDraft[];
}

export interface ConnectionMutationPayload {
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

export function createConnectionsDraft(entity?: Entity): ConnectionsDraft {
  return {
    selection: { ids: [], reason: 'add by user' },
    existing: (entity?.connections ?? []).map((connection) => ({
      id: connection.id,
      name: connection.name || connection.id,
      kind: connection.kind || '',
      connectionId: connection.connectionId,
      reason: connection.reason,
      originalReason: connection.reason,
      removed: false,
    })),
  };
}

export function connectionPayload(
  draft: ConnectionsDraft,
): ConnectionMutationPayload {
  return {
    connections: draft.selection.ids.map((id) => ({
      id,
      reason: draft.selection.reason.trim() || 'add by user',
    })),
    connection_updates: draft.existing
      .filter(
        (connection) =>
          !connection.removed &&
          connection.reason.trim() &&
          connection.reason.trim() !== connection.originalReason,
      )
      .map((connection) => ({
        id: connection.id,
        connectionId: connection.connectionId,
        old_reason: connection.originalReason,
        reason: connection.reason.trim(),
      })),
    connection_removals: draft.existing
      .filter((connection) => connection.removed)
      .map((connection) => ({
        id: connection.id,
        connectionId: connection.connectionId,
        reason: connection.originalReason,
      })),
  };
}

export function ConnectionsEditor({
  entities,
  entityId,
  value,
  onChange,
}: {
  entities: Entity[];
  entityId?: string;
  value: ConnectionsDraft;
  onChange: (value: ConnectionsDraft) => void;
}) {
  const updateConnection = (
    connection: ExistingConnectionDraft,
    patch: Partial<ExistingConnectionDraft>,
  ) => {
    onChange({
      ...value,
      existing: value.existing.map((item) =>
        item === connection ? { ...item, ...patch } : item,
      ),
    });
  };

  const kindLabel = (connection: ExistingConnectionDraft) => {
    const target = entities.find((item) => item.id === connection.id);
    if (target) {
      if (target.kind === 'social' || target.kind === 'group') {
        return propValue(target, 'Class') || KIND_LABEL[target.kind];
      }
      return KIND_LABEL[target.kind];
    }
    if (connection.kind) {
      return (
        KIND_LABEL[connection.kind as keyof typeof KIND_LABEL] ??
        connection.kind
      );
    }
    return 'Object';
  };

  const active = value.existing.filter((connection) => !connection.removed);

  return (
    <div className="connections-editor">
      {value.existing.length ? (
        <div className="connections-editor__existing">
          <div className="connections-editor__head">
            <span>Existing connections</span>
            <span>{active.length}</span>
          </div>
          {value.existing.map((connection) => (
            <div
              className={`connections-editor__row ${
                connection.removed ? 'is-removed' : ''
              }`}
              key={`${connection.id}-${connection.connectionId ?? ''}-${connection.originalReason}`}
            >
              <span className="connections-editor__label">
                <span className="connections-editor__kind">
                  {kindLabel(connection)}
                </span>
                <span className="connections-editor__name">
                  {connection.name}
                </span>
              </span>
              <input
                className="connections-editor__reason"
                value={connection.reason}
                disabled={connection.removed}
                onChange={(event) =>
                  updateConnection(connection, { reason: event.target.value })
                }
                placeholder="Reason"
                spellCheck={false}
              />
              <button
                type="button"
                className="connections-editor__remove"
                title={connection.removed ? 'Keep connection' : 'Remove connection'}
                aria-label={
                  connection.removed ? 'Keep connection' : 'Remove connection'
                }
                onClick={() =>
                  updateConnection(connection, {
                    removed: !connection.removed,
                  })
                }
              >
                {connection.removed ? (
                  <RotateCcw size={12} />
                ) : (
                  <Trash2 size={12} />
                )}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <ConnectionPicker
        entities={entities}
        excludeId={entityId}
        excludeIds={value.existing.map((connection) => connection.id)}
        label="Add connections"
        value={value.selection}
        onChange={(selection) => onChange({ ...value, selection })}
      />
    </div>
  );
}

export function ConnectionsField({
  entities,
  entityId,
  value,
  onChange,
}: {
  entities: Entity[];
  entityId?: string;
  value: ConnectionsDraft;
  onChange: (value: ConnectionsDraft) => void;
}) {
  const [open, setOpen] = useState(false);
  useEscapeClose(() => setOpen(false), open, true);
  const activeCount =
    value.existing.filter((connection) => !connection.removed).length +
    value.selection.ids.length;

  return (
    <>
      <div className="connections-field">
        <span className="connections-field__label">Connections</span>
        <span className="connections-field__count">{activeCount}</span>
        <Button
          size="sm"
          className="connections-field__manage"
          onClick={() => setOpen(true)}
        >
          <Link2 size={12} /> Manage connections
        </Button>
      </div>

      {open ? (
        <div
          className="tool-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div
            className="connections-manager-dialog"
            role="dialog"
            aria-modal="true"
          >
            <div className="social-dialog__head">
              <div>
                <div className="eyebrow">CONNECTIONS</div>
                <div className="social-dialog__title">Manage connections</div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <div className="connections-manager-dialog__body">
              <ConnectionsEditor
                entities={entities}
                entityId={entityId}
                value={value}
                onChange={onChange}
              />
            </div>

            <div className="social-dialog__actions">
              <span className="connections-manager-dialog__hint">
                {activeCount} active · changes apply when you save the object
              </span>
              <Button size="sm" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
