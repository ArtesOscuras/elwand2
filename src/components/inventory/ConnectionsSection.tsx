import { createContext, useContext, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { Entity, EntityConnection } from '../../types';
import {
  ConnectionDetailDialog,
  connectionKindLabel,
} from './ConnectionDetailDialog';

interface ConnectionsActions {
  deleteConnection: (
    sourceId: string,
    connection: EntityConnection,
  ) => Promise<void>;
  updateConnection: (
    sourceId: string,
    connection: EntityConnection,
    reason: string,
  ) => Promise<void>;
}

export const ConnectionsActionsContext =
  createContext<ConnectionsActions | null>(null);

export function ConnectionsSection({
  entity,
  entities,
  onSelectEntity,
}: {
  entity: Entity;
  entities: Entity[];
  onSelectEntity: (id: string) => void;
}) {
  const actions = useContext(ConnectionsActionsContext);
  const [detail, setDetail] = useState<EntityConnection | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const connections = entity.connections ?? [];

  const openDetail = (connection: EntityConnection) => setDetail(connection);

  const remove = async (connection: EntityConnection) => {
    if (!actions || deleting) return;
    setDeleting(connection.connectionId || connection.id);
    try {
      await actions.deleteConnection(entity.id, connection);
      setDetail((current) =>
        current && current.id === connection.id ? null : current,
      );
    } finally {
      setDeleting(null);
    }
  };

  return (
    <section className="machine-detail__section">
      <div className="machine-detail__section-head">
        <span>Connections</span>
        <span className="machine-detail__count">{connections.length}</span>
        <span className="machine-detail__rule" />
      </div>
      {connections.length ? (
        <div className="social-detail__connections">
          {connections.map((connection) => {
            const connected = entities.find(
              (item) => item.id === connection.id,
            );
            const key = `${connection.id}-${connection.reason}`;
            return (
              <div className="social-detail__connection-row" key={key}>
                <button
                  type="button"
                  className="social-detail__connection"
                  title={connection.reason}
                  onClick={() => openDetail(connection)}
                  disabled={!connected}
                >
                  <span className="social-detail__connection-kind">
                    {connectionKindLabel(connected, connection)}
                  </span>
                  <span className="social-detail__connection-name">
                    {connection.name || connected?.name || connection.id}
                  </span>
                  <span className="social-detail__connection-reason">
                    {connection.reason}
                  </span>
                </button>
                <button
                  type="button"
                  className="social-detail__connection-delete"
                  title="Delete connection"
                  aria-label="Delete connection"
                  disabled={
                    !actions || deleting === (connection.connectionId || connection.id)
                  }
                  onClick={() => void remove(connection)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="machine-detail__empty">No connections yet.</div>
      )}

      {detail ? (
        <ConnectionDetailDialog
          source={entity}
          connection={detail}
          entities={entities}
          onClose={() => setDetail(null)}
          onSelectEntity={onSelectEntity}
          onSaveReason={actions?.updateConnection}
          onDelete={actions?.deleteConnection}
        />
      ) : null}
    </section>
  );
}
