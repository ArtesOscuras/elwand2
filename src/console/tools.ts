import type { LucideIcon } from 'lucide-react';
import {
  Fingerprint,
  FlaskConical,
  Globe,
  Hash,
  KeyRound,
  Radar,
  Send,
  Wifi,
} from 'lucide-react';

export type ToolFieldType = 'text' | 'number' | 'select' | 'textarea' | 'checkbox';

export interface ToolFieldOption {
  value: string;
  label: string;
}

export interface ToolField {
  key: string;
  label: string;
  type: ToolFieldType;
  placeholder?: string;
  help?: string;
  defaultValue?: string | number | boolean;
  options?: ToolFieldOption[];
  min?: number;
  max?: number;
}

export interface UserTool {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  fields: ToolField[];
  supportsStop?: boolean;
  disabled?: boolean;
}

const PROTOCOLS = [
  'ftp',
  'ssh',
  'smb',
  'rdp',
  'ldap',
  'mssql',
  'mysql',
  'pgsql',
];

export const DEFAULT_SHOW_CODES =
  '200,201,204,301,302,307,400,401,403,405,500,502,503';

export const DEFAULT_VHOST_SHOW_CODES =
  '200,301,302,400,401,403';

export const IMPERSONATION_PROFILES: ToolFieldOption[] = [
  { value: 'none', label: 'None (urllib)' },
  { value: 'chrome', label: 'Chrome (latest)' },
  { value: 'chrome152', label: 'Chrome 152' },
  { value: 'chrome146', label: 'Chrome 146' },
  { value: 'chrome142', label: 'Chrome 142' },
  { value: 'chrome136', label: 'Chrome 136' },
  { value: 'chrome131', label: 'Chrome 131' },
  { value: 'chrome124', label: 'Chrome 124' },
  { value: 'chrome120', label: 'Chrome 120' },
  { value: 'chrome_android', label: 'Chrome Android (latest)' },
  { value: 'safari', label: 'Safari (latest)' },
  { value: 'safari184', label: 'Safari 18.4' },
  { value: 'safari180', label: 'Safari 18.0' },
  { value: 'safari170', label: 'Safari 17.0' },
  { value: 'safari155', label: 'Safari 15.5' },
  { value: 'safari_ios', label: 'Safari iOS (latest)' },
  { value: 'safari184_ios', label: 'Safari 18.4 iOS' },
  { value: 'firefox', label: 'Firefox (latest)' },
  { value: 'firefox147', label: 'Firefox 147' },
  { value: 'firefox144', label: 'Firefox 144' },
  { value: 'firefox135', label: 'Firefox 135' },
  { value: 'edge', label: 'Edge (latest)' },
  { value: 'edge101', label: 'Edge 101' },
  { value: 'tor145', label: 'Tor 14.5' },
];

export const USER_TOOLS: UserTool[] = [
  {
    id: 'scanner',
    name: 'Scanner',
    description: 'Scan interface or ip.',
    icon: Radar,
    supportsStop: true,
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        defaultValue: 'network',
        options: [
          { value: 'host', label: 'Host identify' },
          { value: 'tcp', label: 'TCP port scan' },
          { value: 'udp', label: 'UDP port scan' },
          { value: 'port', label: 'Port inspector' },
          { value: 'network', label: 'Network interface' },
        ],
      },
      {
        key: 'target',
        label: 'Target',
        type: 'text',
        placeholder: 'IP, machine ID or domain',
      },
      {
        key: 'port',
        label: 'Port',
        type: 'number',
        defaultValue: 80,
        min: 1,
        max: 65535,
        help: 'Used by TCP, UDP and port-inspector modes.',
      },
      {
        key: 'interface',
        label: 'Interface',
        type: 'select',
        options: [],
        help: 'Network mode only. Interfaces are loaded from the host.',
      },
    ],
  },
  {
    id: 'fuzzer',
    name: 'Fuzzer',
    description: 'Fuzz directory or subdomains.',
    icon: FlaskConical,
    supportsStop: true,
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        defaultValue: 'directory',
        options: [
          { value: 'directory', label: 'Directory' },
          { value: 'passive', label: 'Subdomains - Passive' },
          { value: 'dns', label: 'Subdomains - DNS brute' },
          { value: 'vhost', label: 'Subdomains - VHOST brute' },
        ],
      },
      {
        key: 'target',
        label: 'Target',
        type: 'text',
        placeholder: 'host, domain or URL host',
      },
      {
        key: 'wordlist',
        label: 'Wordlist',
        type: 'text',
        placeholder: 'common.txt or full path',
      },
      {
        key: 'port',
        label: 'Port',
        type: 'number',
        defaultValue: 443,
        min: 1,
        max: 65535,
        help: 'Used by Directory and VHOST brute.',
      },
      {
        key: 'threads',
        label: 'Threads',
        type: 'number',
        defaultValue: 100,
        min: 1,
        max: 200,
      },
      {
        key: 'method',
        label: 'HTTP method',
        type: 'select',
        defaultValue: 'GET',
        options: ['GET', 'HEAD'].map((value) => ({ value, label: value })),
      },
      {
        key: 'follow',
        label: 'Follow redirects',
        type: 'checkbox',
        defaultValue: false,
      },
      {
        key: 'show_codes',
        label: 'Show codes',
        type: 'text',
        defaultValue: DEFAULT_SHOW_CODES,
      },
      {
        key: 'hide_range',
        label: 'Hide size range',
        type: 'text',
        placeholder: 'size or min-max',
      },
      {
        key: 'wildcard',
        label: 'Wildcard detection',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'impersonate_profile',
        label: 'Browser emulation',
        type: 'select',
        defaultValue: 'chrome',
        options: IMPERSONATION_PROFILES,
      },
      {
        key: 'source_ct',
        label: 'Certificate Transparency',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'source_pdns',
        label: 'Passive DNS',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'source_archives',
        label: 'Web archives',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'source_dns',
        label: 'DNS records',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'source_tls',
        label: 'TLS SAN',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'source_reverse',
        label: 'Reverse DNS',
        type: 'checkbox',
        defaultValue: true,
      },
      {
        key: 'timeout',
        label: 'Timeout (s)',
        type: 'number',
        defaultValue: 5,
        min: 0.1,
        max: 120,
      },
      {
        key: 'dns_only',
        label: 'DNS only',
        type: 'checkbox',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'requests',
    name: 'Requests',
    description: 'Inspect proxied requests and resend them from a Repeater.',
    icon: Send,
    supportsStop: false,
    fields: [],
  },
  {
    id: 'webrecorder',
    name: 'Webrecorder',
    description: 'Record browser navigations for analysis.',
    icon: Globe,
    supportsStop: true,
    fields: [
      {
        key: 'target',
        label: 'Target',
        type: 'text',
        placeholder: 'machine, domain or URL',
      },
      {
        key: 'url',
        label: 'URL',
        type: 'text',
        placeholder: 'https://target/',
      },
      {
        key: 'name',
        label: 'Navigation name',
        type: 'text',
        placeholder: 'optional folder name',
      },
      {
        key: 'browser',
        label: 'Browser',
        type: 'select',
        options: [],
      },
      {
        key: 'scope_enabled',
        label: 'Only capture matching domain',
        type: 'checkbox',
        defaultValue: false,
      },
      {
        key: 'scope',
        label: 'Scope domain',
        type: 'text',
        placeholder: 'example.com',
      },
    ],
  },
  {
    id: 'bruteforce',
    name: 'Bruteforce',
    description: 'Brute force FTP, SSH, SMB credentials.',
    icon: KeyRound,
    supportsStop: true,
    disabled: true,
    fields: [
      {
        key: 'protocol',
        label: 'Protocol',
        type: 'select',
        defaultValue: 'ssh',
        options: PROTOCOLS.map((value) => ({ value, label: value.toUpperCase() })),
      },
      {
        key: 'target',
        label: 'Target',
        type: 'text',
        placeholder: 'IP, machine ID or domain',
      },
      {
        key: 'port',
        label: 'Port',
        type: 'number',
        placeholder: 'auto',
        min: 1,
        max: 65535,
      },
      {
        key: 'users',
        label: 'Users',
        type: 'textarea',
        placeholder: 'one per line · empty = inventory users',
      },
      {
        key: 'passwords',
        label: 'Passwords',
        type: 'textarea',
        placeholder: 'one per line · empty = inventory passwords',
      },
      {
        key: 'threads',
        label: 'Threads',
        type: 'number',
        defaultValue: 10,
        min: 1,
        max: 50,
      },
      {
        key: 'user_src',
        label: 'Users source',
        type: 'select',
        defaultValue: 'inventory',
        options: [
          { value: 'inventory', label: 'From inventory' },
          { value: 'people', label: 'From people with DICMA' },
          { value: 'file', label: 'From file' },
        ],
      },
      {
        key: 'user_file',
        label: 'Users file',
        type: 'text',
        placeholder: 'name or path',
      },
      {
        key: 'pass_src',
        label: 'Passwords source',
        type: 'select',
        defaultValue: 'inventory',
        options: [
          { value: 'inventory', label: 'From inventory' },
          { value: 'file', label: 'From file' },
        ],
      },
      {
        key: 'pass_file',
        label: 'Passwords file',
        type: 'text',
        placeholder: 'name or path',
      },
      {
        key: 'kerb_domain',
        label: 'Domain',
        type: 'text',
        placeholder: 'ACME.INTERNAL',
      },
      {
        key: 'kerb_mode',
        label: 'Kerberos mode',
        type: 'select',
        defaultValue: 'userenum',
        options: [
          { value: 'userenum', label: 'User enumeration' },
          { value: 'bruteuser', label: 'Bruteforce password' },
        ],
      },
      {
        key: 'kerb_user_src',
        label: 'Kerberos users source',
        type: 'select',
        defaultValue: 'inventory',
        options: [
          { value: 'inventory', label: 'From inventory' },
          { value: 'people', label: 'From people with DICMA' },
          { value: 'file', label: 'From file' },
        ],
      },
      {
        key: 'kerb_user_file',
        label: 'Kerberos users file',
        type: 'text',
        placeholder: 'name or path',
      },
      {
        key: 'kerb_user',
        label: 'Username',
        type: 'text',
        placeholder: 'single user',
      },
      {
        key: 'kerb_pass_src',
        label: 'Kerberos passwords source',
        type: 'select',
        defaultValue: 'inventory',
        options: [
          { value: 'inventory', label: 'From inventory' },
          { value: 'file', label: 'From file' },
        ],
      },
      {
        key: 'kerb_pass_file',
        label: 'Kerberos passwords file',
        type: 'text',
        placeholder: 'name or path',
      },
      {
        key: 'kerb_threads',
        label: 'Kerberos threads',
        type: 'number',
        defaultValue: 200,
        min: 1,
        max: 500,
      },
      {
        key: 'kerb_safe',
        label: 'Safe mode',
        type: 'checkbox',
        defaultValue: false,
      },
    ],
  },
  {
    id: 'hashcat',
    name: 'Hashcat',
    description: 'Crack hashes with hashcat.',
    icon: Hash,
    supportsStop: true,
    disabled: true,
    fields: [
      {
        key: 'mode',
        label: 'Hash mode',
        type: 'text',
        defaultValue: '0',
        placeholder: '0, 1000, 13100…',
      },
      {
        key: 'hash',
        label: 'Hash',
        type: 'textarea',
        placeholder: 'hash value',
      },
      {
        key: 'wordlist',
        label: 'Wordlist',
        type: 'text',
        placeholder: 'rockyou.txt or full path',
      },
      {
        key: 'rules',
        label: 'Rules',
        type: 'text',
        placeholder: 'optional rule file',
      },
      {
        key: 'mask',
        label: 'Mask',
        type: 'text',
        placeholder: 'optional mask (uses -a 3)',
      },
      {
        key: 'device',
        label: 'Device',
        type: 'select',
        defaultValue: 'auto',
        options: [
          { value: 'auto', label: 'Auto' },
          { value: '1', label: 'CPU' },
          { value: '2', label: 'GPU' },
        ],
      },
      {
        key: 'cs1',
        label: 'Custom charset -1',
        type: 'text',
        placeholder: 'e.g. ?l?d',
      },
      {
        key: 'cs2',
        label: 'Custom charset -2',
        type: 'text',
        placeholder: 'e.g. ?u?d',
      },
      {
        key: 'cs3',
        label: 'Custom charset -3',
        type: 'text',
        placeholder: 'e.g. ?s',
      },
      {
        key: 'cs4',
        label: 'Custom charset -4',
        type: 'text',
        placeholder: 'e.g. ?l?u?d',
      },
    ],
  },
  {
    id: 'dicma',
    name: 'Dicma',
    description: 'Generate custom wordlists.',
    icon: Fingerprint,
    supportsStop: false,
    disabled: true,
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        defaultValue: 'users',
        options: [
          { value: 'users', label: 'Users' },
          { value: 'related', label: 'Related words' },
          { value: 'passwords', label: 'Passwords' },
          { value: 'rules', label: 'Rules' },
        ],
      },
      {
        key: 'input',
        label: 'Input',
        type: 'textarea',
        placeholder: 'names, words, or dictionary path',
      },
      {
        key: 'output',
        label: 'Output file',
        type: 'text',
        defaultValue: 'dicma_users.txt',
      },
      {
        key: 'strength',
        label: 'Strength',
        type: 'select',
        defaultValue: 'normal',
        options: [
          { value: 'light', label: 'Light' },
          { value: 'normal', label: 'Normal' },
          { value: 'full', label: 'Full' },
        ],
      },
      {
        key: 'n',
        label: 'Related counts',
        type: 'text',
        defaultValue: '30,10,2',
        help: 'Related mode only: n1,n2,n3.',
      },
      {
        key: 'n1',
        label: 'n1',
        type: 'text',
        defaultValue: '30',
      },
      {
        key: 'n2',
        label: 'n2',
        type: 'text',
        defaultValue: '10',
      },
      {
        key: 'n3',
        label: 'n3',
        type: 'text',
        defaultValue: '2',
      },
      {
        key: 'dict',
        label: 'Dictionary',
        type: 'text',
        placeholder: 'optional dictionary file',
      },
      {
        key: 'light',
        label: 'Light mode',
        type: 'checkbox',
        defaultValue: false,
      },
      {
        key: 'full',
        label: 'Full mode',
        type: 'checkbox',
        defaultValue: false,
      },
    ],
  },
  {
    id: 'wifioperator',
    name: 'Wifi operator',
    description: 'Deauth clients from nearby WiFi networks.',
    icon: Wifi,
    supportsStop: true,
    disabled: true,
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        defaultValue: 'scan',
        options: [
          { value: 'scan', label: 'Scan networks' },
          { value: 'deauth', label: 'Deauth' },
        ],
      },
      {
        key: 'interface',
        label: 'Interface',
        type: 'select',
        options: [],
        help: 'Needs a monitor-mode capable adapter.',
      },
      {
        key: 'bssid',
        label: 'BSSID',
        type: 'text',
        placeholder: 'AA:BB:CC:DD:EE:FF',
      },
      {
        key: 'client',
        label: 'Client',
        type: 'text',
        placeholder: 'optional client MAC',
      },
      {
        key: 'count',
        label: 'Deauth count',
        type: 'number',
        defaultValue: 64,
        min: 1,
        max: 500,
      },
      {
        key: 'reason',
        label: 'Reason',
        type: 'number',
        defaultValue: 7,
        min: 1,
        max: 99,
      },
      {
        key: 'interval',
        label: 'Interval',
        type: 'number',
        defaultValue: 0.005,
      },
      {
        key: 'rate',
        label: 'TX rate',
        type: 'number',
        defaultValue: 2,
        min: 1,
      },
      {
        key: 'ssid',
        label: 'SSID',
        type: 'text',
        placeholder: 'network name (CSA)',
      },
      {
        key: 'channel',
        label: 'Channel',
        type: 'number',
        placeholder: 'target channel',
        min: 1,
        max: 196,
      },
      {
        key: 'duration',
        label: 'Duration',
        type: 'number',
        defaultValue: 60,
      },
      {
        key: 'target_chan',
        label: 'Target channel',
        type: 'number',
        defaultValue: 0,
        help: '0 = automatic dead channel.',
      },
      {
        key: 'attack_window',
        label: 'Attack window',
        type: 'number',
        defaultValue: 8,
      },
      {
        key: 'observe_window',
        label: 'Observe window',
        type: 'number',
        defaultValue: 4,
      },
      {
        key: 'csa_interval',
        label: 'CSA interval',
        type: 'number',
        defaultValue: 0.02,
      },
      {
        key: 'tx_rate',
        label: 'CSA TX rate',
        type: 'number',
        defaultValue: 2,
      },
    ],
  },
];
