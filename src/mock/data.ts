import type {
  ChatItem,
  Entity,
  Report,
  Risk,
  TermLine,
  ToolLogEntry,
} from '../types';

function makeEntity(
  seed: Partial<Entity> & Pick<Entity, 'id' | 'kind' | 'name' | 'subtitle'>,
): Entity {
  return {
    status: 'online',
    risk: 'low',
    tags: [],
    firstSeen: '10:00:00',
    lastSeen: '10:18:00',
    parentId: null,
    props: [],
    relations: [],
    ...seed,
  };
}

interface DirSpec {
  name: string;
  code?: number;
  size?: string;
  type?: 'dir' | 'file';
  risk?: Risk;
  tags?: string[];
  children?: DirSpec[];
}

let dirSeq = 0;

function buildDirs(parentId: string, specs: DirSpec[], source = 'ffuf'): Entity[] {
  const out: Entity[] = [];
  for (const spec of specs) {
    const id = `w${++dirSeq}`;
    const path = spec.name.startsWith('/') ? spec.name : `/${spec.name}`;
    const file = spec.type === 'file' || /\.[a-z0-9]{1,6}$/i.test(spec.name);
    const code = spec.code ?? 200;
    out.push(
      makeEntity({
        id,
        kind: 'directory',
        name: path,
        subtitle: `${code} · ${file ? 'file' : 'dir'} · ${source}`,
        parentId,
        status: code < 400 ? 'online' : 'unknown',
        risk: spec.risk ?? (file ? 'medium' : 'low'),
        tags: spec.tags ?? (file ? ['file'] : ['dir']),
        props: [
          { label: 'Path', value: path, mono: true },
          { label: 'Status', value: String(code), mono: true },
          { label: 'Type', value: file ? 'file' : 'directory' },
          { label: 'Size', value: spec.size ?? '—', mono: true },
          { label: 'Source', value: source },
        ],
        relations: [],
      }),
    );
    if (spec.children?.length) out.push(...buildDirs(id, spec.children, source));
  }
  return out;
}

const fillerDirs: DirSpec[] = [
  { name: 'assets' },
  { name: 'css' },
  { name: 'fonts' },
  { name: 'health' },
  { name: 'metrics', code: 403, risk: 'high' },
  { name: 'status', code: 403, risk: 'medium' },
  { name: 'test' },
  { name: 'tmp', code: 403, risk: 'medium' },
  { name: 'vendor' },
  { name: 'wp-admin', code: 301 },
  { name: 'wp-login.php', code: 200, risk: 'medium' },
  { name: 'xmlrpc.php', code: 405, risk: 'medium' },
  { name: 'cgi-bin', code: 403, risk: 'high' },
  { name: '.env', code: 200, risk: 'critical', type: 'file' },
  { name: '.git/HEAD', code: 200, risk: 'high', type: 'file' },
  { name: 'database.sql', code: 200, risk: 'critical', type: 'file', size: '48 MB' },
  { name: 'debug', code: 403, risk: 'high' },
  { name: 'docs' },
  { name: 'export', code: 403, risk: 'medium' },
  { name: 'graphql' },
  { name: 'includes' },
  { name: 'install', code: 403, risk: 'medium' },
  { name: 'logs', code: 403, risk: 'high' },
  { name: 'phpinfo.php', code: 200, risk: 'high', type: 'file' },
];

const webStandalone80Dirs = buildDirs('s8', [
  {
    name: '/',
    children: [
      {
        name: 'admin',
        children: [
          { name: 'users' },
          { name: 'logs', code: 403, risk: 'high' },
        ],
      },
      {
        name: 'api',
        children: [
          { name: 'v1' },
          { name: 'internal', code: 401, risk: 'high' },
        ],
      },
      {
        name: 'backup',
        children: [
          { name: '2024' },
          { name: '2025' },
          { name: 'db.sql', type: 'file', size: '48 MB', risk: 'critical' },
        ],
      },
      { name: 'config', code: 403, risk: 'high' },
      { name: 'dev' },
      { name: 'images' },
      { name: 'js' },
      { name: 'login' },
      { name: 'old' },
      { name: 'uploads', code: 403, risk: 'medium' },
      { name: 'robots.txt', type: 'file' },
      { name: 'sitemap.xml', type: 'file' },
      { name: 'server-status', code: 403, risk: 'high' },
      ...fillerDirs,
    ],
  },
]);

const webStandalone8080Dirs = buildDirs('s9', [
  {
    name: '/',
    children: [
      {
        name: 'app',
        children: [
          { name: 'v1' },
          { name: 'v2' },
          { name: 'static' },
          { name: 'debug', code: 403, risk: 'high' },
          { name: 'health' },
        ],
      },
      { name: 'assets' },
      { name: 'docs' },
      {
        name: 'api',
        children: [{ name: 'internal', code: 401, risk: 'high' }],
      },
      { name: 'swagger' },
      { name: 'openapi.json', type: 'file' },
      { name: 'admin', code: 403, risk: 'high' },
    ],
  },
]);

const subdomainDirs = [
  ...buildDirs('d2', [
    {
      name: '/',
      children: [
        { name: 'api' },
        { name: 'staging' },
        { name: 'docs' },
        { name: '.env', type: 'file', risk: 'critical' },
      ],
    },
  ]),
  ...buildDirs('d3', [
    {
      name: '/',
      children: [
        { name: 'portal' },
        { name: 'remote' },
        { name: 'login' },
        { name: 'admin', code: 403, risk: 'high' },
      ],
    },
  ]),
  ...buildDirs('d4', [
    {
      name: '/',
      children: [
        { name: 'login' },
        { name: 'dashboard' },
        { name: 'assets' },
        { name: 'api' },
        { name: 'admin', code: 403, risk: 'high' },
      ],
    },
  ]),
  ...buildDirs('d5', [
    {
      name: '/',
      children: [
        { name: 'owa' },
        { name: 'autodiscover' },
        { name: 'ecp', code: 403, risk: 'high' },
        { name: 'powershell', code: 403, risk: 'high' },
      ],
    },
  ]),
  ...buildDirs('d7', [
    {
      name: '/',
      children: [
        { name: 'about' },
        { name: 'login' },
        { name: 'assets' },
        { name: 'careers' },
        { name: '.well-known' },
      ],
    },
  ]),
  ...buildDirs('d8', [
    {
      name: '/',
      children: [
        { name: 'v1' },
        { name: 'v2' },
        { name: 'swagger' },
        { name: 'admin', code: 403, risk: 'high' },
        { name: 'graphql' },
      ],
    },
  ]),
  ...buildDirs('d10', [
    {
      name: '/',
      children: [
        { name: 'explore' },
        { name: 'api' },
        { name: 'assets' },
        { name: '.git/config', type: 'file', risk: 'critical' },
        { name: '-/health' },
      ],
    },
  ]),
];

export const entities: Entity[] = [
  // ── Machines ────────────────────────────────────────────────────────────
  makeEntity({
    id: 'm1',
    kind: 'machine',
    name: 'ws-ops-01',
    subtitle: '10.10.14.7 · ACME.INTERNAL',
    status: 'owned',
    risk: 'critical',
    tags: ['windows', 'smb', 'dpapi'],
    firstSeen: '09:42:11',
    lastSeen: '10:18:03',
    props: [
      { label: 'IP', value: '10.10.14.7', mono: true },
      { label: 'Hostname', value: 'WS-OPS-01' },
      { label: 'OS', value: 'Windows 11 Pro 23H2' },
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'MAC', value: '3c:52:82:aa:10:07', mono: true },
      { label: 'TTL', value: '128', mono: true },
      { label: 'Access', value: 'admin (SMB)' },
      { label: 'Method', value: 'credential reuse' },
    ],
    relations: [
      { kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' },
      { kind: 'service', label: '3389/tcp RDP', id: 's3' },
      { kind: 'service', label: '445/tcp SMB', id: 's5' },
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
    ],
  }),
  makeEntity({
    id: 'm2',
    kind: 'machine',
    name: 'dc01',
    subtitle: '10.10.14.10 · ACME.INTERNAL',
    status: 'owned',
    risk: 'high',
    tags: ['dc', 'kerberos', 'ldap'],
    firstSeen: '09:42:14',
    lastSeen: '10:17:52',
    props: [
      { label: 'IP', value: '10.10.14.10', mono: true },
      { label: 'Hostname', value: 'DC01.ACME.INTERNAL' },
      { label: 'OS', value: 'Windows Server 2022' },
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Role', value: 'Domain Controller' },
      { label: 'Access', value: 'read-only (LDAP)' },
    ],
    relations: [
      { kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' },
      { kind: 'service', label: '88/tcp Kerberos', id: 's2' },
      { kind: 'service', label: '389/tcp LDAP', id: 's10' },
      { kind: 'user', label: 'j.doe', id: 'u1' },
    ],
  }),
  makeEntity({
    id: 'm3',
    kind: 'machine',
    name: 'fileshare',
    subtitle: '10.10.14.22 · workgroup',
    status: 'online',
    risk: 'medium',
    tags: ['smb', 'anonymous', 'no-domain'],
    firstSeen: '09:43:02',
    lastSeen: '10:16:41',
    props: [
      { label: 'IP', value: '10.10.14.22', mono: true },
      { label: 'Hostname', value: 'FILESHARE' },
      { label: 'OS', value: 'Windows Server 2019' },
      { label: 'Domain', value: '— (workgroup)' },
      { label: 'Shares', value: 'public, backups, hr$' },
      { label: 'Access', value: 'anonymous read' },
    ],
    relations: [
      { kind: 'service', label: '445/tcp SMB', id: 's1' },
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
    ],
  }),
  makeEntity({
    id: 'm4',
    kind: 'machine',
    name: 'dev-linux-04',
    subtitle: '10.10.14.31 · DEV.ACME.INTERNAL',
    status: 'online',
    risk: 'low',
    tags: ['linux', 'ssh'],
    firstSeen: '09:44:19',
    lastSeen: '10:11:09',
    props: [
      { label: 'IP', value: '10.10.14.31', mono: true },
      { label: 'Hostname', value: 'dev-linux-04' },
      { label: 'OS', value: 'Ubuntu 24.04' },
      { label: 'Domain', value: 'DEV.ACME.INTERNAL' },
      { label: 'Kernel', value: '6.8.0-45-generic', mono: true },
      { label: 'Access', value: 'none' },
    ],
    relations: [
      { kind: 'service', label: '22/tcp SSH', id: 's4' },
      { kind: 'subdomain', label: 'dev.acme.internal', id: 'd2' },
    ],
  }),
  makeEntity({
    id: 'm5',
    kind: 'machine',
    name: 'vpn-edge',
    subtitle: '10.10.14.1 · ACME.INTERNAL',
    status: 'online',
    risk: 'high',
    tags: ['gateway', 'vpn'],
    firstSeen: '09:41:58',
    lastSeen: '10:18:10',
    props: [
      { label: 'IP', value: '10.10.14.1', mono: true },
      { label: 'Hostname', value: 'vpn-edge.acme.internal' },
      { label: 'OS', value: 'FortiOS 7.2' },
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Ports', value: '443, 10443' },
      { label: 'Access', value: 'none' },
    ],
    relations: [
      { kind: 'subdomain', label: 'vpn.acme.internal', id: 'd3' },
      { kind: 'service', label: '443/tcp HTTPS', id: 's6' },
    ],
  }),
  makeEntity({
    id: 'm6',
    kind: 'machine',
    name: 'legacy-app',
    subtitle: '10.10.14.44 · workgroup',
    status: 'offline',
    risk: 'medium',
    tags: ['legacy', 'tomcat', 'no-domain'],
    firstSeen: '09:52:37',
    lastSeen: '10:02:18',
    props: [
      { label: 'IP', value: '10.10.14.44', mono: true },
      { label: 'Hostname', value: 'legacy-app' },
      { label: 'OS', value: 'Unknown' },
      { label: 'Domain', value: '— (workgroup)' },
      { label: 'Ports', value: '8080' },
    ],
    relations: [{ kind: 'service', label: '8080/tcp HTTP', id: 's7' }],
  }),
  makeEntity({
    id: 'm7',
    kind: 'machine',
    name: 'web-standalone',
    subtitle: '10.10.14.80 · workgroup · 2 web ports',
    status: 'online',
    risk: 'high',
    tags: ['http', 'two-webs', 'no-domain', 'ffuf'],
    firstSeen: '10:06:10',
    lastSeen: '10:18:10',
    props: [
      { label: 'IP', value: '10.10.14.80', mono: true },
      { label: 'Hostname', value: 'web-standalone' },
      { label: 'OS', value: 'Ubuntu 22.04' },
      { label: 'Domain', value: '— (workgroup)' },
      { label: 'Ports', value: '80, 8080' },
      { label: 'Web roots', value: '2' },
      { label: 'Paths found', value: '48' },
    ],
    relations: [
      { kind: 'service', label: '80/tcp HTTP', id: 's8' },
      { kind: 'service', label: '8080/tcp HTTP', id: 's9' },
    ],
  }),
  makeEntity({
    id: 'm8',
    kind: 'machine',
    name: 'intranet-web',
    subtitle: '10.10.14.90 · INTRANET.ACME.INTERNAL',
    status: 'online',
    risk: 'high',
    tags: ['http', 'intranet'],
    firstSeen: '10:08:22',
    lastSeen: '10:18:10',
    props: [
      { label: 'IP', value: '10.10.14.90', mono: true },
      { label: 'Hostname', value: 'intranet-web' },
      { label: 'OS', value: 'Debian 12' },
      { label: 'Domain', value: 'INTRANET.ACME.INTERNAL' },
      { label: 'Ports', value: '443' },
    ],
    relations: [
      { kind: 'subdomain', label: 'intranet.acme.internal', id: 'd4' },
      { kind: 'service', label: '443/tcp HTTPS', id: 's11' },
    ],
  }),
  makeEntity({
    id: 'm9',
    kind: 'machine',
    name: 'api-node',
    subtitle: '10.10.14.91 · API.ACME-CORP.COM',
    status: 'online',
    risk: 'medium',
    tags: ['api', 'node'],
    firstSeen: '10:09:02',
    lastSeen: '10:18:10',
    props: [
      { label: 'IP', value: '10.10.14.91', mono: true },
      { label: 'Hostname', value: 'api-node' },
      { label: 'OS', value: 'Alpine 3.20' },
      { label: 'Domain', value: 'API.ACME-CORP.COM' },
      { label: 'Ports', value: '8000' },
    ],
    relations: [
      { kind: 'subdomain', label: 'api.acme-corp.com', id: 'd8' },
      { kind: 'service', label: '8000/tcp HTTP', id: 's12' },
    ],
  }),
  makeEntity({
    id: 'm10',
    kind: 'machine',
    name: 'git-server',
    subtitle: '10.10.14.92 · GIT.INTERNAL.LAB',
    status: 'owned',
    risk: 'high',
    tags: ['git', 'ssh', 'http'],
    firstSeen: '10:10:14',
    lastSeen: '10:18:10',
    props: [
      { label: 'IP', value: '10.10.14.92', mono: true },
      { label: 'Hostname', value: 'git-server' },
      { label: 'OS', value: 'Ubuntu 24.04' },
      { label: 'Domain', value: 'GIT.INTERNAL.LAB' },
      { label: 'Ports', value: '22, 3000' },
    ],
    relations: [
      { kind: 'subdomain', label: 'git.internal.lab', id: 'd10' },
      { kind: 'service', label: '3000/tcp HTTP', id: 's13' },
      { kind: 'service', label: '22/tcp SSH', id: 's14' },
      { kind: 'credential', label: 'deploy', id: 'c4' },
    ],
  }),

  // ── Domains and subdomains ──────────────────────────────────────────────
  makeEntity({
    id: 'd1',
    kind: 'domain',
    name: 'acme.internal',
    subtitle: 'AD domain · 5 subdomains',
    status: 'online',
    risk: 'high',
    tags: ['active-directory', 'root-domain'],
    firstSeen: '09:41:33',
    lastSeen: '10:18:04',
    props: [
      { label: 'FQDN', value: 'acme.internal', mono: true },
      { label: 'DC', value: 'dc01.acme.internal' },
      { label: 'Subdomains', value: '4' },
      { label: 'Hosts', value: '5' },
      { label: 'Users', value: '128' },
      { label: 'Kerberoast', value: '3 candidates' },
    ],
    relations: [
      { kind: 'machine', label: 'dc01', id: 'm2' },
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'user', label: 'j.doe', id: 'u1' },
    ],
  }),
  makeEntity({
    id: 'd2',
    kind: 'subdomain',
    name: 'dev.acme.internal',
    subtitle: 'dev zone · 2 hosts · 4 paths',
    status: 'online',
    risk: 'medium',
    tags: ['dev', 'web'],
    parentId: 'd1',
    props: [
      { label: 'FQDN', value: 'dev.acme.internal', mono: true },
      { label: 'Parent', value: 'acme.internal' },
      { label: 'Hosts', value: '2' },
      { label: 'Web paths', value: '4' },
    ],
    relations: [{ kind: 'machine', label: 'dev-linux-04', id: 'm4' }],
  }),
  makeEntity({
    id: 'd3',
    kind: 'subdomain',
    name: 'vpn.acme.internal',
    subtitle: 'vpn portal · 4 paths',
    status: 'online',
    risk: 'high',
    tags: ['vpn', 'web'],
    parentId: 'd1',
    props: [
      { label: 'FQDN', value: 'vpn.acme.internal', mono: true },
      { label: 'Parent', value: 'acme.internal' },
      { label: 'Web paths', value: '4' },
      { label: 'TLS', value: 'TLS 1.3' },
    ],
    relations: [{ kind: 'machine', label: 'vpn-edge', id: 'm5' }],
  }),
  makeEntity({
    id: 'd4',
    kind: 'subdomain',
    name: 'intranet.acme.internal',
    subtitle: 'intranet · 5 paths',
    status: 'online',
    risk: 'high',
    tags: ['intranet', 'web'],
    parentId: 'd1',
    props: [
      { label: 'FQDN', value: 'intranet.acme.internal', mono: true },
      { label: 'Parent', value: 'acme.internal' },
      { label: 'Web paths', value: '5' },
      { label: 'Auth', value: 'forms + SSO' },
    ],
    relations: [{ kind: 'machine', label: 'intranet-web', id: 'm8' }],
  }),
  makeEntity({
    id: 'd5',
    kind: 'subdomain',
    name: 'mail.acme.internal',
    subtitle: 'mail · 4 paths',
    status: 'online',
    risk: 'medium',
    tags: ['mail', 'exchange'],
    parentId: 'd1',
    props: [
      { label: 'FQDN', value: 'mail.acme.internal', mono: true },
      { label: 'Parent', value: 'acme.internal' },
      { label: 'Web paths', value: '4' },
      { label: 'Product', value: 'Exchange 2019' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'd6',
    kind: 'domain',
    name: 'acme-corp.com',
    subtitle: 'public domain · 2 subdomains',
    status: 'online',
    risk: 'medium',
    tags: ['public', 'root-domain'],
    props: [
      { label: 'FQDN', value: 'acme-corp.com', mono: true },
      { label: 'Subdomains', value: '2' },
      { label: 'Hosts', value: '2' },
      { label: 'DNS', value: 'Cloudflare' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'd7',
    kind: 'subdomain',
    name: 'www.acme-corp.com',
    subtitle: 'public site · 5 paths',
    status: 'online',
    risk: 'low',
    tags: ['www', 'public'],
    parentId: 'd6',
    props: [
      { label: 'FQDN', value: 'www.acme-corp.com', mono: true },
      { label: 'Parent', value: 'acme-corp.com' },
      { label: 'Web paths', value: '5' },
      { label: 'CDN', value: 'Cloudflare' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'd8',
    kind: 'subdomain',
    name: 'api.acme-corp.com',
    subtitle: 'public API · 5 paths',
    status: 'online',
    risk: 'high',
    tags: ['api', 'public'],
    parentId: 'd6',
    props: [
      { label: 'FQDN', value: 'api.acme-corp.com', mono: true },
      { label: 'Parent', value: 'acme-corp.com' },
      { label: 'Web paths', value: '5' },
      { label: 'Auth', value: 'bearer token' },
    ],
    relations: [{ kind: 'machine', label: 'api-node', id: 'm9' }],
  }),
  makeEntity({
    id: 'd9',
    kind: 'domain',
    name: 'internal.lab',
    subtitle: 'lab domain · 1 subdomain',
    status: 'online',
    risk: 'medium',
    tags: ['lab', 'root-domain'],
    props: [
      { label: 'FQDN', value: 'internal.lab', mono: true },
      { label: 'Subdomains', value: '1' },
      { label: 'Hosts', value: '1' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'd10',
    kind: 'subdomain',
    name: 'git.internal.lab',
    subtitle: 'git host · 5 paths',
    status: 'online',
    risk: 'high',
    tags: ['git', 'repo'],
    parentId: 'd9',
    props: [
      { label: 'FQDN', value: 'git.internal.lab', mono: true },
      { label: 'Parent', value: 'internal.lab' },
      { label: 'Web paths', value: '5' },
      { label: 'Product', value: 'Gitea 1.22' },
    ],
    relations: [{ kind: 'machine', label: 'git-server', id: 'm10' }],
  }),

  // ── Services ────────────────────────────────────────────────────────────
  makeEntity({
    id: 's1',
    kind: 'service',
    name: '445/tcp SMB',
    subtitle: 'fileshare · anonymous read',
    parentId: 'm3',
    risk: 'medium',
    tags: ['smb'],
    firstSeen: '09:43:10',
    lastSeen: '10:16:41',
    props: [
      { label: 'Port', value: '445/tcp', mono: true },
      { label: 'Product', value: 'Microsoft SMB' },
      { label: 'Version', value: '3.1.1' },
      { label: 'Auth', value: 'anonymous' },
      { label: 'Shares', value: 'public, backups, hr$' },
    ],
    relations: [{ kind: 'machine', label: 'fileshare', id: 'm3' }],
  }),
  makeEntity({
    id: 's2',
    kind: 'service',
    name: '88/tcp Kerberos',
    subtitle: 'dc01 · kerberoastable',
    parentId: 'm2',
    risk: 'high',
    tags: ['kerberos', 'ad'],
    firstSeen: '09:42:20',
    lastSeen: '10:17:52',
    props: [
      { label: 'Port', value: '88/tcp', mono: true },
      { label: 'Realm', value: 'ACME.INTERNAL' },
      { label: 'Accounts', value: '3 SPN candidates' },
    ],
    relations: [{ kind: 'machine', label: 'dc01', id: 'm2' }],
  }),
  makeEntity({
    id: 's3',
    kind: 'service',
    name: '3389/tcp RDP',
    subtitle: 'ws-ops-01 · NLA enabled',
    parentId: 'm1',
    risk: 'medium',
    tags: ['rdp'],
    firstSeen: '09:42:24',
    lastSeen: '10:18:03',
    props: [
      { label: 'Port', value: '3389/tcp', mono: true },
      { label: 'NLA', value: 'enabled' },
      { label: 'Product', value: 'Microsoft Terminal Services' },
    ],
    relations: [{ kind: 'machine', label: 'ws-ops-01', id: 'm1' }],
  }),
  makeEntity({
    id: 's4',
    kind: 'service',
    name: '22/tcp SSH',
    subtitle: 'dev-linux-04 · OpenSSH 9.6',
    parentId: 'm4',
    risk: 'low',
    tags: ['ssh'],
    firstSeen: '09:44:24',
    lastSeen: '10:11:09',
    props: [
      { label: 'Port', value: '22/tcp', mono: true },
      { label: 'Product', value: 'OpenSSH 9.6p1' },
      { label: 'Auth', value: 'publickey, password' },
    ],
    relations: [{ kind: 'machine', label: 'dev-linux-04', id: 'm4' }],
  }),
  makeEntity({
    id: 's5',
    kind: 'service',
    name: '445/tcp SMB',
    subtitle: 'ws-ops-01 · signing required',
    parentId: 'm1',
    risk: 'low',
    tags: ['smb'],
    firstSeen: '09:42:31',
    lastSeen: '10:18:03',
    props: [
      { label: 'Port', value: '445/tcp', mono: true },
      { label: 'Signing', value: 'required' },
      { label: 'SMB', value: '3.1.1' },
    ],
    relations: [{ kind: 'machine', label: 'ws-ops-01', id: 'm1' }],
  }),
  makeEntity({
    id: 's6',
    kind: 'service',
    name: '443/tcp HTTPS',
    subtitle: 'vpn-edge · FortiOS',
    parentId: 'm5',
    risk: 'high',
    tags: ['vpn', 'tls'],
    firstSeen: '09:41:59',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '443/tcp', mono: true },
      { label: 'Product', value: 'FortiOS 7.2' },
      { label: 'TLS', value: 'TLS 1.3' },
    ],
    relations: [{ kind: 'machine', label: 'vpn-edge', id: 'm5' }],
  }),
  makeEntity({
    id: 's7',
    kind: 'service',
    name: '8080/tcp HTTP',
    subtitle: 'legacy-app · tomcat',
    parentId: 'm6',
    risk: 'medium',
    tags: ['http', 'tomcat'],
    firstSeen: '09:52:44',
    lastSeen: '10:02:18',
    props: [
      { label: 'Port', value: '8080/tcp', mono: true },
      { label: 'Product', value: 'Apache Tomcat' },
      { label: 'Version', value: '9.0.31 (candidate)' },
    ],
    relations: [{ kind: 'machine', label: 'legacy-app', id: 'm6' }],
  }),
  makeEntity({
    id: 's8',
    kind: 'service',
    name: '80/tcp HTTP',
    subtitle: 'web-standalone · root web',
    parentId: 'm7',
    risk: 'high',
    tags: ['http', 'web', 'root'],
    firstSeen: '10:06:15',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '80/tcp', mono: true },
      { label: 'Product', value: 'nginx 1.24' },
      { label: 'Title', value: 'ACME Ops Portal' },
      { label: 'Paths', value: '37 discovered' },
      { label: 'Root', value: '/' },
    ],
    relations: [{ kind: 'machine', label: 'web-standalone', id: 'm7' }],
  }),
  makeEntity({
    id: 's9',
    kind: 'service',
    name: '8080/tcp HTTP',
    subtitle: 'web-standalone · alt web',
    parentId: 'm7',
    risk: 'high',
    tags: ['http', 'web', 'alt-port'],
    firstSeen: '10:06:18',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '8080/tcp', mono: true },
      { label: 'Product', value: 'Jetty 11' },
      { label: 'Title', value: 'ACME Internal App' },
      { label: 'Paths', value: '11 discovered' },
      { label: 'Root', value: '/' },
    ],
    relations: [{ kind: 'machine', label: 'web-standalone', id: 'm7' }],
  }),
  makeEntity({
    id: 's10',
    kind: 'service',
    name: '389/tcp LDAP',
    subtitle: 'dc01 · anonymous bind',
    parentId: 'm2',
    risk: 'medium',
    tags: ['ldap', 'ad'],
    firstSeen: '09:42:40',
    lastSeen: '10:17:52',
    props: [
      { label: 'Port', value: '389/tcp', mono: true },
      { label: 'Base DN', value: 'DC=acme,DC=internal' },
      { label: 'Bind', value: 'anonymous allowed' },
    ],
    relations: [{ kind: 'machine', label: 'dc01', id: 'm2' }],
  }),
  makeEntity({
    id: 's11',
    kind: 'service',
    name: '443/tcp HTTPS',
    subtitle: 'intranet-web · SSO',
    parentId: 'm8',
    risk: 'high',
    tags: ['https', 'intranet'],
    firstSeen: '10:08:24',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '443/tcp', mono: true },
      { label: 'Product', value: 'Caddy 2.8' },
      { label: 'Auth', value: 'forms + SSO' },
      { label: 'Paths', value: '5 discovered' },
    ],
    relations: [{ kind: 'machine', label: 'intranet-web', id: 'm8' }],
  }),
  makeEntity({
    id: 's12',
    kind: 'service',
    name: '8000/tcp HTTP',
    subtitle: 'api-node · public API',
    parentId: 'm9',
    risk: 'medium',
    tags: ['http', 'api'],
    firstSeen: '10:09:05',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '8000/tcp', mono: true },
      { label: 'Product', value: 'FastAPI' },
      { label: 'Docs', value: '/docs exposed' },
      { label: 'Paths', value: '5 discovered' },
    ],
    relations: [{ kind: 'machine', label: 'api-node', id: 'm9' }],
  }),
  makeEntity({
    id: 's13',
    kind: 'service',
    name: '3000/tcp HTTP',
    subtitle: 'git-server · Gitea',
    parentId: 'm10',
    risk: 'high',
    tags: ['http', 'git'],
    firstSeen: '10:10:20',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '3000/tcp', mono: true },
      { label: 'Product', value: 'Gitea 1.22' },
      { label: 'Paths', value: '5 discovered' },
    ],
    relations: [{ kind: 'machine', label: 'git-server', id: 'm10' }],
  }),
  makeEntity({
    id: 's14',
    kind: 'service',
    name: '22/tcp SSH',
    subtitle: 'git-server · admin shell',
    parentId: 'm10',
    risk: 'medium',
    tags: ['ssh'],
    firstSeen: '10:10:22',
    lastSeen: '10:18:10',
    props: [
      { label: 'Port', value: '22/tcp', mono: true },
      { label: 'Product', value: 'OpenSSH 9.6p1' },
      { label: 'Access', value: 'key (deploy)' },
    ],
    relations: [{ kind: 'machine', label: 'git-server', id: 'm10' }],
  }),

  // ── Users / people ──────────────────────────────────────────────────────
  makeEntity({
    id: 'u1',
    kind: 'user',
    name: 'j.doe',
    subtitle: 'ACME\\j.doe · Domain Admin',
    risk: 'critical',
    tags: ['domain-admin'],
    firstSeen: '09:58:11',
    lastSeen: '10:15:22',
    props: [
      { label: 'Account', value: 'ACME\\j.doe', mono: true },
      { label: 'Groups', value: 'Domain Admins, IT' },
      { label: 'Logon', value: '09:12:40' },
      { label: 'MFA', value: 'no' },
    ],
    relations: [
      { kind: 'credential', label: 'j.doe', id: 'c2' },
      { kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' },
    ],
  }),
  makeEntity({
    id: 'u2',
    kind: 'user',
    name: 'svc_backup',
    subtitle: 'service account · password reuse',
    risk: 'critical',
    tags: ['service-account'],
    firstSeen: '10:01:12',
    lastSeen: '10:18:03',
    props: [
      { label: 'Account', value: 'ACME\\svc_backup', mono: true },
      { label: 'Groups', value: 'Backup Operators' },
      { label: 'SPN', value: 'HOST/ws-ops-01' },
      { label: 'Reuse', value: '2 hosts' },
    ],
    relations: [
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'machine', label: 'fileshare', id: 'm3' },
    ],
  }),
  makeEntity({
    id: 'u3',
    kind: 'user',
    name: 'admin',
    subtitle: 'local admin · ws-ops-01',
    risk: 'high',
    tags: ['local-admin'],
    firstSeen: '10:02:04',
    lastSeen: '10:17:44',
    props: [
      { label: 'Account', value: 'WS-OPS-01\\admin', mono: true },
      { label: 'Groups', value: 'Administrators' },
      { label: 'Source', value: 'DPAPI dump' },
    ],
    relations: [
      { kind: 'credential', label: 'admin', id: 'c3' },
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
    ],
  }),
  makeEntity({
    id: 'u4',
    kind: 'user',
    name: 'deploy',
    subtitle: 'CI account · git-server',
    risk: 'high',
    tags: ['ci', 'ssh'],
    firstSeen: '10:10:31',
    lastSeen: '10:18:10',
    props: [
      { label: 'Account', value: 'git\\deploy', mono: true },
      { label: 'Access', value: 'git + SSH' },
      { label: 'Key', value: 'id_ed25519' },
    ],
    relations: [
      { kind: 'credential', label: 'deploy', id: 'c4' },
      { kind: 'machine', label: 'git-server', id: 'm10' },
    ],
  }),
  makeEntity({
    id: 'u5',
    kind: 'user',
    name: 'maria.g',
    subtitle: 'ACME\\maria.g · Helpdesk',
    risk: 'medium',
    tags: ['helpdesk'],
    firstSeen: '09:59:03',
    lastSeen: '10:12:18',
    props: [
      { label: 'Account', value: 'ACME\\maria.g', mono: true },
      { label: 'Groups', value: 'Helpdesk' },
      { label: 'MFA', value: 'enabled' },
    ],
    relations: [
      { kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' },
      { kind: 'hash', label: 'krb5asrep maria.g', id: 'h3' },
    ],
  }),
  makeEntity({
    id: 'per1',
    kind: 'person',
    name: 'John Doe',
    subtitle: 'j.doe · IT · ACME',
    risk: 'medium',
    tags: ['employee'],
    props: [
      { label: 'Email', value: 'j.doe@acme.internal' },
      { label: 'Department', value: 'IT' },
      { label: 'Accounts', value: 'j.doe' },
    ],
    relations: [{ kind: 'user', label: 'j.doe', id: 'u1' }],
  }),
  makeEntity({
    id: 'per2',
    kind: 'person',
    name: 'Maria Garcia',
    subtitle: 'maria.g · Helpdesk · ACME',
    risk: 'low',
    tags: ['employee'],
    props: [
      { label: 'Email', value: 'maria.g@acme.internal' },
      { label: 'Department', value: 'Helpdesk' },
      { label: 'Accounts', value: 'maria.g' },
    ],
    relations: [{ kind: 'user', label: 'maria.g', id: 'u5' }],
  }),

  // ── Credentials / hashes ────────────────────────────────────────────────
  makeEntity({
    id: 'c1',
    kind: 'credential',
    name: 'svc_backup',
    subtitle: 'NTLM hash · reused',
    risk: 'critical',
    tags: ['ntlm', 'service'],
    firstSeen: '10:01:12',
    lastSeen: '10:18:03',
    props: [
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Type', value: 'NTLM hash' },
      { label: 'Hash', value: 'aad3b…b4e9:9f1c…73aa', mono: true },
      { label: 'Reuse', value: '2 hosts' },
    ],
    relations: [
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'machine', label: 'fileshare', id: 'm3' },
      { kind: 'user', label: 'svc_backup', id: 'u2' },
    ],
  }),
  makeEntity({
    id: 'c2',
    kind: 'credential',
    name: 'j.doe',
    subtitle: 'password · valid',
    risk: 'high',
    tags: ['password', 'user'],
    firstSeen: '09:58:40',
    lastSeen: '10:15:22',
    props: [
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Type', value: 'Password' },
      { label: 'Valid on', value: 'dc01, ws-ops-01' },
      { label: 'MFA', value: 'no' },
    ],
    relations: [
      { kind: 'machine', label: 'dc01', id: 'm2' },
      { kind: 'user', label: 'j.doe', id: 'u1' },
    ],
  }),
  makeEntity({
    id: 'c3',
    kind: 'credential',
    name: 'admin',
    subtitle: 'password · local admin',
    risk: 'high',
    tags: ['password', 'local'],
    firstSeen: '10:02:10',
    lastSeen: '10:17:44',
    props: [
      { label: 'Host', value: 'WS-OPS-01' },
      { label: 'Type', value: 'Password' },
      { label: 'Source', value: 'DPAPI' },
      { label: 'Valid', value: 'yes' },
    ],
    relations: [
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'user', label: 'admin', id: 'u3' },
    ],
  }),
  makeEntity({
    id: 'c4',
    kind: 'credential',
    name: 'deploy',
    subtitle: 'SSH private key · valid',
    risk: 'high',
    tags: ['ssh', 'key'],
    firstSeen: '10:10:40',
    lastSeen: '10:18:10',
    props: [
      { label: 'User', value: 'git\\deploy' },
      { label: 'Type', value: 'SSH key' },
      { label: 'Key', value: 'id_ed25519 (unencrypted)', mono: true },
      { label: 'Valid on', value: 'git-server' },
    ],
    relations: [
      { kind: 'machine', label: 'git-server', id: 'm10' },
      { kind: 'user', label: 'deploy', id: 'u4' },
    ],
  }),
  makeEntity({
    id: 'pw1',
    kind: 'password',
    name: 'Summer2025!',
    subtitle: 'password · j.doe',
    risk: 'high',
    tags: ['password', 'reused'],
    firstSeen: '09:58:40',
    lastSeen: '10:15:22',
    props: [
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Value', value: 'Summer2025!', mono: true },
      { label: 'Source', value: 'credential dump' },
      { label: 'Reuse', value: '2 accounts' },
    ],
    relations: [
      { kind: 'user', label: 'j.doe', id: 'u1' },
      { kind: 'credential', label: 'j.doe', id: 'c2' },
    ],
  }),
  makeEntity({
    id: 'pw2',
    kind: 'password',
    name: 'Acme#2024',
    subtitle: 'password · service account',
    risk: 'critical',
    tags: ['password', 'service'],
    firstSeen: '10:01:12',
    lastSeen: '10:18:03',
    props: [
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Value', value: 'Acme#2024', mono: true },
      { label: 'Source', value: 'SMB share' },
      { label: 'Reuse', value: 'ws-ops-01, fileshare' },
    ],
    relations: [
      { kind: 'user', label: 'svc_backup', id: 'u2' },
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
    ],
  }),
  makeEntity({
    id: 'pw3',
    kind: 'password',
    name: 'Backup!2025',
    subtitle: 'password · backup operator',
    risk: 'high',
    tags: ['password', 'backup'],
    firstSeen: '10:02:10',
    lastSeen: '10:17:44',
    props: [
      { label: 'Domain', value: 'ACME.INTERNAL' },
      { label: 'Value', value: 'Backup!2025', mono: true },
      { label: 'Source', value: 'notes/ops.txt' },
      { label: 'Policy', value: 'rotated every 180 days' },
    ],
    relations: [
      { kind: 'user', label: 'svc_backup', id: 'u2' },
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
    ],
  }),
  makeEntity({
    id: 'h1',
    kind: 'hash',
    name: 'krb5tgs · svc_sql',
    subtitle: 'kerberoast · queued',
    risk: 'high',
    tags: ['kerberoast', 'tgs'],
    firstSeen: '10:04:51',
    lastSeen: '10:04:51',
    props: [
      { label: 'Type', value: 'krb5tgs' },
      { label: 'Account', value: 'svc_sql' },
      { label: 'Hashcat', value: '#13100' },
      { label: 'Status', value: 'queued' },
    ],
    relations: [
      { kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' },
      { kind: 'rule', label: 'best64.rule', id: 'rule1' },
    ],
  }),
  makeEntity({
    id: 'h2',
    kind: 'hash',
    name: 'NTLM · admin',
    subtitle: 'DPAPI dump · cracked',
    risk: 'critical',
    tags: ['ntlm', 'cracked'],
    firstSeen: '10:02:10',
    lastSeen: '10:02:10',
    props: [
      { label: 'Type', value: 'NTLM' },
      { label: 'Account', value: 'admin' },
      { label: 'Hashcat', value: '#1000' },
      { label: 'Status', value: 'cracked' },
    ],
    relations: [
      { kind: 'credential', label: 'admin', id: 'c3' },
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
    ],
  }),
  makeEntity({
    id: 'h3',
    kind: 'hash',
    name: 'krb5asrep · maria.g',
    subtitle: 'AS-REP roast · uncracked',
    risk: 'medium',
    tags: ['asreproast'],
    firstSeen: '10:12:18',
    lastSeen: '10:12:18',
    props: [
      { label: 'Type', value: 'krb5asrep' },
      { label: 'Account', value: 'maria.g' },
      { label: 'Hashcat', value: '#18200' },
      { label: 'Status', value: 'uncracked' },
    ],
    relations: [{ kind: 'user', label: 'maria.g', id: 'u5' }],
  }),

  // ── Dictionaries / rules / handshakes ───────────────────────────────────
  makeEntity({
    id: 'dict1',
    kind: 'dictionary',
    name: 'rockyou.txt',
    subtitle: '14,344,391 lines · 133 MB',
    risk: 'low',
    tags: ['wordlist', 'common'],
    props: [
      { label: 'Path', value: '~/.local/share/elwand/lst/rockyou.txt', mono: true },
      { label: 'Lines', value: '14,344,391', mono: true },
      { label: 'Size', value: '133 MB' },
      { label: 'Source', value: 'system' },
    ],
    relations: [
      { kind: 'rule', label: 'best64.rule', id: 'rule1' },
      { kind: 'handshake', label: 'ACME-WIFI', id: 'hs1' },
    ],
  }),
  makeEntity({
    id: 'dict2',
    kind: 'dictionary',
    name: 'acme-words.txt',
    subtitle: '2,341 lines · custom',
    risk: 'low',
    tags: ['wordlist', 'custom'],
    props: [
      { label: 'Path', value: 'sessions/03/dictionaries/acme-words.txt', mono: true },
      { label: 'Lines', value: '2,341', mono: true },
      { label: 'Size', value: '38 KB' },
      { label: 'Source', value: 'DICMA' },
    ],
    relations: [{ kind: 'rule', label: 'custom-acme.rule', id: 'rule3' }],
  }),
  makeEntity({
    id: 'dict3',
    kind: 'dictionary',
    name: 'usernames.txt',
    subtitle: '1,204 lines · harvested',
    risk: 'low',
    tags: ['wordlist', 'usernames'],
    props: [
      { label: 'Path', value: 'sessions/03/dictionaries/usernames.txt', mono: true },
      { label: 'Lines', value: '1,204', mono: true },
      { label: 'Source', value: 'ldap + smb' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'rule1',
    kind: 'rule',
    name: 'best64.rule',
    subtitle: '77 rules · hashcat',
    risk: 'low',
    tags: ['hashcat', 'rule'],
    props: [
      { label: 'Path', value: 'rules/best64.rule', mono: true },
      { label: 'Rules', value: '77', mono: true },
      { label: 'Engine', value: 'hashcat' },
    ],
    relations: [{ kind: 'dictionary', label: 'rockyou.txt', id: 'dict1' }],
  }),
  makeEntity({
    id: 'rule2',
    kind: 'rule',
    name: 'd3ad0ne.rule',
    subtitle: '34,341 rules · hashcat',
    risk: 'low',
    tags: ['hashcat', 'rule'],
    props: [
      { label: 'Path', value: 'rules/d3ad0ne.rule', mono: true },
      { label: 'Rules', value: '34,341', mono: true },
      { label: 'Engine', value: 'hashcat' },
    ],
    relations: [],
  }),
  makeEntity({
    id: 'rule3',
    kind: 'rule',
    name: 'custom-acme.rule',
    subtitle: '42 rules · DICMA',
    risk: 'low',
    tags: ['custom', 'rule'],
    props: [
      { label: 'Path', value: 'sessions/03/rules/custom-acme.rule', mono: true },
      { label: 'Rules', value: '42', mono: true },
      { label: 'Source', value: 'DICMA' },
    ],
    relations: [{ kind: 'dictionary', label: 'acme-words.txt', id: 'dict2' }],
  }),
  makeEntity({
    id: 'hs1',
    kind: 'handshake',
    name: 'ACME-WIFI',
    subtitle: 'WPA2 · cracked',
    risk: 'high',
    tags: ['wifi', 'wpa2', 'cracked'],
    props: [
      { label: 'BSSID', value: 'aa:bb:cc:11:22:33', mono: true },
      { label: 'Channel', value: '6' },
      { label: 'Clients', value: '3' },
      { label: 'Status', value: 'cracked' },
    ],
    relations: [{ kind: 'dictionary', label: 'rockyou.txt', id: 'dict1' }],
  }),
  makeEntity({
    id: 'hs2',
    kind: 'handshake',
    name: 'GuestNet',
    subtitle: 'WPA2 · uncracked',
    risk: 'medium',
    tags: ['wifi', 'wpa2'],
    props: [
      { label: 'BSSID', value: 'aa:bb:cc:44:55:66', mono: true },
      { label: 'Channel', value: '11' },
      { label: 'Clients', value: '1' },
      { label: 'Status', value: 'uncracked' },
    ],
    relations: [],
  }),

  // ── Shells / POCs / reports ─────────────────────────────────────────────
  makeEntity({
    id: 'sh1',
    kind: 'shell',
    name: 'reverse · ws-ops-01',
    subtitle: 'SYSTEM · 10.10.14.7:4444',
    status: 'owned',
    risk: 'high',
    tags: ['reverse', 'windows'],
    props: [
      { label: 'Host', value: 'ws-ops-01', mono: true },
      { label: 'User', value: 'NT AUTHORITY\\SYSTEM' },
      { label: 'Type', value: 'reverse shell' },
      { label: 'Listener', value: '4444' },
    ],
    relations: [
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'user', label: 'admin', id: 'u3' },
    ],
  }),
  makeEntity({
    id: 'sh2',
    kind: 'shell',
    name: 'SSH · dev-linux-04',
    subtitle: 'deploy@dev-linux-04 · active',
    status: 'owned',
    risk: 'medium',
    tags: ['ssh', 'linux'],
    props: [
      { label: 'Host', value: 'dev-linux-04', mono: true },
      { label: 'User', value: 'deploy' },
      { label: 'Type', value: 'SSH' },
      { label: 'Port', value: '22' },
    ],
    relations: [
      { kind: 'machine', label: 'dev-linux-04', id: 'm4' },
      { kind: 'credential', label: 'deploy', id: 'c4' },
    ],
  }),
  makeEntity({
    id: 'sh3',
    kind: 'shell',
    name: 'WinRM · dc01',
    subtitle: 'j.doe · closed',
    status: 'offline',
    risk: 'medium',
    tags: ['winrm', 'windows'],
    props: [
      { label: 'Host', value: 'dc01', mono: true },
      { label: 'User', value: 'ACME\\j.doe' },
      { label: 'Type', value: 'WinRM' },
      { label: 'State', value: 'closed' },
    ],
    relations: [
      { kind: 'machine', label: 'dc01', id: 'm2' },
      { kind: 'credential', label: 'j.doe', id: 'c2' },
    ],
  }),
  makeEntity({
    id: 'poc1',
    kind: 'poc',
    name: 'smb_reuse.py',
    subtitle: 'Python · tested',
    risk: 'medium',
    tags: ['python', 'smb'],
    props: [
      { label: 'Path', value: 'sessions/03/pocs/smb_reuse.py', mono: true },
      { label: 'Language', value: 'Python' },
      { label: 'Status', value: 'tested' },
      { label: 'Target', value: 'ws-ops-01' },
    ],
    relations: [
      { kind: 'machine', label: 'ws-ops-01', id: 'm1' },
      { kind: 'credential', label: 'svc_backup', id: 'c1' },
    ],
  }),
  makeEntity({
    id: 'poc2',
    kind: 'poc',
    name: 'tomcat_probe.py',
    subtitle: 'Python · draft',
    risk: 'low',
    tags: ['python', 'tomcat'],
    props: [
      { label: 'Path', value: 'sessions/03/pocs/tomcat_probe.py', mono: true },
      { label: 'Language', value: 'Python' },
      { label: 'Status', value: 'draft' },
      { label: 'Target', value: 'legacy-app' },
    ],
    relations: [
      { kind: 'machine', label: 'legacy-app', id: 'm6' },
      { kind: 'service', label: '8080/tcp HTTP', id: 's7' },
    ],
  }),
  makeEntity({
    id: 'r1',
    kind: 'report',
    name: 'ACME Internal — Recon Summary',
    subtitle: 'Markdown · updated 10:18',
    risk: 'high',
    tags: ['markdown', 'recon'],
    props: [
      { label: 'Type', value: 'Markdown' },
      { label: 'Updated', value: '10:18' },
      { label: 'Hosts', value: '10' },
      { label: 'Paths', value: '48' },
    ],
    relations: [{ kind: 'domain', label: 'ACME.INTERNAL', id: 'd1' }],
  }),
  makeEntity({
    id: 'r2',
    kind: 'report',
    name: 'Kerberoast Candidates',
    subtitle: 'Table · updated 10:12',
    risk: 'high',
    tags: ['table', 'kerberos'],
    props: [
      { label: 'Type', value: 'Table' },
      { label: 'Updated', value: '10:12' },
      { label: 'Candidates', value: '3' },
    ],
    relations: [{ kind: 'hash', label: 'krb5tgs svc_sql', id: 'h1' }],
  }),
  makeEntity({
    id: 'r3',
    kind: 'report',
    name: 'Lateral Movement Paths',
    subtitle: 'Graph · updated 10:06',
    risk: 'high',
    tags: ['graph', 'paths'],
    props: [
      { label: 'Type', value: 'Graph' },
      { label: 'Updated', value: '10:06' },
      { label: 'Paths', value: '3' },
    ],
    relations: [{ kind: 'machine', label: 'ws-ops-01', id: 'm1' }],
  }),
  makeEntity({
    id: 'r4',
    kind: 'report',
    name: 'Web Surface — web-standalone',
    subtitle: 'Markdown · updated 10:15',
    risk: 'high',
    tags: ['markdown', 'web'],
    props: [
      { label: 'Type', value: 'Markdown' },
      { label: 'Updated', value: '10:15' },
      { label: 'Roots', value: '2' },
      { label: 'Paths', value: '48' },
    ],
    relations: [
      { kind: 'machine', label: 'web-standalone', id: 'm7' },
      { kind: 'service', label: '80/tcp HTTP', id: 's8' },
      { kind: 'service', label: '8080/tcp HTTP', id: 's9' },
    ],
  }),

  // ── Hierarchical web paths ─────────────────────────────────────────────
  ...webStandalone80Dirs,
  ...webStandalone8080Dirs,
  ...subdomainDirs,
];

export const reports: Report[] = [
  {
    id: 'r1',
    title: 'ACME Internal — Recon Summary',
    type: 'Markdown',
    updated: '10:18',
    summary: 'SMB surface, anonymous shares and credential reuse path.',
  },
  {
    id: 'r2',
    title: 'Kerberoast Candidates',
    type: 'Table',
    updated: '10:12',
    summary: 'Three SPN accounts exposed to offline cracking.',
  },
  {
    id: 'r3',
    title: 'Lateral Movement Paths',
    type: 'Graph',
    updated: '10:06',
    summary: 'Pivot routes from fileshare to ws-ops-01 and dc01.',
  },
  {
    id: 'r4',
    title: 'Web Surface — web-standalone',
    type: 'Markdown',
    updated: '10:15',
    summary: 'Two web roots on 10.10.14.80 with 48 discovered paths.',
  },
];

export const initialChat: ChatItem[] = [
  {
    kind: 'message',
    message: {
      id: 'sys-1',
      role: 'system',
      text: 'session 03 · acme-internal · agent ready',
      time: '09:41',
    },
  },
  {
    kind: 'message',
    message: {
      id: 'u-1',
      role: 'user',
      text: 'Enumerate the SMB surface on 10.10.14.0/24 and flag anything we can pivot through.',
      time: '09:42',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-1',
      name: 'nmap_scan',
      args: '--script smb-enum-shares,smb-os-discovery -p445 10.10.14.0/24',
      output:
        'Nmap scan report for 10.10.14.22 (fileshare)\n' +
        '  445/tcp open  microsoft-ds  Windows Server 2019\n' +
        '  smb-enum-shares:\n' +
        '    public    READ     (anonymous)\n' +
        '    backups   READ     (anonymous)\n' +
        '    hr$       NO ACCESS\n\n' +
        'Nmap scan report for 10.10.14.7 (ws-ops-01)\n' +
        '  445/tcp open  microsoft-ds  Windows 11 Pro 23H2\n' +
        '  signing: required\n\n' +
        '2 hosts with SMB exposed, 1 anonymous read path.',
      status: 'done',
      duration: '18.4s',
    },
  },
  {
    kind: 'message',
    message: {
      id: 'a-1',
      role: 'assistant',
      text:
        'SMB surface is small but the anonymous read on fileshare is the pivot.\n\n' +
        'Findings:\n' +
        '• fileshare exposes public and backups to anonymous users.\n' +
        '• ws-ops-01 requires SMB signing, so relay is not viable there.\n' +
        '• backups contains a service account hint (svc_backup).\n\n' +
        'Next: pull the share listing and check for credential material, then test reuse against ws-ops-01.',
      time: '09:42',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-2',
      name: 'smb_list',
      args: 'fileshare:/backups --recursive --max-depth 2',
      output:
        'backups/\n' +
        '  db/                2025-11-02  (3 files)\n' +
        '  scripts/           2025-10-14  (12 files)\n' +
        '  notes/ops.txt      2025-11-19  2.1 KB\n' +
        'extracted: notes/ops.txt (svc_backup password reference)',
      status: 'done',
      duration: '3.1s',
    },
  },
  {
    kind: 'message',
    message: {
      id: 'u-2',
      role: 'user',
      text: 'Now map the standalone web box on 10.10.14.80. Ports 80 and 8080, dump the roots and directories.',
      time: '10:06',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-3',
      name: 'ffuf',
      args: '-u http://10.10.14.80/FUZZ -w common.txt -mc 200,301,401,403',
      output:
        'admin          [Status: 200, Size: 2.1 KB]\n' +
        'api            [Status: 200, Size: 1.4 KB]\n' +
        'backup         [Status: 200, Size: 4.8 KB]\n' +
        'config         [Status: 403, Size: 0 B]\n' +
        '.env           [Status: 200, Size: 312 B]\n' +
        'database.sql   [Status: 200, Size: 48 MB]\n' +
        '... 31 more paths written to the session inventory.',
      status: 'done',
      duration: '42.7s',
    },
  },
  {
    kind: 'message',
    message: {
      id: 'a-2',
      role: 'assistant',
      text:
        'The standalone box is the richest surface so far.\n\n' +
        '• 80/tcp exposes 37 paths, including .env, database.sql and an admin panel.\n' +
        '• 8080/tcp exposes a second app with /app/debug and /admin behind 403.\n' +
        '• Both roots are now in the inventory tree under web-standalone.\n\n' +
        'Next: review the .env and database dump, then check whether the admin panel accepts the recovered service credentials.',
      time: '10:18',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-4',
      name: 'browser',
      args: 'api_log filter=account',
      output:
        'GET  /eco-eu/lvcom-clt-acount-eapi/v1/accounts/{id}/accountType  200  18ms\n' +
        'POST /eco-eu/lvcom-tkn-handlr-eapi/v1/esp-es/guest                200  41ms\n' +
        'GET  /eco-eu/lvcom-core-conf-eapi/v1/configuration/esp-es         200  63ms',
      status: 'done',
      duration: '0.4s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-5',
      name: 'bash',
      args: 'curl -s https://eu.louisvuitton.com/dispatch?noDRP=true',
      output:
        '{"domainName":"louisvuitton.com","locales":[27 entries]}\n' +
        'parsed 27 country locals · 4 new hosts written to inventory',
      status: 'done',
      duration: '1.2s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-6',
      name: 'manage_endpoint',
      args: 'add api.louisvuitton.com /eco-eu/lvcom-tkn-handlr-eapi/v1/context',
      output: 'Endpoint added to api.louisvuitton.com · 1 note attached.',
      status: 'done',
      duration: '0.1s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-7',
      name: 'manage_endpoint',
      args: 'add es.louisvuitton.com /content/louisvuitton/sitemap/esp_ES/*',
      output: '4 sitemap endpoints added · robots.txt notes attached.',
      status: 'done',
      duration: '0.1s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-8',
      name: 'read',
      args: 'reports/technologies.md offset=120 limit=40',
      output:
        '## 4. Internal routing convention\n' +
        'https://{eu|us}-api-prd-internal.example.internal:443/prd/...\n' +
        '... 38 more lines',
      status: 'done',
      duration: '0.1s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-9',
      name: 'edit',
      args: 'reports/technologies.md',
      output: 'Updated section 7.1 with 18 unauthenticated endpoints.',
      status: 'done',
      duration: '0.2s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-10',
      name: 'fuzz_start',
      args: 'method=dns target=api.louisvuitton.com wordlist=subdomains.txt',
      output: 'Fuzzing (dns) started · 30 workers · results saved to cache/fuzz.',
      status: 'done',
      duration: '0.1s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-11',
      name: 'check_fuzz_results',
      args: 'target=api.louisvuitton.com',
      output: "Machine 'api.louisvuitton.com' not found in inventory.",
      status: 'error',
      duration: '0.1s',
    },
  },
  {
    kind: 'tool',
    tool: {
      id: 't-12',
      name: 'progress_append',
      args: 'Mapeados 126 endpoints sin auth y 48 paths web',
      output: 'Progress appended.',
      status: 'done',
      duration: '0.1s',
    },
  },
];

export const initialTerminal: TermLine[] = [
  { id: 'l1', ts: '09:41:58', text: 'session 03 bootstrapped · workspace ~/.local/share/elwand/sessions/03', tone: 'muted' },
  { id: 'l2', ts: '09:42:02', text: 'nmap -sV -p445,3389,88,80,8080 10.10.14.0/24', tone: 'cmd' },
  { id: 'l3', ts: '09:42:19', text: '10 hosts up · 445, 3389, 88, 80, 8080 discovered', tone: 'ok' },
  { id: 'l4', ts: '09:43:10', text: 'smb-enum-shares fileshare → public READ, backups READ, hr$ NO ACCESS', tone: 'warn' },
  { id: 'l5', ts: '09:58:40', text: 'credential harvested · ACME\\j.doe (password)', tone: 'ok' },
  { id: 'l6', ts: '10:06:15', text: 'web-standalone 10.10.14.80 · nginx 1.24 · 80/tcp open', tone: 'ok' },
  { id: 'l7', ts: '10:06:18', text: 'web-standalone 10.10.14.80 · Jetty 11 · 8080/tcp open', tone: 'ok' },
  { id: 'l8', ts: '10:06:44', text: 'ffuf 80/tcp → 37 paths · admin, api, backup, .env, database.sql', tone: 'warn' },
  { id: 'l9', ts: '10:07:02', text: 'ffuf 8080/tcp → 11 paths · /app/debug, /admin (403)', tone: 'warn' },
  { id: 'l10', ts: '10:08:30', text: 'subdomain enum acme.internal → dev, vpn, intranet, mail', tone: 'ok' },
  { id: 'l11', ts: '10:09:05', text: 'subdomain enum acme-corp.com → www, api', tone: 'ok' },
  { id: 'l12', ts: '10:10:14', text: 'git.internal.lab → .git/config exposed (critical)', tone: 'err' },
  { id: 'l13', ts: '10:18:03', text: 'agent turn complete · inventory + 48 web paths written to session state', tone: 'ok' },
  { id: 'l14', ts: '10:18:04', text: '', tone: 'cmd' },
];

export const toolLog: ToolLogEntry[] = [
  { id: 'tl1', name: 'nmap_scan', args: '10.10.14.0/24', duration: '18.4s', status: 'ok' },
  { id: 'tl2', name: 'smb_list', args: 'fileshare:/backups', duration: '3.1s', status: 'ok' },
  { id: 'tl3', name: 'ffuf', args: 'http://10.10.14.80/FUZZ', duration: '42.7s', status: 'ok' },
  { id: 'tl4', name: 'ffuf', args: 'http://10.10.14.80:8080/FUZZ', duration: '31.2s', status: 'ok' },
  { id: 'tl5', name: 'subdomain_enum', args: 'acme.internal', duration: '8.9s', status: 'ok' },
  { id: 'tl6', name: 'ldap_search', args: 'DC=acme,DC=internal', duration: '0.9s', status: 'ok' },
  { id: 'tl7', name: 'hashcat', args: '#13100 · 3 hashes', duration: 'running', status: 'error' },
  { id: 'tl8', name: 'kerberoast', args: 'acme.internal', duration: '6.2s', status: 'ok' },
  { id: 'tl9', name: 'browser_open', args: 'http://legacy-app:8080', duration: 'timeout', status: 'error' },
];

export const eventLog = [
  { seq: 1841, type: 'tool_result', name: 'ffuf', at: '10:18:02' },
  { seq: 1842, type: 'entity_upsert', entity: 'w37', at: '10:18:03' },
  { seq: 1843, type: 'entity_upsert', entity: 'w48', at: '10:18:03' },
  { seq: 1844, type: 'graph_changed', edges: 64, at: '10:18:03' },
  { seq: 1845, type: 'turn_end', mode: 'agent', at: '10:18:03' },
  { seq: 1846, type: 'status', queue: 0, at: '10:18:04' },
];

export const toolNames = [
  'bash',
  'nmap_scan',
  'smb_list',
  'ldap_search',
  'http_fetch',
  'ffuf',
  'subdomain_enum',
  'browser_open',
  'kerberoast',
  'hashcat',
  'read_file',
  'write_file',
  'progress_append',
];

export function entityById(id: string | null | undefined): Entity | undefined {
  if (!id) return undefined;
  return entities.find((entity) => entity.id === id);
}
