import type {
  ChatItem,
  Entity,
  Report,
  TermLine,
  ToolLogEntry,
  WorkspaceFile,
} from '../types';

export interface SessionStats {
  messages: number;
  assistant: number;
  toolMessages: number;
  userPrompts: number;
  toolCalls: number;
  consoleSegments: number;
  apiTokens: number;
  contextPct?: number | null;
  contextLimit?: number;
  contextUsedTokens?: number;
  estimatedTokens?: number;
  sessionBytes: number;
  files: number;
}

export interface SessionMeta {
  name: string;
  id: string;
  created: string;
  updated: string;
  target: string;
  notes: string;
  mode: string;
  active?: boolean;
  graphOrigin?: string;
}

export interface SessionListResponse {
  sessions: SessionMeta[];
  active: string | null;
}

export interface SessionMutationResponse {
  session: SessionMeta;
  active: string | null;
  sessions: SessionMeta[];
}

export interface InventoryMutation {
  action: 'add' | 'delete' | 'update';
  kind: string;
  data: Record<string, unknown>;
}

export interface MutationResult {
  ok: boolean;
  message: string;
  kind?: string;
  lines?: { text: string; tone: 'muted' | 'ok' | 'warn' | 'err' }[];
  id?: number;
  session?: SessionMeta;
  sessions?: SessionMeta[];
  active?: string | null;
}

export interface EventLogEntry {
  seq: number;
  type: string;
  name?: string;
  entity?: string;
  edges?: number;
  mode?: string;
  queue?: number;
  at: string;
}

export interface ChatPage {
  items: ChatItem[];
  total: number;
  nextBefore: number | null;
}

export interface DataBundle {
  source: 'demo' | 'live';
  meta: SessionMeta;
  stats: SessionStats;
  entities: Entity[];
  tombstones?: string[];
  reports: Report[];
  files: WorkspaceFile[];
  chat: ChatPage;
  terminal: { lines: TermLine[]; total: number };
  tools: { items: ToolLogEntry[]; total: number };
  events: EventLogEntry[];
  toolNames: string[];
  reconstruction?: {
    writes: number;
    editsApplied: number;
    editsFailed: number;
    reconstructed: number;
    missing: number;
  };
}
