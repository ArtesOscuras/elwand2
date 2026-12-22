import type {
  Entity,
  EntityConnection,
  EntityKind,
  GraphViewId,
  ProcessViewId,
  Report,
  TermLine,
  WorkspaceFile,
  WorkspaceId,
} from '../types';
import type { InventoryMutation, SessionMeta, SessionStats } from '../data/types';
import type { BackgroundService, RunningProcess } from '../api/services';
import type { ToolInterface } from '../api/tools';

export interface ConsoleContext {
  meta: SessionMeta;
  stats: SessionStats;
  entities: Entity[];
  reports: Report[];
  files: WorkspaceFile[];
  sessions: SessionMeta[];
  activeSessionId: string | null;
  services: BackgroundService[];
  processes: RunningProcess[];
  interfaces: ToolInterface[];
}

export interface ConsoleSuggestion {
  label: string;
  value: string;
  description?: string;
  hint?: string;
  kind: 'command' | 'subcommand' | 'arg';
  sticky?: boolean;
}

export interface ConsoleEffects {
  openWorkspace?: WorkspaceId;
  openTool?: string;
  openToolTab?: string;
  focusEntity?: string;
  focusGroup?: string;
  openReport?: string;
  openFile?: string;
  switchSession?: string;
  openGraphView?: GraphViewId;
  openProcessView?: ProcessViewId;
  editEntity?: string;
  newHash?: boolean;
  newPassword?: boolean;
  newCredential?: boolean;
  openConnection?: {
    from: string;
    to: string;
    reason: string;
    connectionId?: string;
  };
  serviceToggle?: { key: string; on: boolean; label: string };
  processStop?: { id: number; label: string };
  openFind?: boolean;
  findQuery?: string;
  openSettings?: boolean;
  confirmDelete?: {
    title: string;
    message: string;
    confirmLabel: string;
    kind: string;
    data: Record<string, unknown>;
  };
}

export interface ConsoleResult extends ConsoleEffects {
  lines: { text: string; tone: TermLine['tone'] }[];
  clear?: boolean;
  mutation?: InventoryMutation;
  remoteCommand?: string;
}

export interface CommandDef {
  name: string;
  description: string;
  group: 'elwand' | 'prototype';
  subcommands?: string[];
  argsHint?: string;
}

const VIEWS = [
  'agent',
  'session',
  'skills',
  'graph',
  'inventory',
  'files',
  'reports',
  'tools',
  'wifi',
  'traffic',
  'machine',
  'domain',
  'endpoints',
  'shell',
  'credential',
  'hash',
  'user',
  'passwords',
  'people',
  'navigation',
  'process',
  'services',
  'skills',
  'dictionary',
  'rule',
  'poc',
  'report',
  'handshake',
  'social_profile',
  'phone_number',
  'bank_account',
  'company',
  'document',
  'property',
];

export const COMMANDS: CommandDef[] = [
  { name: 'help', description: 'Show this help message', group: 'elwand' },
  { name: 'clear', description: 'Clear the console', group: 'elwand' },
  { name: 'compact', description: 'Compact the conversation context', group: 'elwand' },
  { name: 'view', description: 'Switch or list views', group: 'elwand', subcommands: ['list', ...VIEWS] },
  {
    name: 'use',
    description: 'Use a tool',
    group: 'elwand',
    subcommands: [
      'scanner',
      'port-inspector',
      'fuzzer',
      'webrecorder',
      'requests',
      'nslookup',
      'ping',
      'tcpscan',
      'udpscan',
      'bannergrab',
      'whatweb',
      'bruteforce',
      'hashcat',
      'dicma',
      'wifioperator',
    ],
  },
  {
    name: 'connect',
    description: 'Connect via FTP/SFTP/SSH/WinRM',
    group: 'elwand',
    subcommands: ['ftp', 'sftp', 'ssh', 'winrm'],
  },
  {
    name: 'start',
    description: 'Start a background service',
    group: 'elwand',
    argsHint: '<service>',
  },
  { name: 'stop', description: 'Stop running tools/services', group: 'elwand' },
  {
    name: 'delete',
    description: 'Delete stored data',
    group: 'elwand',
    subcommands: [
      'all',
      'dbs',
      'credential',
      'navigation',
      'hash',
      'handshake',
      'machine',
      'domain',
      'session',
      'user',
      'password',
      'connection',
      'shell',
      'people',
      'dictionary',
      'rule',
      'poc',
      'report',
      'social_profile',
      'phone_number',
      'bank_account',
      'company',
      'document',
      'property',
      'inventory',
      'cache',
      'wifi',
      'provider',
    ],
  },
  {
    name: 'edit',
    description: 'Edit inventory items',
    group: 'elwand',
    subcommands: [
      'social_profile',
      'phone_number',
      'bank_account',
      'company',
      'document',
      'property',
      'group',
      'people',
      'person',
      'user',
      'password',
      'passwords',
      'connection',
      'credential',
      'hash',
      'handshake',
      'dictionary',
      'rule',
      'poc',
      'navigation',
      'report',
    ],
  },
  {
    name: 'add',
    description: 'Add to inventory',
    group: 'elwand',
    subcommands: [
      'machine',
      'domain',
      'session',
      'credential',
      'user',
      'password',
      'hash',
      'people',
      'group',
      'connection',
      'social_profile',
      'phone_number',
      'bank_account',
      'company',
      'document',
      'property',
      'dictionary',
      'rule',
      'provider',
    ],
  },
  {
    name: 'link',
    description: 'Connect two inventory objects with a reason',
    group: 'elwand',
  },
  { name: 'init', description: 'Re-run initialization checks', group: 'elwand' },
  { name: 'settings', description: 'Open settings dialog', group: 'elwand' },
  {
    name: 'set',
    description: 'Adjust settings',
    group: 'elwand',
    subcommands: ['provider', 'session', 'skill'],
  },
  {
    name: 'debug',
    description: 'Debug utilities',
    group: 'elwand',
    subcommands: ['ctx_screenshot', 'rotate_opencode_headers'],
  },
  {
    name: 'queue',
    description: 'Manage the prompt queue',
    group: 'elwand',
    subcommands: ['clear', 'drop'],
  },
  { name: 'exit', description: 'Close the application', group: 'elwand' },
  { name: 'machines', description: 'List machines', group: 'prototype' },
  { name: 'domains', description: 'List domains and subdomains', group: 'prototype' },
  { name: 'endpoints', description: 'List web endpoints', group: 'prototype' },
  { name: 'reports', description: 'List reports', group: 'prototype' },
  { name: 'files', description: 'List working-directory files', group: 'prototype' },
  { name: 'cat', description: 'Print a file', group: 'prototype', argsHint: '<path>' },
  { name: 'find', description: 'Find anything or open an object view', group: 'prototype', argsHint: '[text]' },
  { name: 'sessions', description: 'List work sessions', group: 'prototype' },
];

export const SUBCOMMANDS: Record<string, string[]> = Object.fromEntries(
  COMMANDS.filter((command) => command.subcommands).map((command) => [
    command.name,
    command.subcommands ?? [],
  ]),
);

const PROVIDERS = ['opencode', 'ollama', 'custom'];
const SKILL_CATEGORIES = ['web', 'active-directory', 'cloud', 'network'];
const SKILLS_BY_CATEGORY: Record<string, string[]> = {
  web: ['web-surface', 'api-auth', 'browser', 'web-recon', 'fuzzing'],
  'active-directory': ['ad-enum', 'kerberoast', 'bloodhound'],
  cloud: ['aws-enum', 'azure-enum', 'gcp-enum'],
  network: ['nmap', 'smb', 'dns', 'tls'],
};
const WORKSPACES: WorkspaceId[] = [
  'sessions',
  'agent',
  'skills',
  'graph',
  'inventory',
  'files',
  'reports',
  'tools',
  'wifi',
  'traffic',
  'shells',
];

const KIND_ALIAS: Record<string, EntityKind[]> = {
  machine: ['machine'],
  domain: ['domain', 'subdomain'],
  shell: ['shell'],
  credential: ['credential'],
  hash: ['hash'],
  user: ['user'],
  passwords: ['password'],
  people: ['person'],
  navigation: ['navigation'],
  dictionary: ['dictionary'],
  rule: ['rule'],
  poc: ['poc'],
  report: ['report'],
  handshake: ['handshake'],
  endpoint: ['endpoint'],
};

const VIEW_GROUPS: Record<string, string> = {
  machine: 'hosts',
  domain: 'domains',
  user: 'users',
  password: 'passwords',
  passwords: 'passwords',
  people: 'people',
  credential: 'credentials',
  hash: 'hashes',
  handshake: 'handshakes',
  dictionary: 'dictionaries',
  rule: 'rules',
  poc: 'pocs',
  navigation: 'navigations',
};

const SOCIAL_VIEWS: Record<
  string,
  { group: string; tag: string; label: string }
> = {
  social_profile: {
    group: 'social-profile',
    tag: 'social-profile',
    label: 'social profiles',
  },
  phone_number: {
    group: 'social-phone',
    tag: 'phone',
    label: 'phone numbers',
  },
  bank_account: {
    group: 'social-bank',
    tag: 'bank-account',
    label: 'bank accounts',
  },
  company: { group: 'social-company', tag: 'company', label: 'companies' },
  document: { group: 'social-document', tag: 'document', label: 'documents' },
  property: { group: 'social-property', tag: 'property', label: 'properties' },
};

const GRAPH_VIEWS: Record<string, { view: GraphViewId; label: string }> = {
  network: { view: 'network', label: 'network' },
  social: { view: 'social', label: 'social' },
  active_directory: { view: 'active-directory', label: 'active directory' },
};

const FREE_TEXT_ADD_SUBS = new Set([
  'people',
  'person',
  'social_profile',
  'phone_number',
  'bank_account',
  'company',
  'document',
  'property',
  'session',
]);

const FREE_TEXT_DELETE_SUBS = new Set([
  'social_profile',
  'phone_number',
  'bank_account',
  'company',
  'document',
  'property',
]);

const FREE_TEXT_EDIT_SUBS = new Set([
  'social_profile',
  'phone_number',
  'bank_account',
  'company',
  'document',
  'property',
  'group',
  'people',
  'person',
  'user',
  'password',
  'passwords',
  'machine',
  'domain',
  'credential',
  'hash',
  'handshake',
  'dictionary',
  'rule',
  'poc',
  'navigation',
  'report',
]);

const SOCIAL_ADD_TARGETS: Record<
  string,
  { objectClass: string; field: string }
> = {
  social_profile: { objectClass: 'social-profile', field: 'url' },
  phone_number: { objectClass: 'phone', field: 'number' },
  bank_account: { objectClass: 'bank-account', field: 'iban' },
  company: { objectClass: 'company', field: 'company_name' },
  document: { objectClass: 'document', field: 'filename' },
  property: { objectClass: 'property', field: 'address' },
};

function socialViewFor(value: string) {
  return SOCIAL_VIEWS[value] ?? SOCIAL_VIEWS[value.replace(/-/g, '_')];
}

function processDisplayName(name: string): string {
  const text = name.toLowerCase();
  if (text.includes('active scan') || text.includes('scanner')) return 'Scanner';
  if (text.includes('tcp scan')) return 'TCP scan';
  if (text.includes('udp scan')) return 'UDP scan';
  if (text.includes('host identify')) return 'Host identify';
  if (text.includes('port inspector')) return 'Port inspector';
  if (text.includes('banner grab')) return 'Banner grab';
  if (text.includes('whatweb')) return 'WhatWeb';
  if (text.includes('nslookup')) return 'Nslookup';
  if (text.includes('ping')) return 'Ping';
  if (text.includes('dicma')) return 'DICMA';
  if (text.includes('fuzz')) return 'Fuzzer';
  if (text.includes('hashcat')) return 'Hashcat';
  if (text.includes('webrecorder') || text.includes('recorder')) return 'Webrecorder';
  if (text.includes('bruteforce') || text.includes('brute')) return 'Bruteforce';
  if (text.includes('browser')) return 'Browser';
  return name;
}

const PROCESS_TOKENS: Record<string, string> = {
  Scanner: 'scanner',
  'TCP scan': 'tcpscan',
  'UDP scan': 'udpscan',
  'Port inspector': 'port-inspector',
  'Banner grab': 'bannergrab',
  WhatWeb: 'whatweb',
  Ping: 'ping',
  Nslookup: 'nslookup',
  'Host identify': 'host-identify',
  DICMA: 'dicma',
  Fuzzer: 'fuzzer',
  Hashcat: 'hashcat',
  Webrecorder: 'webrecorder',
  Bruteforce: 'bruteforce',
  Browser: 'browser',
};

function processToken(process: RunningProcess): string {
  const label = processDisplayName(process.name);
  const known = PROCESS_TOKENS[label];
  if (known) return known;
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'process';
}

function serviceToken(service: BackgroundService): string {
  if (service.key === 'mdns') return 'mdns-listener';
  if (service.key === 'revershell') return 'revshell-listener';
  if (service.key.startsWith('wifi:')) {
    return `monitor-${service.key.split(':', 2)[1]}`;
  }
  return service.key;
}

function socialItems(ctx: ConsoleContext, tag: string): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => entity.kind === 'social' && entity.tags.includes(tag))
    .map((entity) => entityArg(entity, 'social'));
}

function entityValue(entity: Entity): string {
  return entity.id;
}

function entityLabel(entity: Entity): string {
  return `${entity.name} · ${entity.kind}`;
}

function entityMatches(entity: Entity, value: string): boolean {
  const needle = value.toLowerCase();
  return (
    entity.id.toLowerCase() === needle ||
    entity.name.toLowerCase() === needle ||
    entity.subtitle.toLowerCase().includes(needle) ||
    entity.props.some((prop) => prop.value.toLowerCase() === needle)
  );
}

function findEntity(ctx: ConsoleContext, value: string): Entity | undefined {
  return (
    ctx.entities.find((entity) => entity.id === value) ??
    ctx.entities.find((entity) => entityMatches(entity, value)) ??
    ctx.entities.find((entity) => entity.name.toLowerCase().includes(value.toLowerCase()))
  );
}

function findExactEntity(ctx: ConsoleContext, value: string): Entity | undefined {
  return (
    ctx.entities.find((entity) => entity.id === value) ??
    ctx.entities.find(
      (entity) => entity.name.toLowerCase() === value.toLowerCase(),
    )
  );
}

function findConnectionBetween(
  ctx: ConsoleContext,
  from: Entity,
  to: Entity,
  reason: string,
): EntityConnection | undefined {
  const candidates = [
    ...(from.connections ?? []).filter(
      (connection) => connection.id === to.id,
    ),
    ...(to.connections ?? []).filter(
      (connection) => connection.id === from.id,
    ),
  ];
  return (
    candidates.find((connection) => connection.reason === reason) ??
    candidates.find(
      (connection) =>
        connection.reason.toLowerCase() === reason.toLowerCase(),
    )
  );
}

function connectionItems(
  ctx: ConsoleContext,
  firstValue: string,
  secondValue: string,
): ConsoleSuggestion[] {
  const first = findExactEntity(ctx, firstValue);
  const second = findExactEntity(ctx, secondValue);
  if (!first || !second) return [];
  const seen = new Set<string>();
  const items: ConsoleSuggestion[] = [];
  const add = (connection: EntityConnection, source: Entity) => {
    const key =
      connection.connectionId ||
      `${source.id}|${connection.id}|${connection.reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(arg(connection.reason, connection.reason, ''));
  };
  for (const connection of first.connections ?? []) {
    if (connection.id === second.id) add(connection, first);
  }
  for (const connection of second.connections ?? []) {
    if (connection.id === first.id) add(connection, second);
  }
  return items.sort((left, right) => left.label.localeCompare(right.label));
}

function connectionCommandArgs(ctx: ConsoleContext, words: string[]) {
  return {
    from: findExactEntity(ctx, words[2] || ''),
    to: findExactEntity(ctx, words[3] || ''),
    reason: words.slice(4).join(' ').trim(),
  };
}

function findReport(ctx: ConsoleContext, value: string): Report | undefined {
  return (
    ctx.reports.find((report) => report.id === value) ??
    ctx.reports.find((report) => report.title.toLowerCase().includes(value.toLowerCase()))
  );
}

function findFile(ctx: ConsoleContext, value: string): WorkspaceFile | undefined {
  return (
    ctx.files.find((file) => file.path === value) ??
    ctx.files.find((file) => file.name.toLowerCase() === value.toLowerCase()) ??
    ctx.files.find((file) => file.path.toLowerCase().includes(value.toLowerCase()))
  );
}

function arg(
  label: string,
  value: string,
  description: string,
  hint?: string,
): ConsoleSuggestion {
  return { label, value, description, hint, kind: 'arg' };
}

function hintSuggestion(label: string, description: string): ConsoleSuggestion {
  return {
    label,
    value: '',
    description,
    kind: 'arg',
    sticky: label.startsWith('<'),
  };
}

function entityArg(entity: Entity, description = entity.kind): ConsoleSuggestion {
  return arg(`${entity.name}  ${entity.subtitle}`, entity.name, description, entity.id);
}

function linkEntityItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return [...ctx.entities]
    .filter((entity) => entity.kind !== 'directory' && entity.kind !== 'endpoint')
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entity) => arg(entity.name, entity.name, ''));
}

function machineIp(entity: Entity): string {
  return entity.props.find((prop) => prop.label === 'IP')?.value ?? entity.name;
}

function machineId(entity: Entity): string {
  return entity.props.find((prop) => prop.label === 'Machine ID')?.value ?? '';
}

function machineNumber(entity: Entity): number {
  const value = Number(machineId(entity));
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function machineArg(entity: Entity): ConsoleSuggestion {
  const ip = machineIp(entity);
  return arg(ip, ip, 'machine');
}

function machineItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => entity.kind === 'machine')
    .sort((left, right) => machineNumber(left) - machineNumber(right))
    .map(machineArg);
}

function domainItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const seen = new Set<string>();
  const items: ConsoleSuggestion[] = [];
  for (const entity of ctx.entities) {
    if (entity.kind !== 'domain' && entity.kind !== 'subdomain') continue;
    if (!entity.name || entity.name === '[self]') continue;
    if (seen.has(entity.name)) continue;
    seen.add(entity.name);
    items.push(arg(entity.name, entity.name, 'domain'));
  }
  return items;
}

function targetItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return [...domainItems(ctx), ...machineItems(ctx)];
}

function scannerTargetItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const items: ConsoleSuggestion[] = [
    arg('stop', 'stop', ''),
    ...machineItems(ctx),
    ...ctx.interfaces.map((iface) => arg(iface.name, iface.name, '')),
  ];
  return items;
}

function kindItems(ctx: ConsoleContext, ...kinds: EntityKind[]): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => kinds.includes(entity.kind))
    .map((entity) => entityArg(entity));
}

function fileItems(ctx: ConsoleContext, prefix?: string): ConsoleSuggestion[] {
  return ctx.files
    .filter((file) => !prefix || file.path.startsWith(prefix))
    .map((file) => arg(file.path, file.path, file.kind, file.size));
}

function reportItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return ctx.reports.map((report) =>
    arg(report.id, report.id, 'report', report.title),
  );
}

function dictionaryItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const entities = kindItems(ctx, 'dictionary');
  if (entities.length) return entities;
  return fileItems(ctx, 'dictionaries/');
}

function ruleItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const entities = kindItems(ctx, 'rule');
  if (entities.length) return entities;
  return fileItems(ctx, 'rules/');
}

function pocItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const entities = kindItems(ctx, 'poc');
  if (entities.length) return entities;
  return fileItems(ctx, 'pocs/');
}

function navigationItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const entities = kindItems(ctx, 'navigation');
  if (entities.length) return entities;
  return fileItems(ctx, 'navigations/');
}

function shellItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return kindItems(ctx, 'shell');
}

function handshakeItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return kindItems(ctx, 'handshake');
}

function credentialItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => entity.kind === 'credential')
    .map((entity) => arg(entity.name, entity.name, 'credential'));
}

function userItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return kindItems(ctx, 'user');
}

function peopleItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return kindItems(ctx, 'person');
}

function passwordItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return kindItems(ctx, 'password');
}

function hashItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => entity.kind === 'hash')
    .map((entity) =>
      arg(`${entity.id}  ${entity.name}`, entity.name, 'hash', entity.subtitle),
    );
}

function providerItems(): ConsoleSuggestion[] {
  return PROVIDERS.map((value) => arg(value, value, 'provider'));
}

function sessionItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  const items = ctx.sessions.length ? ctx.sessions : [ctx.meta];
  return items.map((session) =>
    arg(
      `${session.name}  ${session.id}`,
      session.name,
      session.id === ctx.activeSessionId ? 'active session' : 'session',
      session.id,
    ),
  );
}

function findSession(ctx: ConsoleContext, value: string): SessionMeta | undefined {
  const needle = value.trim().toLowerCase();
  if (!needle) return undefined;
  return (
    ctx.sessions.find((session) => session.id.toLowerCase() === needle) ??
    ctx.sessions.find((session) => session.name.toLowerCase() === needle) ??
    ctx.sessions.find((session) => session.name.toLowerCase().includes(needle))
  );
}

function sessionListResult(ctx: ConsoleContext): ConsoleResult {
  const items = ctx.sessions.length ? ctx.sessions : [ctx.meta];
  return {
    lines: [
      line(`${items.length} session${items.length === 1 ? '' : 's'}`, 'cmd'),
      ...items.map((session) =>
        line(
          `  ${session.id === ctx.activeSessionId ? '*' : ' '} ${session.name.padEnd(24)} ${session.updated || '—'}  ${session.id}`,
        ),
      ),
    ],
  };
}

function skillCategoryItems(): ConsoleSuggestion[] {
  return SKILL_CATEGORIES.map((value) => arg(value, value, 'skill category'));
}

function skillItems(category: string): ConsoleSuggestion[] {
  return (SKILLS_BY_CATEGORY[category] ?? []).map((value) =>
    arg(value, value, `${category} skill`),
  );
}

function workspaceItems(): ConsoleSuggestion[] {
  return WORKSPACES.map((value) => arg(value, value, 'workspace'));
}

function findMachine(ctx: ConsoleContext, value: string): Entity | undefined {
  return ctx.entities.find(
    (entity) =>
      entity.kind === 'machine' &&
      (entity.name === value ||
        entity.id === value ||
        machineIp(entity) === value ||
        entity.props.some((prop) => prop.value === value)),
  );
}

function portItems(ctx: ConsoleContext, target: string): ConsoleSuggestion[] {
  const machine = findMachine(ctx, target);
  const items: ConsoleSuggestion[] = [];
  if (machine) {
    const services = ctx.entities.filter(
      (entity) => entity.kind === 'service' && entity.parentId === machine.id,
    );
    for (const service of services) {
      const port = service.props.find((prop) => prop.label === 'Port')?.value;
      if (port) {
        items.push(
          arg(port, port.replace(/\/.*$/, ''), 'port', service.name),
        );
      }
    }
  }
  items.push(hintSuggestion('<port>', 'port'));
  return items;
}

function hashTypeItems(): ConsoleSuggestion[] {
  return [
    arg('1000  NTLM', '1000', 'hashcat mode'),
    arg('0  MD5', '0', 'hashcat mode'),
    arg('100  SHA1', '100', 'hashcat mode'),
    arg('1800  sha512crypt', '1800', 'hashcat mode'),
    arg('13100  Kerberoast TGS', '13100', 'hashcat mode'),
    arg('18200  AS-REP', '18200', 'hashcat mode'),
    arg('22000  WPA-PBKDF2-PMKID', '22000', 'hashcat mode'),
    arg('3200  bcrypt', '3200', 'hashcat mode'),
    arg('5600  NetNTLMv2', '5600', 'hashcat mode'),
  ];
}

function hashItemsOrHint(ctx: ConsoleContext): ConsoleSuggestion[] {
  const items = hashItems(ctx);
  return items.length ? items : [hintSuggestion('<hash>', 'hash')];
}

function hashValueItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return ctx.entities
    .filter((entity) => entity.kind === 'hash')
    .map((entity) => {
      const hashValue =
        entity.props.find((prop) => prop.label === 'Hash')?.value ||
        entity.name;
      const hashType =
        entity.props.find((prop) => prop.label === 'Type')?.value || 'hash';
      return arg(
        hashValue.slice(0, 20),
        hashValue,
        hashType,
        entity.subtitle,
      );
    });
}

function userListItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return [
    arg('users', 'users', 'user list'),
    arg('people-dicma', 'people-dicma', 'user list'),
    ...dictionaryItems(ctx),
  ];
}

function passwordListItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return [arg('passwords', 'passwords', 'password list'), ...dictionaryItems(ctx)];
}

function dicmaPasswordItems(ctx: ConsoleContext): ConsoleSuggestion[] {
  return [
    hintSuggestion('<word>', 'password'),
    arg('all-passwords', 'all-passwords', 'DICMA'),
    arg('all-interests', 'all-interests', 'DICMA'),
    arg('all', 'all', 'DICMA'),
    ...passwordItems(ctx),
    ...peopleItems(ctx),
  ];
}

function dicmaArg3(ctx: ConsoleContext, args: string[]): ConsoleSuggestion[] {
  const mode = (args[0] ?? '').toLowerCase();
  if (mode === 'users') return peopleItems(ctx);
  if (mode === 'related') {
    return [hintSuggestion('<custom_word>', 'word'), ...peopleItems(ctx)];
  }
  if (mode === 'passwords') return dicmaPasswordItems(ctx);
  if (mode === 'rules') return dictionaryItems(ctx);
  return [];
}

function dicmaArg4(args: string[]): ConsoleSuggestion[] {
  const mode = (args[0] ?? '').toLowerCase();
  if (mode === 'users') return [hintSuggestion('<output_name.txt>', 'output file')];
  if (mode === 'related') {
    return [hintSuggestion('<examp 30,10,2>', 'DICMA example')];
  }
  if (mode === 'passwords' || mode === 'rules') {
    return ['light', 'normal', 'full'].map((value) =>
      arg(value, value, 'DICMA depth'),
    );
  }
  return [];
}

function dicmaArg5(args: string[]): ConsoleSuggestion[] {
  const mode = (args[0] ?? '').toLowerCase();
  if (mode === 'users') return [];
  if (mode === 'rules') return [hintSuggestion('<output_name.rule>', 'output file')];
  return [hintSuggestion('<output_name.txt>', 'output file')];
}

function bruteforceArg4(ctx: ConsoleContext, args: string[]): ConsoleSuggestion[] {
  const proto = (args[0] ?? '').toLowerCase();
  if (proto === 'kerberos') {
    return [
      arg('user-enum', 'user-enum', 'kerberos mode'),
      arg('brute-pwd', 'brute-pwd', 'kerberos mode'),
    ];
  }
  return userListItems(ctx);
}

function bruteforceArg5(ctx: ConsoleContext, args: string[]): ConsoleSuggestion[] {
  const proto = (args[0] ?? '').toLowerCase();
  if (proto === 'kerberos') return userListItems(ctx);
  return passwordListItems(ctx);
}

function bruteforceArg6(ctx: ConsoleContext, args: string[]): ConsoleSuggestion[] {
  const mode = (args[2] ?? '').toLowerCase();
  if (mode === 'brute-pwd') return passwordListItems(ctx);
  return [hintSuggestion('<threads>', 'threads')];
}

function bruteforceArg7(): ConsoleSuggestion[] {
  return [hintSuggestion('<threads>', 'threads')];
}

function fuzzerPortItems(ctx: ConsoleContext, args: string[]): ConsoleSuggestion[] {
  const method = (args[0] ?? '').toLowerCase();
  if (method !== 'dir') return [];
  return portItems(ctx, args[1] ?? '');
}

function webrecorderPortItems(
  ctx: ConsoleContext,
  args: string[],
): ConsoleSuggestion[] {
  return portItems(ctx, args[0] ?? '');
}

function withStop(
  items: (ctx: ConsoleContext) => ConsoleSuggestion[],
): (ctx: ConsoleContext) => ConsoleSuggestion[] {
  return (ctx) => [...items(ctx), arg('stop', 'stop', 'stop current tool')];
}

interface ArgProviderDef {
  items: (ctx: ConsoleContext, args: string[]) => ConsoleSuggestion[];
  contains?: boolean;
}

const ARG_PROVIDERS: Record<string, ArgProviderDef> = {
  // view
  'view graph:2': {
    items: () =>
      [
        arg('network', 'network', 'network graph'),
        arg('social', 'social', 'social graph'),
        arg('active_directory', 'active_directory', 'active directory graph'),
      ],
  },
  'view social_profile:2': {
    items: (ctx) => socialItems(ctx, 'social-profile'),
  },
  'view phone_number:2': { items: (ctx) => socialItems(ctx, 'phone') },
  'view bank_account:2': { items: (ctx) => socialItems(ctx, 'bank-account') },
  'view company:2': { items: (ctx) => socialItems(ctx, 'company') },
  'view document:2': { items: (ctx) => socialItems(ctx, 'document') },
  'view property:2': { items: (ctx) => socialItems(ctx, 'property') },
  'view machine:2': { items: (ctx) => machineItems(ctx) },
  'view domain:2': { items: (ctx) => domainItems(ctx) },
  'view endpoints:2': { items: (ctx) => domainItems(ctx) },
  'view shell:2': { items: (ctx) => shellItems(ctx) },
  'view credential:2': { items: (ctx) => credentialItems(ctx) },
  'view passwords:2': { items: (ctx) => passwordItems(ctx) },
  'view user:2': { items: (ctx) => userItems(ctx) },
  'view hash:2': { items: (ctx) => hashValueItems(ctx) },
  'view navigation:2': { items: (ctx) => navigationItems(ctx) },
  'view people:2': { items: (ctx) => peopleItems(ctx) },
  'view dictionary:2': { items: (ctx) => dictionaryItems(ctx) },
  'view rule:2': { items: (ctx) => ruleItems(ctx) },
  'view poc:2': { items: (ctx) => pocItems(ctx) },
  'view report:2': { items: (ctx) => reportItems(ctx) },
  'view session:2': { items: (ctx) => sessionItems(ctx) },
  'view handshake:2': { items: (ctx) => handshakeItems(ctx) },
  'view wifi:2': { items: () => [] },
  // delete
  'delete credential:2': { items: (ctx) => [arg('all', 'all', 'all credentials'), ...credentialItems(ctx)] },
  'delete navigation:2': { items: (ctx) => [arg('all', 'all', 'all navigations'), ...navigationItems(ctx)] },
  'delete hash:2': { items: (ctx) => [arg('all', 'all', 'all hashes'), ...hashValueItems(ctx)] },
  'delete handshake:2': { items: (ctx) => [arg('all', 'all', 'all handshakes'), ...handshakeItems(ctx)] },
  'delete machine:2': { items: (ctx) => [arg('all', 'all', 'all machines'), ...machineItems(ctx)] },
  'delete domain:2': { items: (ctx) => [arg('all', 'all', 'all domains'), ...domainItems(ctx)] },
  'delete session:2': { items: (ctx) => sessionItems(ctx) },
  'delete user:2': { items: (ctx) => [arg('all', 'all', 'all users'), ...userItems(ctx)] },
  'delete password:2': { items: (ctx) => [arg('all', 'all', 'all passwords'), ...passwordItems(ctx)] },
  'delete shell:2': { items: (ctx) => [arg('all', 'all', 'all shells'), ...shellItems(ctx)] },
  'delete people:2': { items: (ctx) => [arg('all', 'all', 'all people'), ...peopleItems(ctx)] },
  'delete social_profile:2': {
    items: (ctx) => [
      arg('all', 'all', 'all social profiles'),
      ...socialItems(ctx, 'social-profile'),
    ],
  },
  'delete phone_number:2': {
    items: (ctx) => [
      arg('all', 'all', 'all phone numbers'),
      ...socialItems(ctx, 'phone'),
    ],
  },
  'delete bank_account:2': {
    items: (ctx) => [
      arg('all', 'all', 'all bank accounts'),
      ...socialItems(ctx, 'bank-account'),
    ],
  },
  'delete company:2': {
    items: (ctx) => [
      arg('all', 'all', 'all companies'),
      ...socialItems(ctx, 'company'),
    ],
  },
  'delete document:2': {
    items: (ctx) => [
      arg('all', 'all', 'all documents'),
      ...socialItems(ctx, 'document'),
    ],
  },
  'delete property:2': {
    items: (ctx) => [
      arg('all', 'all', 'all properties'),
      ...socialItems(ctx, 'property'),
    ],
  },
  'delete dictionary:2': { items: (ctx) => [arg('all', 'all', 'all session dictionaries'), ...dictionaryItems(ctx)] },
  'delete rule:2': { items: (ctx) => [arg('all', 'all', 'all session rules'), ...ruleItems(ctx)] },
  'delete poc:2': { items: (ctx) => [arg('all', 'all', 'all POCs'), ...pocItems(ctx)] },
  'delete report:2': { items: (ctx) => [arg('all', 'all', 'all reports'), ...reportItems(ctx)] },
  'delete provider:2': { items: () => providerItems() },
  // edit
  'edit hash:2': { items: (ctx) => hashValueItems(ctx) },
  'edit poc:2': { items: (ctx) => pocItems(ctx) },
  'edit report:2': { items: (ctx) => reportItems(ctx) },
  'edit user:2': { items: (ctx) => userItems(ctx) },
  'edit credential:2': { items: (ctx) => credentialItems(ctx) },
  'edit people:2': { items: (ctx) => peopleItems(ctx) },
  'edit person:2': { items: (ctx) => peopleItems(ctx) },
  'edit password:2': { items: (ctx) => passwordItems(ctx) },
  'edit passwords:2': { items: (ctx) => passwordItems(ctx) },
  'edit group:2': { items: (ctx) => kindItems(ctx, 'group') },
  'edit handshake:2': { items: (ctx) => handshakeItems(ctx) },
  'edit dictionary:2': { items: (ctx) => dictionaryItems(ctx) },
  'edit rule:2': { items: (ctx) => ruleItems(ctx) },
  'edit navigation:2': { items: (ctx) => navigationItems(ctx) },
  'edit social_profile:2': {
    items: (ctx) => socialItems(ctx, 'social-profile'),
  },
  'edit phone_number:2': { items: (ctx) => socialItems(ctx, 'phone') },
  'edit bank_account:2': { items: (ctx) => socialItems(ctx, 'bank-account') },
  'edit company:2': { items: (ctx) => socialItems(ctx, 'company') },
  'edit document:2': { items: (ctx) => socialItems(ctx, 'document') },
  'edit property:2': { items: (ctx) => socialItems(ctx, 'property') },
  // add
  'add social_profile:2': {
    items: () => [hintSuggestion('<username>', 'profile URL or username')],
  },
  'add phone_number:2': {
    items: () => [hintSuggestion('<number>', 'phone number')],
  },
  'add bank_account:2': {
    items: () => [hintSuggestion('<iban_or_address>', 'IBAN or wallet address')],
  },
  'add company:2': {
    items: () => [hintSuggestion('<company_name>', 'company name')],
  },
  'add document:2': {
    items: () => [hintSuggestion('<filename>', 'document filename')],
  },
  'add property:2': {
    items: () => [hintSuggestion('<address>', 'postal address')],
  },
  'add machine:2': { items: () => [hintSuggestion('<ip>', 'ip address')] },
  'add domain:2': { items: () => [hintSuggestion('<domain>', 'domain')] },
  'add credential:2': { items: (ctx) => userItems(ctx) },
  'add credential:3': { items: (ctx) => passwordItems(ctx) },
  'add user:2': { items: () => [hintSuggestion('<username>', 'username')] },
  'add people:2': { items: () => [hintSuggestion('<person>', 'person name')] },
  'add person:2': { items: () => [hintSuggestion('<person>', 'person name')] },
  'add session:2': {
    items: () => [hintSuggestion('<session name>', 'session name')],
  },
  'add password:2': { items: () => [hintSuggestion('<password>', 'password')] },
  'add hash:2': { items: () => hashTypeItems(), contains: true },
  'add hash:3': { items: () => [hintSuggestion('<hash>', 'hash value')] },
  'add provider:2': { items: () => providerItems() },
  // connect
  'connect ftp:2': { items: (ctx) => machineItems(ctx) },
  'connect sftp:2': { items: (ctx) => machineItems(ctx) },
  'connect ssh:2': { items: (ctx) => machineItems(ctx) },
  'connect winrm:2': { items: (ctx) => machineItems(ctx) },
  'connect ftp:3': { items: (ctx) => credentialItems(ctx) },
  'connect sftp:3': { items: (ctx) => credentialItems(ctx) },
  'connect ssh:3': { items: (ctx) => credentialItems(ctx) },
  'connect winrm:3': { items: (ctx) => credentialItems(ctx) },
  // set
  'set provider:2': { items: () => providerItems() },
  'set session:2': { items: (ctx) => sessionItems(ctx) },
  'set skill:2': { items: () => skillCategoryItems() },
  'set skill:3': {
    items: (_ctx, args) => skillItems((args[0] ?? '').toLowerCase()),
    contains: true,
  },
  // use
  'use scanner:2': { items: (ctx) => scannerTargetItems(ctx) },
  'use port-inspector:2': { items: withStop((ctx) => machineItems(ctx)) },
  'use port-inspector:3': {
    items: (ctx, args) => portItems(ctx, args[0] ?? ''),
  },
  'use fuzzer:2': {
    items: () => [
      arg('dir', 'dir', 'fuzzer method'),
      arg('vhost', 'vhost', 'fuzzer method'),
      arg('dns', 'dns', 'fuzzer method'),
    ],
  },
  'use fuzzer:3': { items: (ctx) => targetItems(ctx) },
  'use fuzzer:4': { items: (ctx) => dictionaryItems(ctx) },
  'use fuzzer:5': { items: fuzzerPortItems },
  'use webrecorder:2': { items: (ctx) => targetItems(ctx) },
  'use webrecorder:3': { items: webrecorderPortItems },
  'use webrecorder:4': {
    items: () => [
      arg('http', 'http', 'scheme'),
      arg('https', 'https', 'scheme'),
    ],
  },
  'use nslookup:2': { items: (ctx) => targetItems(ctx) },
  'use ping:2': { items: (ctx) => targetItems(ctx) },
  'use tcpscan:2': { items: withStop((ctx) => targetItems(ctx)) },
  'use udpscan:2': { items: withStop((ctx) => targetItems(ctx)) },
  'use whatweb:2': { items: withStop((ctx) => targetItems(ctx)) },
  'use whatweb:3': { items: (ctx, args) => portItems(ctx, args[0] ?? '') },
  'use bannergrab:2': { items: withStop((ctx) => targetItems(ctx)) },
  'use bannergrab:3': {
    items: (ctx, args) => portItems(ctx, args[0] ?? ''),
  },
  'use bruteforce:2': {
    items: () =>
      [
        'ftp',
        'ssh',
        'smb',
        'kerberos',
        'rdp',
        'ldap',
        'mssql',
        'mysql',
        'pgsql',
      ].map((value) => arg(value, value, 'protocol')),
  },
  'use bruteforce:3': { items: (ctx) => targetItems(ctx) },
  'use bruteforce:4': { items: bruteforceArg4 },
  'use bruteforce:5': { items: bruteforceArg5 },
  'use bruteforce:6': { items: bruteforceArg6 },
  'use bruteforce:7': { items: () => bruteforceArg7() },
  'use hashcat:2': { items: (ctx) => hashItemsOrHint(ctx) },
  'use hashcat:3': { items: (ctx) => dictionaryItems(ctx) },
  'use dicma:2': {
    items: () => [
      arg('users', 'users', 'DICMA mode'),
      arg('related', 'related', 'DICMA mode'),
      arg('passwords', 'passwords', 'DICMA mode'),
      arg('rules', 'rules', 'DICMA mode'),
    ],
  },
  'use dicma:3': { items: dicmaArg3, contains: true },
  'use dicma:4': { items: (_ctx, args) => dicmaArg4(args), contains: true },
  'use dicma:5': { items: (_ctx, args) => dicmaArg5(args), contains: true },
};

const COMMAND_ARG_PROVIDERS: Record<string, ArgProviderDef> = {
  link: { items: (ctx) => linkEntityItems(ctx) },
  open: { items: () => workspaceItems() },
  cat: { items: (ctx) => fileItems(ctx) },
};

function matchesWord(needle: string, word: string): boolean {
  if (word.startsWith(needle)) return true;
  if (word.startsWith('#') && word.slice(1).startsWith(needle)) return true;
  return false;
}

function filterProvider(
  items: ConsoleSuggestion[],
  prefix: string,
  contains = false,
): ConsoleSuggestion[] {
  const needle = prefix.toLowerCase();
  if (!needle) return items.slice(0, 20);
  const sticky: ConsoleSuggestion[] = [];
  const starts: ConsoleSuggestion[] = [];
  const includes: ConsoleSuggestion[] = [];
  for (const item of items) {
    if (item.sticky) {
      sticky.push(item);
      continue;
    }
    const label = item.label.toLowerCase();
    const value = item.value.toLowerCase();
    if (contains) {
      if (label.includes(needle) || value.includes(needle)) includes.push(item);
      continue;
    }
    const isPrefix =
      value.startsWith(needle) ||
      label.startsWith(needle) ||
      label.split(/\s+/).some((word) => matchesWord(needle, word));
    if (isPrefix) starts.push(item);
    else if (label.includes(needle) || value.includes(needle)) includes.push(item);
  }
  return [...sticky, ...starts, ...includes].slice(0, 20);
}

interface ConsoleToken {
  value: string;
  start: number;
  end: number;
  quoted: boolean;
  closed: boolean;
}

function scanConsoleTokens(input: string): ConsoleToken[] {
  const tokens: ConsoleToken[] = [];
  let index = 0;
  while (index < input.length) {
    while (index < input.length && /\s/.test(input[index])) index += 1;
    if (index >= input.length) break;
    const start = index;
    let value = '';
    let quoted = false;
    let closed = false;
    let inQuotes = false;
    while (index < input.length) {
      const char = input[index];
      if (inQuotes) {
        if (char === '\\' && index + 1 < input.length) {
          value += input[index + 1];
          index += 2;
          continue;
        }
        if (char === '"') {
          inQuotes = false;
          closed = true;
          index += 1;
          continue;
        }
        value += char;
        index += 1;
        continue;
      }
      if (char === '"') {
        inQuotes = true;
        quoted = true;
        index += 1;
        continue;
      }
      if (/\s/.test(char)) break;
      value += char;
      index += 1;
    }
    tokens.push({ value, start, end: index, quoted, closed });
  }
  return tokens;
}

function tokenizeConsole(input: string): string[] {
  return scanConsoleTokens(input).map((token) => token.value);
}

export function getSuggestions(
  input: string,
  ctx: ConsoleContext,
): { suggestions: ConsoleSuggestion[]; start: number; end: number; context: string } {
  const endsWithSpace = /\s$/.test(input);
  const tokens = scanConsoleTokens(input);
  const completed = (endsWithSpace ? tokens : tokens.slice(0, -1)).map(
    (token) => token.value,
  );
  const current = endsWithSpace ? '' : tokens[tokens.length - 1]?.value ?? '';
  const start = endsWithSpace
    ? input.length
    : tokens[tokens.length - 1]?.start ?? input.length;
  const end = input.length;

  if (!completed.length) {
    const suggestions = COMMANDS.map<ConsoleSuggestion>((command) => ({
      label: command.name,
      value: command.name,
      description: command.description,
      hint: command.subcommands?.length
        ? `${command.subcommands.length} subcommands`
        : command.argsHint,
      kind: 'command',
    }));
    return {
      suggestions: filterProvider(suggestions, current),
      start,
      end,
      context: 'command',
    };
  }

  const command = completed[0].toLowerCase();
  if (command === 'start' && completed.length === 1) {
    const items = ctx.services.map<ConsoleSuggestion>((service) => ({
      label: serviceToken(service),
      value: serviceToken(service),
      description: service.name,
      hint: service.on ? 'running' : service.available ? 'available' : 'unavailable',
      kind: 'subcommand',
    }));
    return {
      suggestions: filterProvider(items, current),
      start,
      end,
      context: 'START · ARG 1',
    };
  }
  if (command === 'stop' && completed.length === 1) {
    const seen = new Set<string>();
    const processItems = ctx.processes.flatMap<ConsoleSuggestion>((process) => {
      const token = processToken(process);
      if (seen.has(token)) return [];
      seen.add(token);
      return [
        {
          label: token,
          value: token,
          description: `${processDisplayName(process.name)} · ${process.detail}`,
          hint: 'process',
          kind: 'subcommand',
        },
      ];
    });
    const serviceItems = ctx.services
      .filter((service) => service.on)
      .map<ConsoleSuggestion>((service) => ({
        label: serviceToken(service),
        value: serviceToken(service),
        description: service.name,
        hint: 'service',
        kind: 'subcommand',
      }));
    return {
      suggestions: filterProvider([...processItems, ...serviceItems], current),
      start,
      end,
      context: 'STOP · ARG 1',
    };
  }
  if (
    command === 'add' &&
    completed.length >= 2 &&
    completed[1].toLowerCase() === 'connection'
  ) {
    if (endsWithSpace && completed.length > 4) {
      return {
        suggestions: [],
        start,
        end,
        context: 'ADD CONNECTION · ARG 3',
      };
    }
    if (completed.length === 2) {
      return {
        suggestions: filterProvider(linkEntityItems(ctx), current),
        start,
        end,
        context: 'ADD CONNECTION · ARG 1',
      };
    }
    if (completed.length === 3) {
      const first = findExactEntity(ctx, completed[2]);
      const items = linkEntityItems(ctx).filter(
        (item) => item.value !== completed[2] && item.value !== first?.name,
      );
      return {
        suggestions: filterProvider(items, current),
        start,
        end,
        context: 'ADD CONNECTION · ARG 2',
      };
    }
    return {
      suggestions: [hintSuggestion('<reason>', 'connection reason (optional)')],
      start,
      end,
      context: 'ADD CONNECTION · ARG 3',
    };
  }
  if (
    (command === 'delete' || command === 'edit') &&
    completed.length >= 2 &&
    completed[1].toLowerCase() === 'connection'
  ) {
    const label = command === 'delete' ? 'DELETE CONNECTION' : 'EDIT CONNECTION';
    if (endsWithSpace && completed.length > 4) {
      return {
        suggestions: [],
        start,
        end,
        context: `${label} · ARG 3`,
      };
    }
    if (completed.length === 2) {
      return {
        suggestions: filterProvider(linkEntityItems(ctx), current),
        start,
        end,
        context: `${label} · ARG 1`,
      };
    }
    if (completed.length === 3) {
      const first = findExactEntity(ctx, completed[2]);
      const items = linkEntityItems(ctx).filter(
        (item) => item.value !== completed[2] && item.value !== first?.name,
      );
      return {
        suggestions: filterProvider(items, current),
        start,
        end,
        context: `${label} · ARG 2`,
      };
    }
    return {
      suggestions: filterProvider(
        connectionItems(ctx, completed[2], completed[3]),
        current,
      ),
      start,
      end,
      context: `${label} · ARG 3`,
    };
  }
  if (command === 'link' && completed.length >= 2) {
    if (endsWithSpace && completed.length > 3) {
      return {
        suggestions: [],
        start,
        end,
        context: 'LINK · ARG 3',
      };
    }
    if (completed.length === 2) {
      const first = findEntity(ctx, completed[1]);
      const items = linkEntityItems(ctx).filter(
        (item) => item.value !== completed[1] && item.value !== first?.name,
      );
      return {
        suggestions: filterProvider(items, current),
        start,
        end,
        context: 'LINK · ARG 2',
      };
    }
    return {
      suggestions: [hintSuggestion('<reason>', 'connection reason (optional)')],
      start,
      end,
      context: 'LINK · ARG 3',
    };
  }
  if (completed.length === 1) {
    const subs = SUBCOMMANDS[command];
    if (subs) {
      return {
        suggestions: filterProvider(
          subs.map((sub) => ({
            label: sub,
            value: sub,
            description: `${command} subcommand`,
            kind: 'subcommand',
          })),
          current,
        ),
        start,
        end,
        context: `${command} · arg 1`,
      };
    }
    const provider = COMMAND_ARG_PROVIDERS[command];
    if (provider) {
      return {
        suggestions: filterProvider(
          provider.items(ctx, []),
          current,
          provider.contains,
        ),
        start,
        end,
        context: `${command} · arg 1`,
      };
    }
    return { suggestions: [], start, end, context: `${command} · arg 1` };
  }

  const sub = completed[1].toLowerCase();
  const argPosition = completed.length;
  const freeText =
    argPosition >= 2 &&
    ((command === 'add' && FREE_TEXT_ADD_SUBS.has(sub)) ||
      (command === 'delete' && FREE_TEXT_DELETE_SUBS.has(sub)) ||
      (command === 'edit' && FREE_TEXT_EDIT_SUBS.has(sub)));
  if (freeText && endsWithSpace && completed.length > 2) {
    return {
      suggestions: [],
      start,
      end,
      context: `${command} ${sub} · arg 2`,
    };
  }
  const key = freeText
    ? `${command} ${sub}:2`
    : `${command} ${sub}:${argPosition}`;
  const provider = ARG_PROVIDERS[key];
  if (provider) {
    return {
      suggestions: filterProvider(
        provider.items(ctx, completed.slice(2)),
        current,
        provider.contains,
      ),
      start,
      end,
      context: `${command} ${sub} · arg ${freeText ? 2 : argPosition}`,
    };
  }
  return {
    suggestions: [],
    start,
    end,
    context: `${command} ${sub} · arg ${argPosition}`,
  };
}

const line = (text: string, tone: TermLine['tone'] = 'muted') => ({ text, tone });

function countByKind(ctx: ConsoleContext, kinds: EntityKind[]): number {
  return ctx.entities.filter((entity) => kinds.includes(entity.kind)).length;
}

function statusResult(ctx: ConsoleContext): ConsoleResult {
  const { stats, meta } = ctx;
  return {
    lines: [
      line(`Session: ${meta.name}  (${meta.id})`, 'cmd'),
      line(`Mode: ${meta.mode || 'agent'}   Updated: ${meta.updated || '—'}`),
      line(''),
      line(
        `Messages ${stats.messages.toLocaleString()} · Tool calls ${stats.toolCalls.toLocaleString()} · Files ${stats.files}`,
      ),
      line(
        `Tokens ${stats.apiTokens.toLocaleString()} · Console ${stats.consoleSegments.toLocaleString()} segments · Session ${(stats.sessionBytes / 1024 / 1024).toFixed(1)} MB`,
      ),
      line(''),
      line(
        `Machines ${countByKind(ctx, ['machine'])} · Domains ${countByKind(ctx, ['domain', 'subdomain'])} · Endpoints ${countByKind(ctx, ['endpoint'])}`,
      ),
      line(
        `Dictionaries ${countByKind(ctx, ['dictionary'])} · Rules ${countByKind(ctx, ['rule'])} · Reports ${ctx.reports.length} · Navigations ${countByKind(ctx, ['navigation'])}`,
      ),
    ],
  };
}

function listEntities(
  ctx: ConsoleContext,
  kinds: EntityKind[],
  limit = 40,
): ConsoleResult {
  const rows = ctx.entities.filter((entity) => kinds.includes(entity.kind)).slice(0, limit);
  if (!rows.length) {
    return { lines: [line('No entries of that kind in this session.', 'warn')] };
  }
  return {
    lines: [
      line(`${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} shown`, 'cmd'),
      ...rows.map((entity) =>
        line(`  ${entity.name.padEnd(32)} ${entity.kind.padEnd(12)} ${entity.subtitle}`),
      ),
    ],
  };
}

function listReports(ctx: ConsoleContext): ConsoleResult {
  if (!ctx.reports.length) return { lines: [line('No reports in this session.', 'warn')] };
  return {
    lines: [
      line(`${ctx.reports.length} reports`, 'cmd'),
      ...ctx.reports.map((report) => line(`  ${report.id.padEnd(40)} ${report.title}`)),
    ],
  };
}

function listFiles(ctx: ConsoleContext, folder?: string): ConsoleResult {
  let files = ctx.files;
  if (folder) {
    files = files.filter((file) => file.path.startsWith(folder));
  }
  if (!files.length) return { lines: [line('No files match.', 'warn')] };
  const shown = files.slice(0, 60);
  return {
    lines: [
      line(`${files.length} file${files.length === 1 ? '' : 's'}${folder ? ` in ${folder}` : ''}`, 'cmd'),
      ...shown.map((file) =>
        line(
          `  ${file.path.padEnd(52)} ${file.size.padEnd(9)} ${file.missing ? 'not embedded' : file.kind}`,
        ),
      ),
      ...(files.length > shown.length
        ? [line(`  … ${files.length - shown.length} more`, 'muted')]
        : []),
    ],
  };
}

function catFile(ctx: ConsoleContext, path: string): ConsoleResult {
  if (!path) return { lines: [line('Usage: cat <path>', 'warn')] };
  const file = findFile(ctx, path);
  if (!file) return { lines: [line(`File not found: ${path}`, 'err')] };
  if (file.missing) {
    return {
      openFile: file.path,
      lines: [
        line(`${file.path} — content not embedded in session.json`, 'warn'),
        line('Re-export the session with workingdirectory/ to read the real bytes.'),
      ],
    };
  }
  const all = file.content.split('\n');
  const shown = all.slice(0, 120);
  return {
    openFile: file.path,
    lines: [
      line(`${file.path}  (${file.size}, ${file.lines.toLocaleString()} lines)`, 'cmd'),
      ...shown.map((text, index) => line(`${String(index + 1).padStart(4)}  ${text}`)),
      ...(all.length > shown.length
        ? [line(`… ${all.length - shown.length} more lines`, 'muted')]
        : []),
    ],
  };
}

function search(ctx: ConsoleContext, query: string): ConsoleResult {
  if (!query) return { lines: [line('Usage: find <text>', 'warn')] };
  const needle = query.toLowerCase();
  const entities = ctx.entities
    .filter(
      (entity) =>
        entity.id.toLowerCase().includes(needle) ||
        entity.name.toLowerCase().includes(needle) ||
        entity.subtitle.toLowerCase().includes(needle) ||
        entity.tags.some((tag) => tag.toLowerCase().includes(needle)),
    )
    .slice(0, 15);
  const reports = ctx.reports
    .filter(
      (report) =>
        report.id.toLowerCase().includes(needle) ||
        report.title.toLowerCase().includes(needle) ||
        report.summary.toLowerCase().includes(needle),
    )
    .slice(0, 8);
  const files = ctx.files
    .filter(
      (file) =>
        file.path.toLowerCase().includes(needle) ||
        file.tags.some((tag) => tag.toLowerCase().includes(needle)),
    )
    .slice(0, 8);
  const lines = [
    line(`Search: ${query}`, 'cmd'),
    line(`  entities ${entities.length} · reports ${reports.length} · files ${files.length}`),
    ...entities.map((entity) => line(`  [entity] ${entity.name.padEnd(30)} ${entity.subtitle}`)),
    ...reports.map((report) => line(`  [report] ${report.id.padEnd(38)} ${report.title}`)),
    ...files.map((file) => line(`  [file]   ${file.path}`)),
  ];
  return { lines };
}

export function runCommand(input: string, ctx: ConsoleContext): ConsoleResult {
  const trimmed = input.trim();
  if (!trimmed) return { lines: [] };
  const words = tokenizeConsole(trimmed);
  if (!words.length) return { lines: [] };
  const command = words[0].toLowerCase();
  const sub = words[1]?.toLowerCase() ?? '';
  const arg = words.slice(1).join(' ');
  const argAfterSub = words.slice(2).join(' ');

  switch (command) {
    case 'help': {
      const groups: { label: string; group: 'elwand' | 'prototype' }[] = [
        { label: 'Elwand commands', group: 'elwand' },
        { label: 'Shortcuts', group: 'prototype' },
      ];
      const lines = [line('Available commands', 'cmd')];
      for (const group of groups) {
        lines.push(line(''), line(group.label, 'muted'));
        for (const cmd of COMMANDS.filter((item) => item.group === group.group)) {
          const suffix = cmd.subcommands?.length
            ? `  (${cmd.subcommands.slice(0, 6).join(', ')}${cmd.subcommands.length > 6 ? ', …' : ''})`
            : cmd.argsHint
              ? `  ${cmd.argsHint}`
              : '';
          lines.push(line(`  ${cmd.name.padEnd(12)} ${cmd.description}${suffix}`));
        }
      }
      lines.push(line(''), line('Tab completes commands and arguments. ↑/↓ browses history.'));
      return { lines };
    }
    case 'clear':
      return { lines: [], clear: true };
    case 'compact':
      if (arg.trim()) {
        return { lines: [line('Usage: compact', 'warn')] };
      }
      return { remoteCommand: 'compact', lines: [] };
    case 'exit':
      return { lines: [line('Close the window to exit Elwand.', 'muted')] };
    case 'status':
    case 'session':
      return statusResult(ctx);
    case 'inventory':
      return statusResult(ctx);
    case 'machines':
      return listEntities(ctx, ['machine']);
    case 'domains':
      return listEntities(ctx, ['domain', 'subdomain']);
    case 'endpoints': {
      const filter = arg.trim().toLowerCase();
      if (filter) {
        const parent = ctx.entities.find((entity) => entity.name.toLowerCase() === filter);
        const rows = ctx.entities
          .filter(
            (entity) =>
              entity.kind === 'endpoint' &&
              (entity.parentId === parent?.id ||
                entity.props.some((prop) => prop.value.toLowerCase().includes(filter))),
          )
          .slice(0, 60);
        if (!rows.length) return { lines: [line(`No endpoints found for ${arg}.`, 'warn')] };
        return {
          lines: [
            line(`${rows.length} endpoints for ${arg}`, 'cmd'),
            ...rows.map((entity) => line(`  ${entity.name.padEnd(52)} ${entity.subtitle}`)),
          ],
        };
      }
      return listEntities(ctx, ['endpoint'], 60);
    }
    case 'reports':
      return listReports(ctx);
    case 'files':
      return listFiles(ctx, arg.trim() || undefined);
    case 'cat':
      return catFile(ctx, arg.trim());
    case 'find': {
      const query = arg.trim();
      if (!query) {
        return { openFind: true, lines: [] };
      }
      const entity = findEntity(ctx, query);
      if (entity) {
        return {
          openWorkspace: 'inventory',
          focusEntity: entity.id,
          lines: [],
        };
      }
      return { openFind: true, findQuery: query, lines: [] };
    }
    case 'sessions':
      return sessionListResult(ctx);
    case 'view': {
      if (!sub || sub === 'list') {
        return {
          lines: [
            line('Views: ' + VIEWS.join(', '), 'cmd'),
            line('Use: view <name> [item]'),
          ],
        };
      }
      if (sub === 'agent') {
        return { openWorkspace: 'agent', lines: [] };
      }
      if (sub === 'session') {
        if (!argAfterSub) {
          return { openWorkspace: 'sessions', lines: [] };
        }
        const session = findSession(ctx, argAfterSub);
        if (!session) {
          return {
            openWorkspace: 'sessions',
            lines: [line(`Session not found: ${argAfterSub}`, 'warn')],
          };
        }
        return {
          switchSession: session.id,
          openWorkspace: 'sessions',
          lines: [],
        };
      }
      if (sub === 'inventory') {
        return {
          openWorkspace: 'inventory',
          focusGroup: '__all__',
          lines: [],
        };
      }
      if (sub === 'tools') {
        return { openWorkspace: 'tools', lines: [] };
      }
      if (sub === 'skills') {
        return { openWorkspace: 'skills', lines: [] };
      }
      if (sub === 'wifi') {
        return { openWorkspace: 'wifi', lines: [] };
      }
      if (sub === 'traffic') {
        return { openWorkspace: 'traffic', lines: [] };
      }
      if (sub === 'services') {
        return {
          openWorkspace: 'services',
          openProcessView: 'services',
          lines: [],
        };
      }
      if (sub === 'process') {
        return {
          openWorkspace: 'services',
          openProcessView: 'process',
          lines: [],
        };
      }
      if (sub === 'shell') {
        if (argAfterSub) {
          const entity = ctx.entities.find(
            (item) => item.kind === 'shell' && entityMatches(item, argAfterSub),
          );
          if (!entity) return { lines: [line(`Shell not found: ${argAfterSub}`, 'err')] };
          return {
            openWorkspace: 'shells',
            focusEntity: entity.id,
            lines: [],
          };
        }
        return { openWorkspace: 'shells', lines: [] };
      }
      if (sub === 'graph') {
        const graphArg = argAfterSub.trim().toLowerCase();
        if (!graphArg) {
          return {
            openWorkspace: 'graph',
            lines: [],
          };
        }
        const graphView = GRAPH_VIEWS[graphArg.replace(/-/g, '_')];
        if (!graphView) {
          return {
            lines: [
              line(
                'Unknown graph view. Use: network, social, active_directory',
                'err',
              ),
            ],
          };
        }
        return {
          openWorkspace: 'graph',
          openGraphView: graphView.view,
          lines: [],
        };
      }
      if (sub === 'files') {
        return { openWorkspace: 'files', lines: [] };
      }
      if (sub === 'report' || sub === 'reports') {
        if (argAfterSub) {
          const report = findReport(ctx, argAfterSub);
          if (!report) return { lines: [line(`Report not found: ${argAfterSub}`, 'err')] };
          return {
            openWorkspace: 'reports',
            openReport: report.id,
            lines: [],
          };
        }
        return { openWorkspace: 'reports', lines: [] };
      }
      if (sub === 'endpoints') {
        return runCommand(`endpoints ${argAfterSub}`.trim(), ctx);
      }
      if (sub === 'dictionary' || sub === 'rule' || sub === 'poc') {
        const kinds = KIND_ALIAS[sub] ?? [];
        const group = VIEW_GROUPS[sub];
        if (argAfterSub) {
          const needle = argAfterSub.toLowerCase();
          const entity = ctx.entities.find(
            (item) =>
              kinds.includes(item.kind) &&
              (item.name.toLowerCase() === needle ||
                item.id.toLowerCase() === needle ||
                entityMatches(item, argAfterSub)),
          );
          if (!entity) return { lines: [line(`Not found: ${argAfterSub}`, 'err')] };
          return {
            openWorkspace: 'inventory',
            focusEntity: entity.id,
            lines: [],
          };
        }
        return {
          openWorkspace: 'inventory',
          focusGroup: group,
          lines: [],
        };
      }
      const socialView = socialViewFor(sub);
      if (socialView) {
        const items = ctx.entities.filter(
          (entity) =>
            entity.kind === 'social' && entity.tags.includes(socialView.tag),
        );
        if (argAfterSub) {
          const entity = items.find((item) =>
            entityMatches(item, argAfterSub),
          );
          if (!entity) {
            return {
              lines: [
                line(`Not found: ${argAfterSub}`, 'err'),
                ...items
                  .slice(0, 12)
                  .map((item) => line(`  ${item.name}`, 'muted')),
              ],
            };
          }
          return {
            openWorkspace: 'inventory',
            focusEntity: entity.id,
            lines: [],
          };
        }
        return {
          openWorkspace: 'inventory',
          focusGroup: socialView.group,
          lines: [],
        };
      }
      if (sub === 'machine' || sub === 'domain' || sub in KIND_ALIAS) {
        const kinds = KIND_ALIAS[sub] ?? [];
        if (argAfterSub) {
          const entity = ctx.entities.find(
            (item) => kinds.includes(item.kind) && entityMatches(item, argAfterSub),
          );
          if (!entity) {
            return { lines: [line(`Not found: ${argAfterSub}`, 'err')] };
          }
          return {
            openWorkspace: 'inventory',
            focusEntity: entity.id,
            lines: [],
          };
        }
        return {
          openWorkspace: 'inventory',
          focusGroup: VIEW_GROUPS[sub],
          lines: [],
        };
      }
      return { lines: [line(`Unknown view: ${sub}`, 'err')] };
    }
    case 'use': {
      if (!sub) {
        return {
          lines: [
            line(
              'Usage: use <scanner|port-inspector|fuzzer|webrecorder|requests|nslookup|ping|tcpscan|udpscan|bannergrab|whatweb|bruteforce|hashcat|dicma|wifioperator> ...',
              'warn',
            ),
          ],
        };
      }
      const toolViews: Record<string, { id: string; tab?: string }> = {
        scanner: { id: 'scanner', tab: 'network' },
        'port-inspector': { id: 'scanner', tab: 'port' },
        tcpscan: { id: 'scanner', tab: 'tcp' },
        udpscan: { id: 'scanner', tab: 'udp' },
        fuzzer: { id: 'fuzzer' },
        webrecorder: { id: 'webrecorder' },
        recorder: { id: 'webrecorder' },
        requests: { id: 'requests' },
        request: { id: 'requests' },
        repeater: { id: 'requests' },
        bruteforce: { id: 'bruteforce' },
        hashcat: { id: 'hashcat' },
        dicma: { id: 'dicma' },
        wifioperator: { id: 'wifioperator' },
      };
      const toolView = toolViews[sub];
      if (!argAfterSub && toolView) {
        return {
          openWorkspace: 'tools',
          openTool: toolView.id,
          openToolTab: toolView.tab,
          lines: [],
        };
      }
      return { remoteCommand: trimmed, lines: [] };
    }
    case 'set': {
      if (sub === 'provider') {
        return {
          lines: [
            line('Active provider: opencode / zen (captured session)', 'cmd'),
            line('Configured providers: ' + PROVIDERS.join(', ')),
            line('Provider switching is not wired to the read-only session.', 'warn'),
          ],
        };
      }
      if (sub === 'session') {
        const session = findSession(ctx, argAfterSub);
        if (!session) {
          return sessionListResult(ctx);
        }
        return {
          switchSession: session.id,
          lines: [],
        };
      }
      if (sub === 'skill') {
        return {
          lines: [
            line('Skill categories: ' + SKILL_CATEGORIES.join(', '), 'cmd'),
            line('Skills are not part of the persisted session payload.', 'warn'),
          ],
        };
      }
      return { lines: [line('Usage: set <provider|session|skill> [value]', 'warn')] };
    }
    case 'add': {
      const target = (words[1] || '').toLowerCase();
      const rest = words.slice(2);
      const mutation = (kind: string, data: Record<string, unknown>): ConsoleResult => ({
        mutation: { action: 'add', kind, data },
        lines: [],
      });
      if (target === 'connection' || target === 'connect') {
        const fromValue = rest[0] || '';
        const toValue = rest[1] || '';
        const fromEntity = findExactEntity(ctx, fromValue);
        const toEntity = findExactEntity(ctx, toValue);
        const reason =
          rest.slice(2).join(' ').trim() ||
          'add manually by terminal command';
        if (!fromEntity || !toEntity) {
          return {
            lines: [
              line('Usage: add connection <object> <object> [reason]', 'warn'),
            ],
          };
        }
        return mutation('connection', {
          from: fromEntity.id,
          to: toEntity.id,
          reason,
        });
      }
      if (target === 'machine') {
        const ip = rest[0] || '';
        if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
          return { lines: [line('Usage: add machine <ip>', 'warn')] };
        }
        return mutation('machine', { ip });
      }
      if (target === 'domain') {
        const domain = rest[0] || '';
        if (!domain) return { lines: [line('Usage: add domain <domain>', 'warn')] };
        return mutation('domain', { domain });
      }
      if (target === 'user') {
        const username = rest[0] || '';
        if (!username) {
          return {
            lines: [
              line(
                'Usage: add user <username> [local|domain] [origin] [machine_or_domain] [groups]',
                'warn',
              ),
            ],
          };
        }
        return mutation('user', {
          username,
          type: rest[1] || '',
          origin: rest[2] || 'manual',
          extra: rest[3] || '',
          groups: rest.slice(4).join(' '),
        });
      }
      if (target === 'credential') {
        const username = rest[0] || '';
        const secret = rest[1] || '';
        if (!username && !secret) {
          return { newCredential: true, lines: [] };
        }
        if (!username || !secret) {
          return {
            lines: [line('Usage: add credential <username> <password|hash_nt>', 'warn')],
          };
        }
        return mutation('credential', { username, secret });
      }
      if (target === 'password') {
        const password = rest[0] || '';
        if (!password) {
          return {
            newPassword: true,
            lines: [],
          };
        }
        return mutation('password', { password });
      }
      if (target === 'hash') {
        const type = rest[0] || '';
        const value = rest[1] || '';
        if (!type && !value) {
          return {
            newHash: true,
            lines: [],
          };
        }
        if (!type || !value) {
          return { lines: [line('Usage: add hash <mode> <hash>', 'warn')] };
        }
        return mutation('hash', { type, hash: value });
      }
      if (target === 'people' || target === 'person') {
        const fullName = rest.join(' ').trim();
        if (!fullName) {
          return {
            lines: [line('Usage: add people <person>', 'warn')],
          };
        }
        const split = fullName.indexOf(' ');
        const first = split >= 0 ? fullName.slice(0, split) : fullName;
        const last = split >= 0 ? fullName.slice(split + 1).trim() : '';
        return mutation('people', {
          first_name: first,
          last_name: last,
          source: 'manual',
        });
      }
      const normalizedTarget = target.replace(/-/g, '_');
      const socialTarget =
        SOCIAL_ADD_TARGETS[target] ?? SOCIAL_ADD_TARGETS[normalizedTarget];
      if (socialTarget) {
        const value = rest.join(' ').trim();
        if (!value) {
          return {
            lines: [
              line(
                `Usage: add ${target} <${
                  socialTarget.field === 'url'
                    ? 'username'
                    : socialTarget.field.replace(/_/g, ' ')
                }>`,
                'warn',
              ),
            ],
          };
        }
        let objectClass = socialTarget.objectClass;
        let field = socialTarget.field;
        let objectType = '';
        if (
          normalizedTarget === 'bank_account' &&
          /^0x[a-fA-F0-9]{20,}$/.test(value)
        ) {
          field = 'address';
          objectType = 'crypto-wallet';
        }
        return mutation('social', {
          object_class: objectClass,
          object_type: objectType,
          metadata: { [field]: value },
        });
      }
      if (target === 'group') {
        const name = rest[0] || '';
        if (!name) {
          return {
            lines: [line('Usage: add group <name> [type]', 'warn')],
          };
        }
        return mutation('group', { name, type: rest.slice(1).join(' ') });
      }
      if (target === 'dictionary' || target === 'rule') {
        const path = rest.join(' ');
        if (!path) return { lines: [line(`Usage: add ${target} <path>`, 'warn')] };
        return mutation(target, { path });
      }
      if (target === 'session') {
        return mutation('session', { name: rest.join(' ') });
      }
      if (target === 'provider') {
        return {
          lines: [line('Provider editing is not available in this interface.', 'warn')],
        };
      }
      return { lines: [line(`Unknown add target: ${target || '(none)'}`, 'err')] };
    }
    case 'delete': {
      const target = (words[1] || '').toLowerCase();
      const rest = words.slice(2);
      const value = rest.join(' ');
      const mutation = (kind: string, data: Record<string, unknown>): ConsoleResult => ({
        mutation: { action: 'delete', kind, data },
        lines: [],
      });
      if (!target) return { lines: [line('Usage: delete <target> <item>', 'warn')] };
      if (target === 'connection') {
        const { from, to, reason } = connectionCommandArgs(ctx, words);
        const connection =
          from && to && reason
            ? findConnectionBetween(ctx, from, to, reason)
            : undefined;
        if (!from || !to || !reason || !connection) {
          return {
            lines: [
              line(
                'Usage: delete connection <object> <object> <connection>',
                'warn',
              ),
            ],
          };
        }
        return mutation('connection', {
          from: from.id,
          to: to.id,
          reason: connection.reason,
          connectionId: connection.connectionId ?? '',
        });
      }
      if (target === 'session') {
        if (!value) return { lines: [line('Usage: delete session <id|name>', 'warn')] };
        const session = findSession(ctx, value);
        if (!session) return { lines: [line(`Session not found: ${value}`, 'err')] };
        return mutation('session', { session: session.id });
      }
      if (target === 'machine') return mutation('machine', { machine: value });
      if (target === 'domain') return mutation('domain', { domain: value });
      if (target === 'user') return mutation('user', { user: value });
      if (target === 'credential') return mutation('credential', { credential: value });
      if (target === 'password') return mutation('password', { password: value });
      if (target === 'hash') return mutation('hash', { hash: value });
      if (target === 'handshake') return mutation('handshake', { name: value });
      if (target === 'dictionary') return mutation('dictionary', { name: value });
      if (target === 'rule') return mutation('rule', { name: value });
      if (target === 'poc') return mutation('poc', { name: value });
      if (target === 'report') return mutation('report', { name: value });
      if (target === 'navigation') return mutation('navigation', { name: value });
      if (target === 'people') return mutation('person', { name: value });
      const socialView =
        SOCIAL_VIEWS[target] ?? SOCIAL_VIEWS[target.replace(/-/g, '_')];
      if (socialView) {
        if (!value) {
          return {
            lines: [
              line(`Usage: delete ${target} <item|all>`, 'warn'),
            ],
          };
        }
        if (value.toLowerCase() === 'all') {
          return mutation('social', {
            object_class: socialView.tag,
            all: true,
          });
        }
        const items = ctx.entities.filter(
          (entity) =>
            entity.kind === 'social' && entity.tags.includes(socialView.tag),
        );
        const entity = items.find((item) => entityMatches(item, value));
        if (!entity) {
          return {
            lines: [
              line(`Not found: ${value}`, 'err'),
              ...items
                .slice(0, 12)
                .map((item) => line(`  ${item.name}`, 'muted')),
            ],
          };
        }
        return mutation('social', { id: entity.id });
      }
      const confirmDelete = (
        title: string,
        message: string,
        kind: string,
        data: Record<string, unknown>,
      ): ConsoleResult => ({
        confirmDelete: {
          title,
          message,
          confirmLabel: 'Delete',
          kind,
          data,
        },
        lines: [],
      });
      if (target === 'provider') {
        return confirmDelete(
          'Delete provider',
          'This removes the stored provider configuration. This action cannot be undone.',
          'provider',
          { provider: value },
        );
      }
      if (target === 'all') {
        return confirmDelete(
          'Delete everything',
          'This deletes all session inventory and stored data. This action cannot be undone.',
          'all',
          {},
        );
      }
      if (target === 'inventory') {
        return confirmDelete(
          'Delete inventory',
          'This deletes the complete inventory for the current session. This action cannot be undone.',
          'inventory',
          {},
        );
      }
      if (target === 'dbs') {
        return confirmDelete(
          'Delete databases',
          'This deletes all session databases. This action cannot be undone.',
          'dbs',
          {},
        );
      }
      if (target === 'cache') {
        return confirmDelete(
          'Delete cache',
          'This clears the session cache. This action cannot be undone.',
          'cache',
          {},
        );
      }
      if (target === 'wifi') {
        return confirmDelete(
          'Delete wifi data',
          'This deletes the stored wifi data for the current session. This action cannot be undone.',
          'wifi',
          {},
        );
      }
      return { lines: [line(`Unknown delete target: ${target}`, 'err')] };
    }
    case 'edit': {
      const target = (words[1] || '').toLowerCase();
      const value = words.slice(2).join(' ').trim();
      if (!target) {
        return { lines: [line('Usage: edit <category> <item>', 'warn')] };
      }
      if (target === 'machine' || target === 'domain') {
        return {
          lines: [
            line(`Editing ${target} is not implemented yet.`, 'warn'),
          ],
        };
      }
      if (target === 'connection') {
        const { from, to, reason } = connectionCommandArgs(ctx, words);
        const connection =
          from && to && reason
            ? findConnectionBetween(ctx, from, to, reason)
            : undefined;
        if (!from || !to || !reason || !connection) {
          return {
            lines: [
              line(
                'Usage: edit connection <object> <object> <connection>',
                'warn',
              ),
            ],
          };
        }
        return {
          openConnection: {
            from: from.id,
            to: to.id,
            reason: connection.reason,
            connectionId: connection.connectionId ?? '',
          },
          lines: [],
        };
      }
      if (target === 'report') {
        if (!value) {
          return { lines: [line('Usage: edit report <item>', 'warn')] };
        }
        const report = findReport(ctx, value);
        if (!report) return { lines: [line(`Report not found: ${value}`, 'err')] };
        return {
          openWorkspace: 'reports',
          openReport: report.id,
          lines: [],
        };
      }
      const socialView =
        SOCIAL_VIEWS[target] ?? SOCIAL_VIEWS[target.replace(/-/g, '_')];
      let candidates: Entity[] = [];
      if (socialView) {
        candidates = ctx.entities.filter(
          (entity) =>
            entity.kind === 'social' && entity.tags.includes(socialView.tag),
        );
      } else {
        const alias =
          target === 'person'
            ? 'people'
            : target === 'password'
              ? 'passwords'
              : target;
        const kinds =
          target === 'group'
            ? (['group'] as EntityKind[])
            : KIND_ALIAS[alias];
        if (!kinds) {
          return { lines: [line(`Unknown edit target: ${target}`, 'err')] };
        }
        candidates = ctx.entities.filter((entity) =>
          kinds.includes(entity.kind),
        );
      }
      if (!value) {
        return { lines: [line('Usage: edit <category> <item>', 'warn')] };
      }
      const entity = candidates.find((item) => entityMatches(item, value));
      if (!entity) {
        return {
          lines: [
            line(`Not found: ${value}`, 'err'),
            ...candidates
              .slice(0, 12)
              .map((item) => line(`  ${item.name}`, 'muted')),
          ],
        };
      }
      if (
        entity.kind === 'social' ||
        entity.kind === 'group' ||
        entity.kind === 'person' ||
        entity.kind === 'user' ||
        entity.kind === 'password' ||
        entity.kind === 'hash'
      ) {
        return {
          editEntity: entity.id,
          lines: [],
        };
      }
      return {
        openWorkspace: 'inventory',
        focusEntity: entity.id,
        lines: [
          line(
            `Opening ${entity.name}… (edit window not available for ${entity.kind})`,
            'warn',
          ),
        ],
      };
    }
    case 'link': {
      const exactEntity = (value: string) => findExactEntity(ctx, value);
      const payload = arg.trim();
      const parts = payload ? payload.split(/\s+/) : [];
      const defaultReason = 'add manually by terminal command';
      let fromEntity = exactEntity(words[1] || '');
      let toEntity = exactEntity(words[2] || '');
      let reason = words.slice(3).join(' ').trim();
      if (fromEntity && toEntity) {
        reason = reason || defaultReason;
      } else {
        fromEntity = undefined;
        toEntity = undefined;
        for (let i = 1; i < parts.length && !fromEntity; i += 1) {
          for (let j = i + 1; j <= parts.length; j += 1) {
            const fromValue = parts.slice(0, i).join(' ');
            const toValue = parts.slice(i, j).join(' ');
            const candidateReason = parts.slice(j).join(' ').trim();
            const fromMatch = exactEntity(fromValue);
            const toMatch = exactEntity(toValue);
            if (fromMatch && toMatch) {
              fromEntity = fromMatch;
              toEntity = toMatch;
              reason = candidateReason || defaultReason;
              break;
            }
          }
        }
      }
      if (!fromEntity || !toEntity) {
        return {
          lines: [
            line('Usage: link <object> <object> [reason]', 'warn'),
          ],
        };
      }
      return {
        mutation: {
          action: 'add',
          kind: 'connection',
          data: { from: fromEntity.id, to: toEntity.id, reason },
        },
        lines: [],
      };
    }
    case 'start': {
      const requested = sub || '';
      const needleValue = requested.toLowerCase();
      const service = ctx.services.find(
        (item) => serviceToken(item).toLowerCase() === needleValue,
      );
      if (!requested) {
        return {
          lines: [
            line('Available services:', 'cmd'),
            ...ctx.services.map((item) =>
              line(
                `  ${serviceToken(item).padEnd(20)} ${item.name}${
                  item.on ? '  ON' : ''
                }`,
                item.on ? 'ok' : 'muted',
              ),
            ),
          ],
        };
      }
      if (!service) {
        return {
          lines: [
            line(`Service not found: ${requested}`, 'err'),
            ...ctx.services.map((item) =>
              line(`  ${serviceToken(item)}  ${item.name}`, 'muted'),
            ),
          ],
        };
      }
      if (!service.available) {
        return {
          lines: [
            line(`${service.name} is not available: ${service.detail}`, 'err'),
          ],
        };
      }
      if (service.on) {
        return { lines: [line(`${service.name} is already running.`, 'warn')] };
      }
      return {
        serviceToggle: { key: service.key, on: true, label: serviceToken(service) },
        lines: [],
      };
    }
    case 'stop': {
      const requested = sub || '';
      const needleValue = requested.toLowerCase();
      if (!requested) {
        const seenTokens = new Set<string>();
        const rows = [
          ...ctx.processes.flatMap((process) => {
            const token = processToken(process);
            if (seenTokens.has(token)) return [];
            seenTokens.add(token);
            return [
              line(
                `  ${token}  ${processDisplayName(process.name)}`,
                'muted',
              ),
            ];
          }),
          ...ctx.services
            .filter((service) => service.on)
            .map((service) => line(`  ${serviceToken(service)}`, 'muted')),
        ];
        return {
          lines: rows.length
            ? [line('Running processes and services:', 'cmd'), ...rows]
            : [line('Nothing is running.', 'warn')],
        };
      }
      const processTokenMatch = ctx.processes.find((item) => {
        const token = processToken(item).toLowerCase();
        const label = processDisplayName(item.name).toLowerCase();
        const normalized = needleValue.replace(/[\s_]+/g, '-');
        return (
          token === needleValue ||
          token === normalized ||
          label === needleValue
        );
      });
      if (processTokenMatch) {
        return {
          processStop: {
            id: processTokenMatch.id,
            label: processToken(processTokenMatch),
          },
          lines: [],
        };
      }
      const processMatch = needleValue.match(/^process-(\d+)$/);
      if (processMatch) {
        const processId = Number(processMatch[1]);
        const process = ctx.processes.find((item) => item.id === processId);
        if (!process) {
          return { lines: [line(`Process not found: ${requested}`, 'err')] };
        }
        return {
          processStop: { id: processId, label: processToken(process) },
          lines: [],
        };
      }
      const service = ctx.services.find(
        (item) => serviceToken(item).toLowerCase() === needleValue,
      );
      if (!service) {
        return {
          lines: [
            line(`Service not found: ${requested}`, 'err'),
            ...ctx.services
              .filter((item) => item.on)
              .map((item) => line(`  ${serviceToken(item)}`, 'muted')),
          ],
        };
      }
      return {
        serviceToggle: { key: service.key, on: false, label: serviceToken(service) },
        lines: [],
      };
    }
    case 'settings':
      return { openSettings: true, lines: [] };
    case 'connect':
    case 'init':
    case 'debug':
    case 'queue':
      if (command === 'queue') {
        return { lines: [line('Prompt queue is empty.', 'muted')] };
      }
      return {
        lines: [
          line(
            `${command} is not a direct console command. Use the agent prompt for live actions.`,
            'warn',
          ),
        ],
      };
    default:
      return {
        lines: [
          line(`Unknown command: ${command}. Type 'help' for available commands.`, 'err'),
        ],
      };
  }
}
