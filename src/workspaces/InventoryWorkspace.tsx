import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Link2, Plus, Search, SlidersHorizontal } from 'lucide-react';
import type { Entity, WorkspaceFile } from '../types';
import type { InventoryMutation } from '../data/types';
import {
  GROUPS,
  KIND_ICON,
  KIND_LABEL,
  entityIcon,
  entityKindLabel,
  socialClassOf,
  entityAncestors,
  entityChildren,
  groupById,
  groupCount,
  inGroup,
  visibleGroupForKind,
  groupRoots,
  sortEntities,
  type InventoryGroup,
} from '../lib/entityMeta';
import { Button, StatusDot } from '../components/ui/primitives';
import { SocialObjectDialog } from '../components/inventory/SocialObjectDialog';
import { SocialObjectDetail } from '../components/inventory/SocialObjectDetail';
import { ConnectionDialog } from '../components/inventory/ConnectionDialog';
import { UserDialog } from '../components/inventory/UserDialog';
import { PersonDialog } from '../components/inventory/PersonDialog';
import { ConnectionsActionsContext } from '../components/inventory/ConnectionsSection';
import { ObjectActionsContext } from '../components/inventory/ObjectActions';
import { machineIcon } from '../lib/machineIcons';
import {
  hiddenRootDomainIds,
  machinesForDomain,
  publicHostFor,
  rootDomainFor,
  subdomainsForDomain,
  visibleRootDomains,
} from '../lib/domainUtils';
import { MachineDetail } from '../components/inventory/MachineDetail';
import { ServiceDetail } from '../components/inventory/ServiceDetail';
import { DomainDetail } from '../components/inventory/DomainDetail';
import { DomainFavicon } from '../components/inventory/DomainFavicon';
import { UserDetail } from '../components/inventory/UserDetail';
import { PersonDetail } from '../components/inventory/PersonDetail';
import { PasswordDetail } from '../components/inventory/PasswordDetail';
import { PasswordDialog } from '../components/inventory/PasswordDialog';
import { HashDialog } from '../components/inventory/HashDialog';
import { CredentialDialog } from '../components/inventory/CredentialDialog';
import { canEditEntity } from '../components/inventory/EntityEditDialog';
import { HashDetail } from '../components/inventory/HashDetail';
import { CredentialDetail } from '../components/inventory/CredentialDetail';
import { HandshakeDetail } from '../components/inventory/HandshakeDetail';
import { FilePreviewDetail } from '../components/inventory/FilePreviewDetail';
import { CookieDetail } from '../components/inventory/CookieDetail';
import { CookieDialog, type CookieFormData } from '../components/inventory/CookieDialog';

const INVENTORY_TREE_KEY = 'nice-elwand-inventory-expanded-v1';
const INVENTORY_WIDTH_KEY = 'nice-elwand-inventory-tree-width-v1';
const INVENTORY_WIDTH_DEFAULT = 272;
const INVENTORY_WIDTH_MIN = 200;
const INVENTORY_WIDTH_MAX = 560;

function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

function machineId(entity: Entity): string {
  return propValue(entity, 'Machine ID');
}

function machineIp(entity: Entity): string {
  return propValue(entity, 'IP') || entity.name;
}

function machineType(entity: Entity): string {
  return (
    propValue(entity, 'Model') ||
    propValue(entity, 'Device') ||
    propValue(entity, 'OS') ||
    'device unknown'
  );
}

function machineHostname(entity: Entity): string {
  return propValue(entity, 'Hostname');
}

function userId(entity: Entity): string {
  return propValue(entity, 'User ID');
}

function personId(entity: Entity): string {
  return propValue(entity, 'Person ID');
}

function hashId(entity: Entity): string {
  return propValue(entity, 'Hash ID');
}

function credentialId(entity: Entity): string {
  return propValue(entity, 'Credential ID');
}

function cookieId(entity: Entity): string {
  return propValue(entity, 'Cookie ID').replace(/^#/, '');
}

function userType(entity: Entity): string {
  return propValue(entity, 'Type');
}

function userScope(entity: Entity): string {
  return propValue(entity, 'Domain') || propValue(entity, 'Machine');
}

function widthFromStorage(): number {
  const raw = window.localStorage.getItem(INVENTORY_WIDTH_KEY);
  const value = raw ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return INVENTORY_WIDTH_DEFAULT;
  return Math.min(INVENTORY_WIDTH_MAX, Math.max(INVENTORY_WIDTH_MIN, value));
}

function clampWidth(value: number): number {
  return Math.min(INVENTORY_WIDTH_MAX, Math.max(INVENTORY_WIDTH_MIN, Math.round(value)));
}

function expandedFromStorage(): Set<string> {
  try {
    const raw = window.localStorage.getItem(INVENTORY_TREE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

type Scope =
  | { kind: 'all' }
  | { kind: 'group'; groupId: string }
  | { kind: 'entity'; entityId: string };

interface TreeCommon {
  entities: Entity[];
  expanded: Set<string>;
  selectedId: string | null;
  scope: Scope;
  onToggle: (id: string) => void;
  onSelectEntity: (id: string) => void;
  onSelectGroup: (id: string) => void;
}

function navigableChildren(entities: Entity[], entity: Entity): Entity[] {
  if (entity.kind === 'domain' || entity.kind === 'subdomain') {
    return entities.filter(
      (child) => child.kind === 'subdomain' && child.parentId === entity.id,
    );
  }
  return [];
}

function EntityTree({
  entity,
  depth,
  entities,
  expanded,
  selectedId,
  scope,
  onToggle,
  onSelectEntity,
  onSelectGroup,
}: TreeCommon & { entity: Entity; depth: number }) {
  const children = navigableChildren(entities, entity);
  const isOpen = expanded.has(entity.id);
  const Icon = entityIcon(entity);
  const isSelected = entity.id === selectedId;
  const isScope = scope.kind === 'entity' && scope.entityId === entity.id;

  return (
    <div>
      <div
        className={`tree-row ${isScope ? 'is-scope' : ''} ${isSelected ? 'is-selected' : ''}`}
        style={{ paddingLeft: 8 + depth * 13 }}
        onClick={() => onSelectEntity(entity.id)}
        role="treeitem"
        aria-selected={isScope}
        aria-expanded={children.length ? isOpen : undefined}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectEntity(entity.id);
          }
        }}
      >
        {children.length ? (
          <button
            type="button"
            className="tree-chevron"
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(entity.id);
            }}
          >
            {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="tree-chevron tree-chevron--empty" />
        )}
        <Icon size={13} className="tree-icon" />
        <span className="tree-label">{entity.name}</span>
        {children.length ? <span className="tree-count">{children.length}</span> : null}
        <StatusDot status={entity.status} />
      </div>
      {isOpen
        ? children.map((child) => (
            <EntityTree
              key={child.id}
              entity={child}
              depth={depth + 1}
              entities={entities}
              expanded={expanded}
              selectedId={selectedId}
              scope={scope}
              onToggle={onToggle}
              onSelectEntity={onSelectEntity}
              onSelectGroup={onSelectGroup}
            />
          ))
        : null}
    </div>
  );
}

function GroupTree({
  group,
  entities,
  expanded,
  selectedId,
  scope,
  onToggle,
  onSelectEntity,
  onSelectGroup,
  depth = 0,
}: TreeCommon & { group: InventoryGroup; depth?: number }) {
  const key = `group:${group.id}`;
  const isOpen = expanded.has(key);
  const roots = groupRoots(entities, group);
  const childGroups = GROUPS.filter((item) => item.parentId === group.id);
  const canExpand = roots.length > 0 || childGroups.length > 0;
  const Icon = group.icon;
  const isScope = scope.kind === 'group' && scope.groupId === group.id;

  return (
    <div>
      <div
        className={`tree-row tree-row--group ${depth ? 'tree-row--sub' : ''} ${
          isScope ? 'is-scope' : ''
        } ${group.disabled ? 'is-disabled' : ''}`}
        onClick={() => onSelectGroup(group.id)}
        role="treeitem"
        aria-selected={isScope}
        aria-expanded={canExpand ? isOpen : undefined}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectGroup(group.id);
          }
        }}
      >
        {canExpand ? (
          <button
            type="button"
            className="tree-chevron"
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(key);
            }}
          >
            {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="tree-chevron tree-chevron--empty" />
        )}
        <Icon size={14} className="tree-icon" />
        <span className="tree-label">{group.label}</span>
        {group.disabled ? <span className="tree-note">n/i</span> : null}
        <span className="tree-count">{groupCount(entities, group)}</span>
      </div>
      {isOpen ? (
        <>
          {childGroups.map((child) => (
            <GroupTree
              key={child.id}
              group={child}
              entities={entities}
              expanded={expanded}
              selectedId={selectedId}
              scope={scope}
              onToggle={onToggle}
              onSelectEntity={onSelectEntity}
              onSelectGroup={onSelectGroup}
              depth={depth + 1}
            />
          ))}
          {childGroups.length === 0
            ? roots.map((root) => (
                <EntityTree
                  key={root.id}
                  entity={root}
                  depth={1}
                  entities={entities}
                  expanded={expanded}
                  selectedId={selectedId}
                  scope={scope}
                  onToggle={onToggle}
                  onSelectEntity={onSelectEntity}
                  onSelectGroup={onSelectGroup}
                />
              ))
            : null}
        </>
      ) : null}
    </div>
  );
}

export function InventoryWorkspace({
  entities,
  selectedId,
  onSelect,
  onMutate,
  sessionId,
  files,
  onRefresh,
  focusRequest,
  onFocusConsumed,
  editRequest,
  onEditConsumed,
}: {
  entities: Entity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  sessionId: string;
  files: WorkspaceFile[];
  onRefresh: () => void;
  focusRequest?:
    | { kind: 'group'; groupId: string; nonce: number }
    | { kind: 'entity'; entityId: string; nonce: number }
    | null;
  onFocusConsumed?: () => void;
  editRequest?: { entityId: string; nonce: number } | null;
  onEditConsumed?: () => void;
  onMutate: (
    mutation: InventoryMutation,
  ) => Promise<{ text: string; tone: 'muted' | 'cmd' | 'ok' | 'warn' | 'err' }[]>;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(expandedFromStorage);
  const [scope, setScope] = useState<Scope>(() => ({
    kind: 'entity',
    entityId: selectedId ?? 'm7',
  }));
  const [query, setQuery] = useState('');
  const [socialDialog, setSocialDialog] = useState<{
    objectClass: string;
    label: string;
  } | null>(null);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [userDialogOpen, setUserDialogOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [hashDialogOpen, setHashDialogOpen] = useState(false);
  const [credentialDialogOpen, setCredentialDialogOpen] = useState(false);
  const [cookieDialogOpen, setCookieDialogOpen] = useState(false);
  const [editEntity, setEditEntity] = useState<Entity | null>(null);
  const [treeWidth, setTreeWidth] = useState(widthFromStorage);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const lastCategoryGroupIdRef = useRef('hosts');

  useEffect(() => {
    try {
      window.localStorage.setItem(INVENTORY_WIDTH_KEY, String(treeWidth));
    } catch {
      // ignore unavailable storage
    }
  }, [treeWidth]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragRef.current) return;
      const next =
        dragRef.current.startW + (event.clientX - dragRef.current.startX);
      setTreeWidth(clampWidth(next));
    };
    const up = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(INVENTORY_TREE_KEY, JSON.stringify([...expanded]));
    } catch {
      // ignore unavailable storage
    }
  }, [expanded]);

  useEffect(() => {
    setScope((prev) => {
      if (selectedId) {
        return prev.kind === 'entity' && prev.entityId === selectedId
          ? prev
          : { kind: 'entity', entityId: selectedId };
      }
      if (prev.kind === 'entity') {
        return {
          kind: 'group',
          groupId: lastCategoryGroupIdRef.current || 'hosts',
        };
      }
      return prev;
    });
  }, [selectedId]);

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.kind === 'entity') {
      setScope({ kind: 'entity', entityId: focusRequest.entityId });
    } else if (focusRequest.groupId === '__all__') {
      setScope({ kind: 'all' });
    } else {
      const groupId = focusRequest.groupId;
      setScope({ kind: 'group', groupId });
      setExpanded((prev) => {
        const key = `group:${groupId}`;
        if (prev.has(key)) return prev;
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    }
    onFocusConsumed?.();
  }, [focusRequest]);

  useEffect(() => {
    if (!editRequest) return;
    const entity = entities.find((item) => item.id === editRequest.entityId);
    if (!entity) {
      onEditConsumed?.();
      return;
    }
    setScope({ kind: 'entity', entityId: entity.id });
    onSelect(entity.id);
    if (
      entity.kind === 'social' ||
      entity.kind === 'group' ||
      entity.kind === 'person' ||
      entity.kind === 'user' ||
      entity.kind === 'password' ||
      entity.kind === 'cookie'
    ) {
      setEditEntity(entity);
    }
    onEditConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest]);

  const selectEntity = (id: string) => {
    onSelect(id);
    setScope({ kind: 'entity', entityId: id });
  };

  const selectGroup = (id: string) => {
    if (!id) return;
    setScope({ kind: 'group', groupId: id });
  };

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createSocialObject = async (data: {
    object_type: string;
    metadata: Record<string, string>;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    if (!socialDialog) return;
    const reply = await onMutate({
      action: 'add',
      kind: 'social',
      data: {
        object_class: socialDialog.objectClass,
        ...data,
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setSocialDialog(null);
  };

  const updateSocialObject = async (data: {
    object_type: string;
    metadata: Record<string, string>;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    if (!editEntity) return;
    const reply = await onMutate({
      action: 'update',
      kind: 'social',
      data: {
        ...data,
        id: editEntity.id,
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const updatePerson = async (data: Record<string, unknown>) => {
    const reply = await onMutate({
      action: 'update',
      kind: 'people',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const updateUser = async (data: {
    username: string;
    machine: string;
    domain: string;
    groups: string;
    origin: string;
    source: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    if (!editEntity) return;
    const reply = await onMutate({
      action: 'update',
      kind: 'user',
      data: {
        ...data,
        old_username: propValue(editEntity, 'Username') || editEntity.name,
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const updatePassword = async (data: {
    password: string;
    origin: string;
    notes: string;
  }) => {
    if (!editEntity) return;
    const reply = await onMutate({
      action: 'update',
      kind: 'password',
      data: {
        ...data,
        old_password: propValue(editEntity, 'Value') || editEntity.name,
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const updateHash = async (data: {
    type: string;
    hash: string;
    salt: string;
    peper: string;
    hascat_mode: string;
    origin: string;
    notes: string;
    id?: string;
  }) => {
    const reply = await onMutate({
      action: 'update',
      kind: 'hash',
      data: {
        ...data,
        id: data.id || (editEntity ? propValue(editEntity, 'Hash ID') : ''),
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const createCookie = async (data: CookieFormData) => {
    const reply = await onMutate({
      action: 'add',
      kind: 'cookie',
      data: { ...data } as Record<string, unknown>,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setCookieDialogOpen(false);
  };

  const updateCookie = async (data: CookieFormData) => {
    if (!editEntity) return;
    const reply = await onMutate({
      action: 'update',
      kind: 'cookie',
      data: {
        ...data,
        id: editEntity.id,
      } as Record<string, unknown>,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setEditEntity(null);
  };

  const createCredential = async (data: {
    username: string;
    credential_type: string;
    secret: string;
    domain: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await onMutate({
      action: 'add',
      kind: 'credential',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setCredentialDialogOpen(false);
  };

  const createConnections = async (targetIds: string[], reason: string) => {
    if (!scopedEntity) return;
    for (const targetId of targetIds) {
      const reply = await onMutate({
        action: 'add',
        kind: 'connection',
        data: { from: scopedEntity.id, to: targetId, reason },
      });
      const error = reply.find((line) => line.tone === 'err');
      if (error) throw new Error(error.text);
    }
    onRefresh();
    setConnectionOpen(false);
  };

  const createUser = async (data: {
    username: string;
    machine: string;
    domain: string;
    groups: string;
    origin: string;
    source: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await onMutate({
      action: 'add',
      kind: 'user',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setUserDialogOpen(false);
  };

  const createPassword = async (data: {
    password: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await onMutate({
      action: 'add',
      kind: 'password',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setPasswordDialogOpen(false);
  };

  const createHash = async (data: {
    type: string;
    hash: string;
    salt: string;
    peper: string;
    hascat_mode: string;
    origin: string;
    notes: string;
    connections: { id: string; reason: string }[];
  }) => {
    const reply = await onMutate({
      action: 'add',
      kind: 'hash',
      data,
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
    setHashDialogOpen(false);
  };

  const deleteConnection = async (
    sourceId: string,
    connection: {
      id: string;
      reason: string;
      connectionId?: string;
    },
  ) => {
    const reply = await onMutate({
      action: 'delete',
      kind: 'connection',
      data: {
        from: sourceId,
        to: connection.id,
        reason: connection.reason,
        connectionId: connection.connectionId ?? '',
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
  };


  const updateConnection = async (
    sourceId: string,
    connection: {
      id: string;
      reason: string;
      connectionId?: string;
    },
    reason: string,
  ) => {
    const reply = await onMutate({
      action: 'update',
      kind: 'connection',
      data: {
        from: sourceId,
        to: connection.id,
        old_reason: connection.reason,
        reason,
        connectionId: connection.connectionId ?? '',
      },
    });
    const error = reply.find((line) => line.tone === 'err');
    if (error) throw new Error(error.text);
    onRefresh();
  };

  const scopedEntity =
    scope.kind === 'entity'
      ? entities.find((entity) => entity.id === scope.entityId)
      : undefined;
  const scopedGroup = scope.kind === 'group' ? groupById(scope.groupId) : undefined;
  const detailCategoryGroup = (() => {
    if (!scopedEntity) return undefined;
    if (scopedEntity.kind === 'social') {
      const socialTag = [
        'social-profile',
        'phone',
        'bank-account',
        'company',
        'document',
        'property',
      ].find((tag) => scopedEntity.tags.includes(tag));
      return (
        GROUPS.find(
          (group) => group.parentId === 'social-misc' && group.tag === socialTag,
        ) ?? groupById('social-misc')
      );
    }
    if (scopedEntity.kind === 'group') return groupById('groups');
    return visibleGroupForKind(scopedEntity.kind);
  })();
  const detailCategoryLabel = (() => {
    if (!scopedEntity) return '';
    if (detailCategoryGroup) return detailCategoryGroup.label;
    if (scopedEntity.kind === 'service') return 'Services';
    if (scopedEntity.kind === 'directory') return 'Web paths';
    if (scopedEntity.kind === 'endpoint') return 'Endpoints';
    return entityKindLabel(scopedEntity);
  })();
  useEffect(() => {
    if (detailCategoryGroup?.id) {
      lastCategoryGroupIdRef.current = detailCategoryGroup.id;
    }
  }, [detailCategoryGroup]);

  const groupHint = (group: InventoryGroup | undefined) =>
    !group
      ? ''
      : group.id === 'domains'
        ? 'Root domains · open a root to see its subdomains'
        : group.kinds.map((kind) => KIND_LABEL[kind]).join(' · ');
  const detailCategoryHint = groupHint(detailCategoryGroup);
  const machineDetail = scopedEntity?.kind === 'machine' ? scopedEntity : undefined;
  const serviceDetail = scopedEntity?.kind === 'service' ? scopedEntity : undefined;
  const domainDetail =
    scopedEntity?.kind === 'domain' || scopedEntity?.kind === 'subdomain'
      ? scopedEntity
      : undefined;
  const userDetail = scopedEntity?.kind === 'user' ? scopedEntity : undefined;
  const peopleDetail = scopedEntity?.kind === 'person' ? scopedEntity : undefined;
  const hashDetail = scopedEntity?.kind === 'hash' ? scopedEntity : undefined;
  const credentialDetail =
    scopedEntity?.kind === 'credential' ? scopedEntity : undefined;
  const handshakeDetail =
    scopedEntity?.kind === 'handshake' ? scopedEntity : undefined;
  const dictionaryDetail =
    scopedEntity?.kind === 'dictionary' ? scopedEntity : undefined;
  const ruleDetail = scopedEntity?.kind === 'rule' ? scopedEntity : undefined;
  const pocDetail = scopedEntity?.kind === 'poc' ? scopedEntity : undefined;
  const reportDetail = scopedEntity?.kind === 'report' ? scopedEntity : undefined;
  const socialDetail =
    scopedEntity?.kind === 'social' || scopedEntity?.kind === 'group'
      ? scopedEntity
      : undefined;
  const cookieDetail =
    scopedEntity?.kind === 'cookie' ? scopedEntity : undefined;
  const socialBackGroupId = socialDetail
    ? GROUPS.find(
        (group) =>
          group.parentId === 'social-misc' &&
          Boolean(group.tag && socialDetail.tags.includes(group.tag)),
      )?.id ?? 'social-misc'
    : 'social-misc';

  const newActionFor = (group: InventoryGroup | undefined) =>
    group?.id === 'users' ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() => setUserDialogOpen(true)}
      >
        <Plus size={12} /> new
      </Button>
    ) : group?.id === 'credentials' ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() => setCredentialDialogOpen(true)}
      >
        <Plus size={12} /> new
      </Button>
    ) : group?.id === 'passwords' ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() => setPasswordDialogOpen(true)}
      >
        <Plus size={12} /> new
      </Button>
    ) : group?.id === 'hashes' ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() => setHashDialogOpen(true)}
      >
        <Plus size={12} /> new
      </Button>
    ) : group?.id === 'cookies' ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() => setCookieDialogOpen(true)}
      >
        <Plus size={12} /> new
      </Button>
    ) : group?.parentId === 'social-misc' && group.tag ? (
      <Button
        size="sm"
        variant="primary"
        onClick={() =>
          setSocialDialog({
            objectClass: group.tag!,
            label: group.label,
          })
        }
      >
        <Plus size={12} /> new
      </Button>
    ) : null;

  const categoryNewAction = newActionFor(scopedGroup);
  const detailCategoryNewAction = newActionFor(detailCategoryGroup);

  const serviceParent = serviceDetail?.parentId
    ? entities.find((entity) => entity.id === serviceDetail.parentId)
    : undefined;
  const serviceParentHost = serviceParent
    ? publicHostFor(serviceParent, entities)
    : undefined;

  const content = useMemo<{
    title: string;
    hint: string;
    rows: Entity[];
    empty?: string;
  }>(() => {
    if (scope.kind === 'all') {
      const hiddenRoots = hiddenRootDomainIds(entities);
      return {
        title: 'All inventory',
        hint: 'Every entity in the session',
        rows: sortEntities(
          entities.filter(
            (entity) =>
              !(entity.kind === 'domain' && hiddenRoots.has(entity.id)),
          ),
        ),
      };
    }
    if (scope.kind === 'group') {
      const group = groupById(scope.groupId);
      if (!group) return { title: 'Inventory', hint: '', rows: [] };
      const matched = entities.filter((entity) => inGroup(entity, group));
      return {
        title: group.label,
        hint: group.disabled
          ? group.note ?? 'Not yet implemented in Elwand.'
          : group.id === 'domains'
            ? 'Root domains · open a root to see its subdomains'
            : group.kinds.map((kind) => KIND_LABEL[kind]).join(' · '),
        rows:
          group.id === 'domains'
            ? visibleRootDomains(entities)
            : sortEntities(matched),
        empty: group.disabled
          ? group.note ?? 'Not yet implemented in Elwand.'
          : 'No entries in this category.',
      };
    }
    const entity = entities.find((item) => item.id === scope.entityId);
    if (!entity) return { title: 'Inventory', hint: '', rows: [] };
    const children = entityChildren(entities, entity.id);
    if (children.length) {
      return {
        title: `Children of ${entity.name}`,
        hint: `${children.length} direct children`,
        rows: sortEntities(children),
      };
    }
    const related = Array.from(
      new Map(
        entity.relations
          .map((relation) => entities.find((item) => item.id === relation.id))
          .filter(Boolean)
          .map((item) => [item!.id, item!]),
      ).values(),
    );
    if (related.length) {
      return {
        title: `Related to ${entity.name}`,
        hint: `${related.length} linked entities`,
        rows: sortEntities(related),
      };
    }
    const hiddenRoots = hiddenRootDomainIds(entities);
    const peers = entities.filter(
      (item) =>
        item.kind === entity.kind &&
        item.id !== entity.id &&
        !(item.kind === 'domain' && hiddenRoots.has(item.id)),
    );
    return {
      title: `${entityKindLabel(entity)} peers`,
      hint: `${peers.length} entries of the same kind`,
      rows: sortEntities(peers),
    };
  }, [entities, scope]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return content.rows;
    return content.rows.filter((entity) => {
      const haystack = `${entity.id} ${entity.name} ${entity.subtitle} ${entity.kind} ${entity.tags.join(' ')}`.toLowerCase();
      return q.split(/\s+/).every((part) => haystack.includes(part));
    });
  }, [content.rows, query]);

  const passwordDetail =
    scopedEntity?.kind === 'password' ? scopedEntity : undefined;
  const passwordView =
    (scope.kind === 'group' && scope.groupId === 'passwords') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'password'));

  const hostView =
    (scope.kind === 'group' && scope.groupId === 'hosts') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'machine'));
  const domainView =
    (scope.kind === 'group' && scope.groupId === 'domains') ||
    (rows.length > 0 &&
      rows.every((entity) => entity.kind === 'domain' || entity.kind === 'subdomain'));
  const userView =
    (scope.kind === 'group' && scope.groupId === 'users') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'user'));
  const peopleView =
    (scope.kind === 'group' && scope.groupId === 'people') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'person'));
  const hashView =
    (scope.kind === 'group' && scope.groupId === 'hashes') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'hash'));
  const credentialView =
    (scope.kind === 'group' && scope.groupId === 'credentials') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'credential'));
  const cookieView =
    (scope.kind === 'group' && scope.groupId === 'cookies') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'cookie'));
  const handshakeView =
    (scope.kind === 'group' && scope.groupId === 'handshakes') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'handshake'));
  const dictionaryView =
    (scope.kind === 'group' && scope.groupId === 'dictionaries') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'dictionary'));
  const ruleView =
    (scope.kind === 'group' && scope.groupId === 'rules') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'rule'));
  const pocView =
    (scope.kind === 'group' && scope.groupId === 'pocs') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'poc'));
  const reportView =
    (scope.kind === 'group' && scope.groupId === 'reports') ||
    (rows.length > 0 && rows.every((entity) => entity.kind === 'report'));

  const displayRows = useMemo(() => {
    if (hostView) {
      return [...rows].sort((left, right) => {
        const leftId = Number(machineId(left));
        const rightId = Number(machineId(right));
        if (Number.isFinite(leftId) && Number.isFinite(rightId)) {
          return leftId - rightId;
        }
        return left.name.localeCompare(right.name);
      });
    }
    if (domainView) {
      return [...rows].sort((left, right) => {
        const leftRoot = rootDomainFor(left, entities)?.name || left.name;
        const rightRoot = rootDomainFor(right, entities)?.name || right.name;
        if (leftRoot !== rightRoot) return leftRoot.localeCompare(rightRoot);
        if (left.kind !== right.kind) return left.kind === 'domain' ? -1 : 1;
        return left.name.localeCompare(right.name);
      });
    }
    if (userView) {
      return [...rows].sort((left, right) => {
        const leftId = Number(userId(left));
        const rightId = Number(userId(right));
        if (Number.isFinite(leftId) && Number.isFinite(rightId)) {
          return leftId - rightId;
        }
        return left.name.localeCompare(right.name);
      });
    }
    if (peopleView) {
      return [...rows].sort((left, right) => {
        const leftId = Number(personId(left));
        const rightId = Number(personId(right));
        if (Number.isFinite(leftId) && Number.isFinite(rightId)) {
          return leftId - rightId;
        }
        return left.name.localeCompare(right.name);
      });
    }
    if (hashView) {
      return [...rows].sort(
        (left, right) => Number(hashId(left)) - Number(hashId(right)),
      );
    }
    if (credentialView) {
      return [...rows].sort(
        (left, right) => Number(credentialId(left)) - Number(credentialId(right)),
      );
    }
    if (cookieView) {
      return [...rows].sort(
        (left, right) => Number(cookieId(left)) - Number(cookieId(right)),
      );
    }
    if (handshakeView) {
      return [...rows].sort((left, right) => left.name.localeCompare(right.name));
    }
    if (dictionaryView || ruleView || pocView || reportView) {
      return [...rows].sort((left, right) => left.name.localeCompare(right.name));
    }
    return rows;
  }, [
    cookieView,
    credentialView,
    dictionaryView,
    domainView,
    entities,
    handshakeView,
    hashView,
    hostView,
    peopleView,
    pocView,
    reportView,
    rows,
    ruleView,
    userView,
  ]);

  const breadcrumb = useMemo(() => {
    const items: { label: string; scope: Scope }[] = [
      { label: 'Inventory', scope: { kind: 'all' } },
    ];
    if (scope.kind === 'group' && scopedGroup) {
      if (scopedGroup.parentId) {
        const parent = groupById(scopedGroup.parentId);
        if (parent) {
          items.push({
            label: parent.label,
            scope: { kind: 'group', groupId: parent.id },
          });
        }
      }
      items.push({ label: scopedGroup.label, scope });
    }
    if (scope.kind === 'entity' && scopedEntity) {
      const group = detailCategoryGroup ?? visibleGroupForKind(scopedEntity.kind);
      if (group) {
        if (group.parentId) {
          const parent = groupById(group.parentId);
          if (parent) {
            items.push({
              label: parent.label,
              scope: { kind: 'group', groupId: parent.id },
            });
          }
        }
        items.push({
          label: group.label,
          scope: { kind: 'group', groupId: group.id },
        });
      }
      for (const ancestor of entityAncestors(entities, scopedEntity.id)) {
        items.push({
          label: ancestor.name,
          scope: { kind: 'entity', entityId: ancestor.id },
        });
      }
      items.push({
        label: scopedEntity.name,
        scope: { kind: 'entity', entityId: scopedEntity.id },
      });
    }
    return items;
  }, [detailCategoryGroup, entities, scope, scopedEntity, scopedGroup]);

  return (
    <ObjectActionsContext.Provider
      value={{
        addConnection: () => setConnectionOpen(true),
        canEdit: Boolean(scopedEntity && canEditEntity(scopedEntity)),
        editObject: () => {
          if (!scopedEntity) return;
          if (
            scopedEntity.kind === 'social' ||
            scopedEntity.kind === 'group' ||
            scopedEntity.kind === 'person' ||
            scopedEntity.kind === 'user' ||
            scopedEntity.kind === 'password' ||
            scopedEntity.kind === 'hash' ||
            scopedEntity.kind === 'cookie'
          ) {
            setEditEntity(scopedEntity);
          } else {
            window.alert('Editing is not supported for this object yet.');
          }
        },
      }}
    >
      <ConnectionsActionsContext.Provider
        value={{ deleteConnection, updateConnection }}
      >
        <div
          className="inventory"
      style={{
        gridTemplateColumns: `${treeWidth}px 5px minmax(0, 1fr)`,
      }}
    >
      <aside className="inventory__tree" aria-label="Inventory tree">
        <div className="inventory__tree-head">
          <span className="eyebrow">Explorer</span>
          <span className="mono" style={{ fontSize: 'var(--fs-8)', color: 'var(--text-muted)' }}>
            {entities.length}
          </span>
        </div>
        <div className="inventory__tree-body" role="tree">
          {GROUPS.filter((group) => !group.parentId).map((group) => (
            <GroupTree
              key={group.id}
              group={group}
              entities={entities}
              expanded={expanded}
              selectedId={selectedId}
              scope={scope}
              onToggle={toggle}
              onSelectEntity={selectEntity}
              onSelectGroup={selectGroup}
            />
          ))}
        </div>
      </aside>

      <div
        className="inventory__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inventory explorer"
        aria-valuemin={INVENTORY_WIDTH_MIN}
        aria-valuemax={INVENTORY_WIDTH_MAX}
        aria-valuenow={treeWidth}
        tabIndex={0}
        onPointerDown={(event) => {
          dragRef.current = { startX: event.clientX, startW: treeWidth };
          document.body.style.cursor = 'col-resize';
          event.preventDefault();
        }}
        onDoubleClick={() => setTreeWidth(INVENTORY_WIDTH_DEFAULT)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setTreeWidth((value) => clampWidth(value - 16));
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setTreeWidth((value) => clampWidth(value + 16));
          } else if (event.key === 'Home') {
            event.preventDefault();
            setTreeWidth(INVENTORY_WIDTH_DEFAULT);
          }
        }}
      />

      <div className="inventory__content">
        <div className="toolbar inventory__toolbar">
          <div className="breadcrumb">
            {breadcrumb.map((item, index) => (
              <span className="breadcrumb__item" key={`${item.label}-${index}`}>
                {index > 0 ? <span className="breadcrumb__sep">/</span> : null}
                <button
                  type="button"
                  className={`breadcrumb__btn ${index === breadcrumb.length - 1 ? 'is-current' : ''}`}
                  onClick={() => {
                    if (item.scope.kind === 'entity') selectEntity(item.scope.entityId);
                    else if (item.scope.kind === 'group') selectGroup(item.scope.groupId);
                    else setScope({ kind: 'all' });
                  }}
                >
                  {item.label}
                </button>
              </span>
            ))}
          </div>

          <div className="inventory__toolbar-right">
            <span className="toolbar__count">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <SlidersHorizontal size={11} />
                {scopedEntity && detailCategoryGroup
                  ? entities.filter((entity) =>
                      inGroup(entity, detailCategoryGroup),
                    ).length
                  : rows.length}{' '}
                of{' '}
                {scopedEntity && detailCategoryGroup
                  ? entities.filter((entity) =>
                      inGroup(entity, detailCategoryGroup),
                    ).length
                  : content.rows.length}{' '}
                entries
              </span>
            </span>

            <label className="search inventory__search">
              <Search size={13} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search the current scope…"
                spellCheck={false}
                aria-label="Search inventory"
              />
            </label>
          </div>
        </div>

        {scopedEntity && detailCategoryLabel ? (
          <div className="inventory__titlebar is-centered inventory__object-frame">
            <button
              type="button"
              className="inventory__titlebar-main inventory__object-frame-link"
              onClick={() => {
                if (detailCategoryGroup) selectGroup(detailCategoryGroup.id);
              }}
              title={`Back to ${detailCategoryLabel}`}
            >
              <div className="eyebrow">{detailCategoryHint}</div>
              <div className="inventory__title">{detailCategoryLabel}</div>
            </button>
            {detailCategoryNewAction ? (
              <div className="inventory__titlebar-actions">
                {detailCategoryNewAction}
              </div>
            ) : null}
          </div>
        ) : null}

        {machineDetail ? (
          <MachineDetail
            machine={machineDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('hosts')}
          />
        ) : serviceDetail ? (
          <ServiceDetail
            service={serviceDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() =>
              serviceParentHost
                ? selectEntity(serviceParentHost.id)
                : selectGroup('web')
            }
          />
        ) : domainDetail ? (
          <DomainDetail
            domain={domainDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => {
              const root = rootDomainFor(domainDetail, entities);
              if (domainDetail.kind === 'subdomain' && root) {
                selectEntity(root.id);
              } else {
                selectGroup('domains');
              }
            }}
          />
        ) : userDetail ? (
          <UserDetail
            user={userDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('users')}
          />
        ) : peopleDetail ? (
          <PersonDetail
            person={peopleDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('people')}
          />
        ) : hashDetail ? (
          <HashDetail
            hash={hashDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('hashes')}
          />
        ) : credentialDetail ? (
          <CredentialDetail
            credential={credentialDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('credentials')}
          />
        ) : handshakeDetail ? (
          <HandshakeDetail
            handshake={handshakeDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('handshakes')}
          />
        ) : dictionaryDetail ? (
          <FilePreviewDetail
            entity={dictionaryDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            sessionId={sessionId}
            kindLabel="Dictionary"
            onBack={() => selectGroup('dictionaries')}
          />
        ) : ruleDetail ? (
          <FilePreviewDetail
            entity={ruleDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            sessionId={sessionId}
            kindLabel="Rule"
            onBack={() => selectGroup('rules')}
          />
        ) : pocDetail ? (
          <FilePreviewDetail
            entity={pocDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            sessionId={sessionId}
            kindLabel="POC"
            file={files.find(
              (file) => file.path === (propValue(pocDetail, 'Path') || pocDetail.name),
            )}
            onBack={() => selectGroup('pocs')}
            onRefresh={onRefresh}
          />
        ) : reportDetail ? (
          <FilePreviewDetail
            entity={reportDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            sessionId={sessionId}
            kindLabel="Report"
            file={files.find(
              (file) =>
                file.path === (propValue(reportDetail, 'Path') || reportDetail.name),
            )}
            onBack={() => selectGroup('reports')}
          />
        ) : socialDetail ? (
          <SocialObjectDetail
            entity={socialDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup(socialBackGroupId)}
          />
        ) : cookieDetail ? (
          <CookieDetail
            entity={cookieDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('cookies')}
          />
        ) : passwordDetail ? (
          <PasswordDetail
            password={passwordDetail}
            entities={entities}
            onSelectEntity={selectEntity}
            onBack={() => selectGroup('passwords')}
          />
        ) : (
          <>
            <div
              className={`inventory__titlebar ${
                scope.kind === 'group' ? 'is-centered' : ''
              }`}
            >
          <div className="inventory__titlebar-main">
            <div className="eyebrow">{content.hint}</div>
            <div className="inventory__title">{content.title}</div>
          </div>
          <span className="tag">{rows.length} rows</span>
          {scope.kind === 'group' && categoryNewAction ? (
            <div className="inventory__titlebar-actions">
              {categoryNewAction}
            </div>
          ) : null}
        </div>

            {cookieView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 64 }}>ID</th>
                      <th>Name</th>
                      <th>Domain / Subdomain</th>
                      <th style={{ width: 110 }}>Type</th>
                      <th>User</th>
                      <th style={{ width: 84 }}>Webfetch</th>
                      <th style={{ width: 84 }}>Browser</th>
                      <th style={{ width: 150 }}>Expires</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => {
                      const activeWebfetch =
                        propValue(entity, 'Active webfetch') === 'yes';
                      const activeBrowser =
                        propValue(entity, 'Active browser') === 'yes';
                      const domain = propValue(entity, 'Domain');
                      const subdomain = propValue(entity, 'Subdomain');
                      return (
                        <tr
                          key={entity.id}
                          className={
                            selectedId === entity.id ? 'is-selected' : ''
                          }
                          onClick={() => selectEntity(entity.id)}
                        >
                          <td className="cell-id">{cookieId(entity) || '—'}</td>
                          <td>
                            <span className="cell-name">
                              {propValue(entity, 'Name') || entity.name}
                            </span>
                          </td>
                          <td className="cell-sub">
                            {[domain, subdomain].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="cell-sub">
                            {propValue(entity, 'Type') || '—'}
                          </td>
                          <td className="cell-sub">
                            {propValue(entity, 'User') || '—'}
                          </td>
                          <td className="cell-sub">
                            {activeWebfetch ? 'yes' : 'no'}
                          </td>
                          <td className="cell-sub">
                            {activeBrowser ? 'yes' : 'no'}
                          </td>
                          <td className="cell-sub">
                            {propValue(entity, 'Expires') || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No cookies match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : userView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 64 }}>ID</th>
                      <th>Username</th>
                      <th style={{ width: 110 }}>Type</th>
                      <th>Machine / Domain</th>
                      <th>Origin</th>
                      <th>Groups</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td className="cell-id">{userId(entity) || '—'}</td>
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">{userType(entity) || '—'}</td>
                        <td className="cell-sub">{userScope(entity) || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Origin') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Groups') || '—'}</td>
                        <td className="cell-sub">{entity.lastSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No users match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : passwordView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Password</th>
                      <th style={{ width: 140 }}>Origin</th>
                      <th>Notes</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">
                            {propValue(entity, 'Value') || entity.name}
                          </span>
                        </td>
                        <td className="cell-sub">
                          {propValue(entity, 'Origin') || '—'}
                        </td>
                        <td className="cell-sub">
                          {propValue(entity, 'Notes') || '—'}
                        </td>
                        <td className="cell-sub">{entity.lastSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No passwords match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : peopleView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 64 }}>ID</th>
                      <th>Name</th>
                      <th>Company</th>
                      <th>Domain</th>
                      <th>Username</th>
                      <th>Role</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td className="cell-id">{personId(entity) || '—'}</td>
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">{propValue(entity, 'Company') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Domain') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Username') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Role') || '—'}</td>
                        <td className="cell-sub">{entity.lastSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No people match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : pocView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>POC</th>
                      <th>Detail</th>
                      <th>Path</th>
                      <th style={{ width: 160 }}>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">{entity.subtitle}</td>
                        <td className="cell-sub">{propValue(entity, 'Path') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Created') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No POCs match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : reportView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Report</th>
                      <th>Detail</th>
                      <th>Path</th>
                      <th style={{ width: 160 }}>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">{entity.subtitle}</td>
                        <td className="cell-sub">{propValue(entity, 'Path') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Created') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No reports match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : dictionaryView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Dictionary</th>
                      <th style={{ width: 110 }}>Kind</th>
                      <th>Path</th>
                      <th style={{ width: 160 }}>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">
                          {propValue(entity, 'Type') || 'stock'}
                        </td>
                        <td className="cell-sub">{propValue(entity, 'Path') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Created') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No dictionaries match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : ruleView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th style={{ width: 110 }}>Kind</th>
                      <th>Path</th>
                      <th style={{ width: 160 }}>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">
                          {propValue(entity, 'Type') || 'stock'}
                        </td>
                        <td className="cell-sub">{propValue(entity, 'Path') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Created') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No rules match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : hashView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 64 }}>ID</th>
                      <th style={{ width: 130 }}>Type</th>
                      <th>Hash</th>
                      <th style={{ width: 100 }}>Mode</th>
                      <th>Origin</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => {
                      const value = propValue(entity, 'Hash');
                      return (
                        <tr
                          key={entity.id}
                          className={selectedId === entity.id ? 'is-selected' : ''}
                          onClick={() => selectEntity(entity.id)}
                        >
                          <td className="cell-id">{hashId(entity) || '—'}</td>
                          <td>
                            <span className="cell-name">
                              {propValue(entity, 'Type') || 'hash'}
                            </span>
                          </td>
                          <td className="cell-sub" title={value}>
                            {value.length > 42 ? `${value.slice(0, 42)}…` : value}
                          </td>
                          <td className="cell-sub">{propValue(entity, 'Mode') || '—'}</td>
                          <td className="cell-sub">{propValue(entity, 'Origin') || '—'}</td>
                          <td className="cell-sub">{entity.lastSeen}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No hashes match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : credentialView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 64 }}>ID</th>
                      <th>Username</th>
                      <th>Password</th>
                      <th>Domain</th>
                      <th>NTLM</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => {
                      const password = propValue(entity, 'Password');
                      const ntlm = propValue(entity, 'NTLM');
                      return (
                        <tr
                          key={entity.id}
                          className={selectedId === entity.id ? 'is-selected' : ''}
                          onClick={() => selectEntity(entity.id)}
                        >
                          <td className="cell-id">{credentialId(entity) || '—'}</td>
                          <td>
                            <span className="cell-name">
                              {propValue(entity, 'Username') || entity.name}
                            </span>
                          </td>
                          <td className="cell-sub" title={password}>
                            {password.length > 28 ? `${password.slice(0, 28)}…` : password || '—'}
                          </td>
                          <td className="cell-sub">{propValue(entity, 'Domain') || '—'}</td>
                          <td className="cell-sub" title={ntlm}>
                            {ntlm.length > 32 ? `${ntlm.slice(0, 32)}…` : ntlm || '—'}
                          </td>
                          <td className="cell-sub">{entity.lastSeen}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No credentials match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : handshakeView ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>File</th>
                      <th style={{ width: 90 }}>Size</th>
                      <th>Source</th>
                      <th style={{ width: 90 }}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((entity) => (
                      <tr
                        key={entity.id}
                        className={selectedId === entity.id ? 'is-selected' : ''}
                        onClick={() => selectEntity(entity.id)}
                      >
                        <td>
                          <span className="cell-name">{entity.name}</span>
                        </td>
                        <td className="cell-sub">{propValue(entity, 'Size') || '—'}</td>
                        <td className="cell-sub">{propValue(entity, 'Source') || '—'}</td>
                        <td className="cell-sub">{entity.lastSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 ? (
                  <div className="empty">
                    {content.empty ?? 'No handshakes match the current scope'}
                  </div>
                ) : null}
              </div>
            ) : domainView ? (
              <div className="domains-grid-wrap">
                {displayRows.length ? (
                  <div className="domains-grid">
                    {displayRows.map((entity) => {
                      const root = rootDomainFor(entity, entities);
                      const rootName =
                        root?.name || propValue(entity, 'Parent') || entity.name;
                      const machineCount = machinesForDomain(entity, root, entities).length;
                      const subdomainCount = subdomainsForDomain(entity, entities).length;
                      const protocol = propValue(entity, 'Protocol');
                      return (
                        <article
                          key={entity.id}
                          className={`domain-card ${
                            selectedId === entity.id ? 'is-selected' : ''
                          }`}
                          role="button"
                          tabIndex={0}
                          onClick={() => selectEntity(entity.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              selectEntity(entity.id);
                            }
                          }}
                        >
                          <div className="domain-card__top">
                            <DomainFavicon
                              domain={entity.name}
                              fallbackDomain={rootName}
                              protocol={protocol}
                              className="domain-card__favicon"
                            />
                            <div className="domain-card__identity">
                              <span className="domain-card__id">ID · {entity.name}</span>
                              <span className="domain-card__name">{entity.name}</span>
                            </div>
                            <StatusDot status={entity.status} />
                          </div>
                          <div className="domain-card__root">ROOT DOMAIN · {rootName}</div>
                          <div className="domain-card__meta">
                            {protocol ? <span>{protocol}</span> : null}
                            <span>{machineCount} machines</span>
                            {subdomainCount ? <span>{subdomainCount} subdomains</span> : null}
                          </div>
                          <div className="domain-card__footer">
                            <span>{entity.lastSeen}</span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty">
                    {content.empty ?? 'No domains match the current scope'}
                  </div>
                )}
              </div>
            ) : hostView ? (
              <div className="hosts-grid-wrap">
            {displayRows.length ? (
              <div className="hosts-grid">
                {displayRows.map((entity) => (
                  <article
                    key={entity.id}
                    className={`host-card ${selectedId === entity.id ? 'is-selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectEntity(entity.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectEntity(entity.id);
                      }
                    }}
                  >
                    <div className="host-card__top">
                      <img
                        className="host-card__icon"
                        src={machineIcon(entity)}
                        alt=""
                        loading="lazy"
                      />
                      <div className="host-card__identity">
                        <span className="host-card__id">
                          #{machineId(entity) || '—'}
                        </span>
                        <span className="host-card__hostname">
                          {machineHostname(entity) || 'Unnamed host'}
                        </span>
                      </div>
                      <StatusDot status={entity.status} />
                    </div>
                    <div className="host-card__ip">{machineIp(entity)}</div>
                    <div className="host-card__type">{machineType(entity)}</div>
                    <div className="host-card__footer">
                      <span>{entity.lastSeen}</span>
                      {machineHostname(entity) ? null : <span>no hostname</span>}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty">
                {content.empty ?? 'No entities match the current scope'}
              </div>
            )}
          </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 22 }} />
                  <th style={{ width: 120 }}>ID</th>
                  <th style={{ width: 104 }}>Kind</th>
                  <th>Name</th>
                  <th>Detail</th>
                  <th style={{ width: 90 }}>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entity) => {
                  const Icon = entityIcon(entity);
                  return (
                    <tr
                      key={entity.id}
                      className={selectedId === entity.id ? 'is-selected' : ''}
                      onClick={() => selectEntity(entity.id)}
                    >
                      <td>
                        <StatusDot status={entity.status} />
                      </td>
                      <td className="cell-id">{entity.id.toUpperCase()}</td>
                      <td>
                        <span className="kind-cell">
                          <Icon size={12} />
                          {entityKindLabel(entity)}
                        </span>
                      </td>
                      <td>
                        <span className="cell-name">{entity.name}</span>
                      </td>
                      <td className="cell-sub">{entity.subtitle}</td>
                      <td className="cell-sub">{entity.lastSeen}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 ? (
              <div className="empty">
                {content.empty ?? 'No entities match the current scope'}
              </div>
            ) : null}
          </div>
            )}
          </>
        )}
      </div>

      {socialDialog ? (
        <SocialObjectDialog
          objectClass={socialDialog.objectClass}
          classLabel={socialDialog.label}
          entities={entities}
          onClose={() => setSocialDialog(null)}
          onCreate={createSocialObject}
        />
      ) : null}

      {connectionOpen && scopedEntity ? (
        <ConnectionDialog
          source={scopedEntity}
          entities={entities}
          onClose={() => setConnectionOpen(false)}
          onCreate={createConnections}
        />
      ) : null}

      {credentialDialogOpen ? (
        <CredentialDialog
          entities={entities}
          onClose={() => setCredentialDialogOpen(false)}
          onCreate={createCredential}
        />
      ) : null}

      {cookieDialogOpen ? (
        <CookieDialog
          entities={entities}
          onClose={() => setCookieDialogOpen(false)}
          onCreate={createCookie}
        />
      ) : null}

      {editEntity?.kind === 'cookie' ? (
        <CookieDialog
          entities={entities}
          entity={editEntity}
          onClose={() => setEditEntity(null)}
          onCreate={createCookie}
          onUpdate={updateCookie}
        />
      ) : null}

      {userDialogOpen ? (
        <UserDialog
          entities={entities}
          onClose={() => setUserDialogOpen(false)}
          onCreate={createUser}
        />
      ) : null}

      {editEntity &&
      (editEntity.kind === 'social' || editEntity.kind === 'group') ? (
        <SocialObjectDialog
          objectClass={socialClassOf(editEntity)}
          classLabel={entityKindLabel(editEntity)}
          entities={entities}
          entity={editEntity}
          onClose={() => setEditEntity(null)}
          onCreate={createSocialObject}
          onUpdate={updateSocialObject}
        />
      ) : null}

      {editEntity?.kind === 'person' ? (
        <PersonDialog
          entity={editEntity}
          entities={entities}
          onClose={() => setEditEntity(null)}
          onUpdate={updatePerson}
        />
      ) : null}

      {editEntity?.kind === 'user' ? (
        <UserDialog
          entities={entities}
          entity={editEntity}
          onClose={() => setEditEntity(null)}
          onCreate={createUser}
          onUpdate={updateUser}
        />
      ) : null}

      {editEntity?.kind === 'password' ? (
        <PasswordDialog
          entities={entities}
          entity={editEntity}
          onClose={() => setEditEntity(null)}
          onCreate={createPassword}
          onUpdate={updatePassword}
        />
      ) : null}

      {editEntity?.kind === 'hash' ? (
        <HashDialog
          entities={entities}
          entity={editEntity}
          onClose={() => setEditEntity(null)}
          onCreate={createHash}
          onUpdate={updateHash}
        />
      ) : null}

      {passwordDialogOpen ? (
        <PasswordDialog
          entities={entities}
          onClose={() => setPasswordDialogOpen(false)}
          onCreate={createPassword}
        />
      ) : null}

      {hashDialogOpen ? (
        <HashDialog
          entities={entities}
          onClose={() => setHashDialogOpen(false)}
          onCreate={createHash}
        />
      ) : null}
        </div>
      </ConnectionsActionsContext.Provider>
    </ObjectActionsContext.Provider>
  );
}
