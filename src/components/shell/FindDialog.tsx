import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Entity, Report, WorkspaceFile } from '../../types';
import { KIND_LABEL } from '../../lib/entityMeta';
import { useEscapeClose } from '../../lib/useEscapeClose';
import { useReturnFocusToConsole } from '../../lib/focusConsole';

interface FindResult {
  key: string;
  kind: string;
  title: string;
  detail: string;
  run: () => void;
}

export function FindDialog({
  entities,
  files,
  reports,
  initialQuery = '',
  onClose,
  onSelectEntity,
  onSelectFile,
  onSelectReport,
  onOpenConnection,
}: {
  entities: Entity[];
  files: WorkspaceFile[];
  reports: Report[];
  initialQuery?: string;
  onClose: () => void;
  onSelectEntity: (id: string) => void;
  onSelectFile: (path: string) => void;
  onSelectReport: (id: string) => void;
  onOpenConnection: (payload: {
    from: string;
    to: string;
    reason: string;
    connectionId?: string;
  }) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  useEscapeClose(onClose);
  useReturnFocusToConsole();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo<FindResult[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const matches = (value: string) => value.toLowerCase().includes(needle);
    const items: FindResult[] = [];
    const seenConnections = new Set<string>();

    for (const entity of entities) {
      const text = [
        entity.name,
        entity.subtitle,
        entity.kind,
        entity.id,
        entity.tags.join(' '),
        ...entity.props.map((prop) => `${prop.label} ${prop.value}`),
        ...entity.relations.map(
          (relation) => `${relation.kind} ${relation.label}`,
        ),
      ].join(' ');
      if (matches(text)) {
        items.push({
          key: `entity:${entity.id}`,
          kind: KIND_LABEL[entity.kind] ?? entity.kind,
          title: entity.name,
          detail: entity.subtitle,
          run: () => onSelectEntity(entity.id),
        });
      }
      for (const connection of entity.connections ?? []) {
        const target = entities.find((item) => item.id === connection.id);
        const key =
          connection.connectionId ||
          [
            [entity.id, connection.id].sort().join('|'),
            connection.reason,
          ].join('|');
        if (seenConnections.has(key)) continue;
        seenConnections.add(key);
        const textConnection = [
          entity.name,
          target?.name ?? connection.name ?? connection.id,
          connection.reason,
          'connection',
        ].join(' ');
        if (!matches(textConnection)) continue;
        items.push({
          key: `connection:${key}`,
          kind: 'Connection',
          title: `${entity.name} → ${target?.name ?? connection.name ?? connection.id}`,
          detail: connection.reason,
          run: () =>
            onOpenConnection({
              from: entity.id,
              to: connection.id,
              reason: connection.reason,
              connectionId: connection.connectionId,
            }),
        });
      }
    }

    for (const report of reports) {
      if (matches(`${report.title} ${report.id} ${report.summary}`)) {
        items.push({
          key: `report:${report.id}`,
          kind: 'Report',
          title: report.title,
          detail: report.id,
          run: () => onSelectReport(report.id),
        });
      }
    }

    for (const file of files) {
      if (
        matches(
          `${file.name} ${file.path} ${file.kind} ${file.tags.join(' ')}`,
        )
      ) {
        items.push({
          key: `file:${file.path}`,
          kind: 'File',
          title: file.name,
          detail: file.path,
          run: () => onSelectFile(file.path),
        });
      }
    }

    return items.slice(0, 120);
  }, [
    entities,
    files,
    onOpenConnection,
    onSelectEntity,
    onSelectFile,
    onSelectReport,
    query,
    reports,
  ]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      if (!results.length) return;
      event.preventDefault();
      results[0].run();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [results]);

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="find-dialog" role="dialog" aria-modal="true">
        <div className="social-dialog__head">
          <div>
            <div className="eyebrow">FIND</div>
            <div className="social-dialog__title">
              <Search size={14} /> Search everything
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className="find-dialog__search">
          <Search size={13} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search objects, connections, reports and files…"
            spellCheck={false}
          />
          <span className="find-dialog__count">{results.length}</span>
        </div>

        <div className="find-dialog__results">
          {query.trim() && !results.length ? (
            <div className="find-dialog__empty">No results.</div>
          ) : null}
          {!query.trim() ? (
            <div className="find-dialog__empty">
              Search by any text contained in names, properties, connections,
              reports or files.
            </div>
          ) : null}
          {results.map((result) => (
            <button
              type="button"
              className="find-dialog__result"
              key={result.key}
              onClick={result.run}
            >
              <span className="find-dialog__kind">{result.kind}</span>
              <span className="find-dialog__title">{result.title}</span>
              <span className="find-dialog__detail">{result.detail}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
