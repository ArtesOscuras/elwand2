import {
  Binary,
  Braces,
  File as FileIcon,
  FileCode2,
  FileText,
  ListChecks,
} from 'lucide-react';
import type { FileKind } from '../types';

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  markdown: 'Markdown',
  python: 'Python',
  json: 'JSON',
  raw: 'Raw',
  rule: 'Rule',
  text: 'Text',
  binary: 'Binary',
};

export const FILE_KIND_ICON: Record<FileKind, typeof FileText> = {
  markdown: FileText,
  python: FileCode2,
  json: Braces,
  raw: FileIcon,
  rule: ListChecks,
  text: FileText,
  binary: Binary,
};
