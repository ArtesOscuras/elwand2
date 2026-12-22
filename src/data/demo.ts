import {
  entities,
  eventLog,
  initialChat,
  initialTerminal,
  reports,
  toolLog,
  toolNames,
} from '../mock/data';
import { SESSION_STATS, workspaceFiles } from '../mock/files';
import type { DataBundle } from './types';

export const demoBundle: DataBundle = {
  source: 'demo',
  meta: {
    name: 'ACME-INTERNAL',
    id: 'session-03',
    created: '2026-12-02T09:41:00',
    updated: '2026-12-03T10:18:00',
    target: '10.10.14.0/24',
    notes: 'Static demo dataset',
    mode: 'agent',
  },
  stats: SESSION_STATS,
  entities,
  reports,
  files: workspaceFiles,
  chat: {
    items: initialChat,
    total: Math.max(initialChat.length, SESSION_STATS.messages),
    nextBefore: null,
  },
  terminal: {
    lines: initialTerminal,
    total: SESSION_STATS.consoleSegments,
  },
  tools: {
    items: toolLog,
    total: SESSION_STATS.toolCalls,
  },
  events: eventLog,
  toolNames,
};
