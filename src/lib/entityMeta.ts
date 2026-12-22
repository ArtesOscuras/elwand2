import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Building2,
  Bug,
  Compass,
  Contact,
  Cookie,
  FileCode2,
  FileText,
  Folder,
  Globe,
  Globe2,
  Hash,
  House,
  KeyRound,
  Landmark,
  Link2,
  ListChecks,
  LockKeyhole,
  Monitor,
  Phone,
  Server,
  Share2,
  TerminalSquare,
  Ticket,
  UserRound,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react';
import type { Entity, EntityKind } from '../types';
import { visibleRootDomains } from './domainUtils';

export const KIND_LABEL: Record<EntityKind, string> = {
  machine: 'Machine',
  domain: 'Domain',
  subdomain: 'Subdomain',
  service: 'Service',
  directory: 'Web path',
  endpoint: 'Endpoint',
  credential: 'Credential',
  password: 'Password',
  user: 'User',
  person: 'Person',
  hash: 'Hash',
  dictionary: 'Dictionary',
  rule: 'Rule',
  handshake: 'Handshake',
  shell: 'Shell',
  poc: 'POC',
  report: 'Report',
  navigation: 'Navigation',
  group: 'Group',
  social: 'Social',
  cookie: 'Cookie',
};

export const KIND_ICON: Record<EntityKind, LucideIcon> = {
  machine: Monitor,
  domain: Globe2,
  subdomain: Globe,
  service: Server,
  directory: Folder,
  endpoint: Link2,
  credential: KeyRound,
  password: LockKeyhole,
  user: UserRound,
  person: Contact,
  hash: Hash,
  dictionary: BookOpen,
  rule: ListChecks,
  handshake: Wifi,
  shell: TerminalSquare,
  poc: FileCode2,
  report: FileText,
  navigation: Compass,
  group: Users,
  social: Share2,
  cookie: Cookie,
};

export const SOCIAL_CLASS_LABEL: Record<string, string> = {
  'social-profile': 'Social profile',
  phone: 'Phone number',
  'bank-account': 'Bank account',
  company: 'Company',
  document: 'Document',
  property: 'Property',
  group: 'Group',
};

export function socialClassOf(entity: Entity): string {
  const tag = Object.keys(SOCIAL_CLASS_LABEL).find((key) =>
    entity.tags.includes(key),
  );
  if (tag) return tag;
  const label = entity.props.find((prop) => prop.label === 'Class')?.value ?? '';
  return label.toLowerCase().replace(/\s+/g, '-');
}

export function entityKindLabel(entity: Entity): string {
  if (entity.kind === 'social' || entity.kind === 'group') {
    return SOCIAL_CLASS_LABEL[socialClassOf(entity)] ?? KIND_LABEL[entity.kind];
  }
  return KIND_LABEL[entity.kind];
}

export function entityIcon(entity: Entity): LucideIcon {
  if (entity.kind === 'group') return Users;
  if (entity.kind === 'social') {
    const socialClass = socialClassOf(entity);
    if (socialClass === 'phone') return Phone;
    if (socialClass === 'bank-account') {
      const kind = entity.props.find((prop) => prop.label === 'Type')?.value ?? '';
      return kind.toLowerCase().includes('crypto') ? Wallet : Landmark;
    }
    if (socialClass === 'company') return Building2;
    if (socialClass === 'document') return FileText;
    if (socialClass === 'property') return House;
    return Share2;
  }
  return KIND_ICON[entity.kind];
}

export const KIND_ORDER: EntityKind[] = [
  'machine',
  'domain',
  'subdomain',
  'service',
  'directory',
  'endpoint',
  'user',
  'person',
  'credential',
  'password',
  'shell',
  'hash',
  'dictionary',
  'rule',
  'group',
  'social',
  'cookie',
  'handshake',
  'poc',
  'report',
  'navigation',
];

export interface InventoryGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  kinds: EntityKind[];
  tag?: string;
  parentId?: string;
  disabled?: boolean;
  note?: string;
}

export const GROUPS: InventoryGroup[] = [
  // Recon / surface (prototype integration).
  { id: 'hosts', label: 'Hosts (machines)', icon: Monitor, kinds: ['machine'] },
  { id: 'domains', label: 'Domains', icon: Globe2, kinds: ['domain', 'subdomain'] },
  // Elwand inventory categories (projects/elwand).
  { id: 'users', label: 'Users', icon: UserRound, kinds: ['user'] },
  {
    id: 'groups',
    label: 'Groups',
    icon: Users,
    kinds: ['group'],
  },
  {
    id: 'social-misc',
    label: 'Social-misc',
    icon: Share2,
    kinds: ['social'],
  },
  {
    id: 'social-profile',
    label: 'Social profile',
    icon: Share2,
    kinds: ['social'],
    tag: 'social-profile',
    parentId: 'social-misc',
  },
  {
    id: 'social-phone',
    label: 'Phone number',
    icon: Phone,
    kinds: ['social'],
    tag: 'phone',
    parentId: 'social-misc',
  },
  {
    id: 'social-bank',
    label: 'Bank account',
    icon: Landmark,
    kinds: ['social'],
    tag: 'bank-account',
    parentId: 'social-misc',
  },
  {
    id: 'social-company',
    label: 'Company',
    icon: Building2,
    kinds: ['social'],
    tag: 'company',
    parentId: 'social-misc',
  },
  {
    id: 'social-document',
    label: 'Document',
    icon: FileText,
    kinds: ['social'],
    tag: 'document',
    parentId: 'social-misc',
  },
  {
    id: 'social-property',
    label: 'Property',
    icon: House,
    kinds: ['social'],
    tag: 'property',
    parentId: 'social-misc',
  },
  { id: 'people', label: 'People', icon: Contact, kinds: ['person'] },
  { id: 'passwords', label: 'Passwords', icon: LockKeyhole, kinds: ['password'] },
  { id: 'hashes', label: 'Hashes', icon: Hash, kinds: ['hash'] },
  { id: 'handshakes', label: 'Handshakes', icon: Wifi, kinds: ['handshake'] },
  {
    id: 'tickets',
    label: 'Tickets',
    icon: Ticket,
    kinds: [],
    disabled: true,
    note: 'Kerberos tickets are not yet implemented in Elwand.',
  },
  { id: 'credentials', label: 'Credentials', icon: KeyRound, kinds: ['credential'] },
  { id: 'cookies', label: 'Cookies', icon: Cookie, kinds: ['cookie'] },
  { id: 'dictionaries', label: 'Dictionaries', icon: BookOpen, kinds: ['dictionary'] },
  { id: 'rules', label: 'Rules', icon: ListChecks, kinds: ['rule'] },
  { id: 'pocs', label: 'POCs', icon: FileCode2, kinds: ['poc'] },
  { id: 'navigations', label: 'Navigations', icon: Compass, kinds: ['navigation'] },
  { id: 'reports', label: 'Reports', icon: FileText, kinds: ['report'] },
];

export function groupById(id: string): InventoryGroup | undefined {
  return GROUPS.find((group) => group.id === id);
}

export function visibleGroupForKind(kind: EntityKind): InventoryGroup | undefined {
  return GROUPS.find((group) => group.kinds.includes(kind));
}

export function groupForKind(kind: EntityKind): InventoryGroup {
  return visibleGroupForKind(kind) ?? GROUPS[0];
}

export function entityByIdFrom(entities: Entity[], id: string | null | undefined) {
  if (!id) return undefined;
  return entities.find((entity) => entity.id === id);
}

export function entityChildren(entities: Entity[], id: string): Entity[] {
  return entities.filter((entity) => entity.parentId === id);
}

export function entityParent(entities: Entity[], entity: Entity): Entity | undefined {
  return entity.parentId ? entityByIdFrom(entities, entity.parentId) : undefined;
}

export function entityAncestors(entities: Entity[], id: string | null | undefined): Entity[] {
  const result: Entity[] = [];
  const seen = new Set<string>();
  let current = entityByIdFrom(entities, id);
  while (current?.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = entityByIdFrom(entities, current.parentId);
    if (!parent) break;
    result.unshift(parent);
    current = parent;
  }
  return result;
}

export function inGroup(entity: Entity, group: InventoryGroup): boolean {
  return (
    group.kinds.includes(entity.kind) &&
    (!group.tag || entity.tags.includes(group.tag))
  );
}

export function groupCount(entities: Entity[], group: InventoryGroup): number {
  if (group.id === 'domains') {
    return visibleRootDomains(entities).length;
  }
  return entities.filter((entity) => inGroup(entity, group)).length;
}

export function groupRoots(entities: Entity[], group: InventoryGroup): Entity[] {
  if (group.id === 'domains') return visibleRootDomains(entities);
  const inGroupSet = new Set(
    entities.filter((entity) => inGroup(entity, group)).map((entity) => entity.id),
  );
  return entities.filter(
    (entity) =>
      inGroup(entity, group) &&
      (!entity.parentId || !inGroupSet.has(entity.parentId)),
  );
}

export function sortEntities(entities: Entity[]): Entity[] {
  return [...entities].sort((a, b) => {
    const kindDiff = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    if (kindDiff !== 0) return kindDiff;
    return a.name.localeCompare(b.name);
  });
}
