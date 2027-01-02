export type WorkspaceId =
  | 'sessions'
  | 'agent'
  | 'inventory'
  | 'graph'
  | 'files'
  | 'tools'
  | 'reports'
  | 'skills'
  | 'wifi'
  | 'services'
  | 'traffic'
  | 'shells';

export type SchemeId = 'dark' | 'light';

export type GraphViewId = 'network' | 'social' | 'active-directory';

export type ProcessViewId = 'process' | 'services';

export type EntityKind =
  | 'machine'
  | 'domain'
  | 'subdomain'
  | 'service'
  | 'directory'
  | 'endpoint'
  | 'credential'
  | 'password'
  | 'user'
  | 'person'
  | 'hash'
  | 'dictionary'
  | 'rule'
  | 'handshake'
  | 'shell'
  | 'poc'
  | 'report'
  | 'navigation'
  | 'group'
  | 'social'
  | 'cookie';

export interface RequestFocusTarget {
  id: string;
  nonce: number;
  tab?: 'history' | 'repeater';
}

export type GraphFocusTarget =
  | { kind: 'entity'; value: string; nonce: number }
  | { kind: 'host'; value: string; nonce: number }
  | { kind: 'machine'; value: string; nonce: number }
  | { kind: 'service'; value: string; nonce: number };

export type EntityStatus = 'online' | 'offline' | 'owned' | 'unknown';
export type Risk = 'low' | 'medium' | 'high' | 'critical';

export interface EntityProp {
  label: string;
  value: string;
  mono?: boolean;
}

export interface EntityRelation {
  kind: string;
  label: string;
  id: string;
}

export interface EntityConnection {
  id: string;
  name?: string;
  kind?: string;
  reason: string;
  direction?: 'outgoing' | 'incoming';
  connectionId?: string;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  name: string;
  subtitle: string;
  status: EntityStatus;
  risk: Risk;
  tags: string[];
  firstSeen: string;
  lastSeen: string;
  parentId?: string | null;
  props: EntityProp[];
  relations: EntityRelation[];
  connections?: EntityConnection[];
}

export interface Report {
  id: string;
  title: string;
  type: string;
  updated: string;
  summary: string;
  content?: string;
}

export type FileKind =
  | 'markdown'
  | 'python'
  | 'json'
  | 'raw'
  | 'rule'
  | 'text'
  | 'binary';

export interface WorkspaceFile {
  path: string;
  absolutePath?: string;
  rawUrl?: string;
  name: string;
  kind: FileKind;
  size: string;
  bytes: number;
  lines: number;
  updated: string;
  generatedBy: string;
  tags: string[];
  content: string;
  missing?: boolean;
}

export type ToolStatus = 'running' | 'done' | 'error';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  streaming?: boolean;
  time: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: string;
  output: string;
  status: ToolStatus;
  duration: string;
  truncated?: boolean;
}

export type ChatItem =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'tool'; tool: ToolCall };

export interface ToolLogEntry {
  id: string;
  name: string;
  args: string;
  duration: string;
  status: 'ok' | 'error';
}

export interface TermLine {
  id: string;
  ts: string;
  text: string;
  tone: 'muted' | 'cmd' | 'ok' | 'warn' | 'err';
}
