import type { Entity } from '../../types';
import type { InventoryMutation } from '../../data/types';
import { propValue } from '../../lib/domainUtils';
import { entityKindLabel, socialClassOf } from '../../lib/entityMeta';
import { SocialObjectDialog } from './SocialObjectDialog';
import { PersonDialog } from './PersonDialog';
import { UserDialog } from './UserDialog';
import { PasswordDialog } from './PasswordDialog';
import { HashDialog } from './HashDialog';
import { CookieDialog, type CookieFormData } from './CookieDialog';

type MutationReply = { text: string; tone: 'muted' | 'cmd' | 'ok' | 'warn' | 'err' }[];

export function canEditEntity(entity: Entity): boolean {
  return (
    entity.kind === 'social' ||
    entity.kind === 'group' ||
    entity.kind === 'person' ||
    entity.kind === 'user' ||
    entity.kind === 'password' ||
    entity.kind === 'hash' ||
    entity.kind === 'cookie'
  );
}

export function EntityEditDialog({
  entity,
  entities,
  onMutate,
  onRefresh,
  onClose,
}: {
  entity: Entity;
  entities: Entity[];
  onMutate: (mutation: InventoryMutation) => Promise<MutationReply>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const apply = async (mutation: InventoryMutation) => {
    const reply = await onMutate(mutation);
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    onClose();
  };

  const updateSocialObject = async (data: {
    object_type: string;
    metadata: Record<string, string>;
    notes: string;
    connections: { id: string; reason: string }[];
  }) =>
    apply({
      action: 'update',
      kind: 'social',
      data: {
        ...data,
        id: entity.id,
      },
    });

  const updatePerson = async (data: Record<string, unknown>) =>
    apply({ action: 'update', kind: 'people', data });

  const updateUser = async (data: {
    username: string;
    machine: string;
    domain: string;
    groups: string;
    origin: string;
    source: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) =>
    apply({
      action: 'update',
      kind: 'user',
      data: {
        ...data,
        old_username: propValue(entity, 'Username') || entity.name,
      },
    });

  const updatePassword = async (data: {
    password: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) =>
    apply({
      action: 'update',
      kind: 'password',
      data: {
        ...data,
        old_password: propValue(entity, 'Value') || entity.name,
      },
    });

  const updateHash = async (data: {
    type: string;
    hash: string;
    salt: string;
    peper: string;
    hascat_mode: string;
    origin: string;
    notes: string;
    id?: string;
  }) =>
    apply({
      action: 'update',
      kind: 'hash',
      data: {
        ...data,
        id: data.id || propValue(entity, 'Hash ID'),
      },
    });

  const updateCookie = async (data: CookieFormData) =>
    apply({
      action: 'update',
      kind: 'cookie',
      data: {
        ...data,
        id: entity.id,
      },
    });

  if (entity.kind === 'social' || entity.kind === 'group') {
    return (
      <SocialObjectDialog
        objectClass={socialClassOf(entity)}
        classLabel={entityKindLabel(entity)}
        entities={entities}
        entity={entity}
        onClose={onClose}
        onCreate={async () => {}}
        onUpdate={updateSocialObject}
      />
    );
  }

  if (entity.kind === 'person') {
    return (
      <PersonDialog
        entity={entity}
        entities={entities}
        onClose={onClose}
        onUpdate={updatePerson}
      />
    );
  }

  if (entity.kind === 'user') {
    return (
      <UserDialog
        entities={entities}
        entity={entity}
        onClose={onClose}
        onCreate={async () => {}}
        onUpdate={updateUser}
      />
    );
  }

  if (entity.kind === 'password') {
    return (
      <PasswordDialog
        entities={entities}
        entity={entity}
        onClose={onClose}
        onCreate={async () => {}}
        onUpdate={updatePassword}
      />
    );
  }

  if (entity.kind === 'hash') {
    return (
      <HashDialog
        entities={entities}
        entity={entity}
        onClose={onClose}
        onCreate={async () => {}}
        onUpdate={updateHash}
      />
    );
  }

  if (entity.kind === 'cookie') {
    return (
      <CookieDialog
        entities={entities}
        entity={entity}
        onClose={onClose}
        onCreate={async () => {}}
        onUpdate={updateCookie}
      />
    );
  }

  return null;
}
