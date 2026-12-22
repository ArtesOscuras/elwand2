import type { ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const parts = text.split(
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g,
  );
  return parts.filter(Boolean).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      return (
        <a key={index} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

function MarkdownTable({ lines }: { lines: string[] }) {
  const rows = lines
    .map((line) =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim()),
    )
    .filter((row) => !row.every((cell) => /^-+$/.test(cell)));
  const [header, ...body] = rows;
  if (!header) return null;
  return (
    <table>
      <thead>
        <tr>
          {header.map((cell, index) => (
            <th key={index}>{renderInline(cell)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, cellIndex) => (
              <td key={cellIndex}>{renderInline(cell)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function MarkdownDoc({
  content,
  className = 'report-doc file-doc',
}: {
  content: string;
  className?: string;
}) {
  const nodes: ReactNode[] = [];
  const lines = content.split('\n');
  let index = 0;
  let list: string[] = [];
  let listKind: 'ul' | 'ol' = 'ul';
  let key = 0;

  const flushList = () => {
    if (!list.length) return;
    const Tag = listKind === 'ol' ? 'ol' : 'ul';
    nodes.push(
      <Tag key={`list-${key++}`}>
        {list.map((item, itemIndex) => (
          <li key={itemIndex}>{renderInline(item)}</li>
        ))}
      </Tag>,
    );
    list = [];
    listKind = 'ul';
  };

  const isSpecial = (line: string) =>
    line.startsWith('#') ||
    line.startsWith('```') ||
    line.startsWith('|') ||
    line.startsWith('- ') ||
    line.startsWith('* ') ||
    /^\d+\.\s+/.test(line) ||
    /^(---+|\*\*\*+|___+)$/.test(line.trim()) ||
    line.trim() === '' ||
    line.startsWith('> ');

  while (index < lines.length) {
    const line = lines[index];

    if (line.startsWith('```')) {
      flushList();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith('```')) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      nodes.push(
        <pre key={`pre-${key++}`}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    if (line.startsWith('|')) {
      flushList();
      const rows: string[] = [];
      while (index < lines.length && lines[index].startsWith('|')) {
        rows.push(lines[index]);
        index += 1;
      }
      nodes.push(<MarkdownTable key={`table-${key++}`} lines={rows} />);
      continue;
    }

    if (line.startsWith('#')) {
      flushList();
      const match = line.match(/^(#{1,6})\s+(.*)$/);
      const level = match ? match[1].length : 1;
      const text = match ? match[2] : line.replace(/^#+\s*/, '');
      if (level <= 1) {
        nodes.push(<h1 key={`h1-${key++}`}>{renderInline(text)}</h1>);
      } else if (level === 2) {
        nodes.push(<h2 key={`h2-${key++}`}>{renderInline(text)}</h2>);
      } else {
        nodes.push(<h3 key={`h3-${key++}`}>{renderInline(text)}</h3>);
      }
      index += 1;
      continue;
    }
    if (line.startsWith('> ')) {
      flushList();
      nodes.push(
        <blockquote key={`quote-${key++}`}>{renderInline(line.slice(2))}</blockquote>,
      );
      index += 1;
      continue;
    }
    const ordered = line.match(/^\d+\.\s+(.*)$/);
    if (ordered) {
      if (listKind !== 'ol') flushList();
      listKind = 'ol';
      list.push(ordered[1]);
      index += 1;
      continue;
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (listKind !== 'ul') flushList();
      listKind = 'ul';
      list.push(line.slice(2));
      index += 1;
      continue;
    }
    if (/^(---+|\*\*\*+|___+)$/.test(line.trim())) {
      flushList();
      nodes.push(<hr key={`hr-${key++}`} />);
      index += 1;
      continue;
    }
    if (line.trim() === '') {
      flushList();
      index += 1;
      continue;
    }

    flushList();
    const paragraph: string[] = [];
    while (index < lines.length && !isSpecial(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    if (!paragraph.length) {
      index += 1;
      continue;
    }
    nodes.push(<p key={`p-${key++}`}>{renderInline(paragraph.join(' '))}</p>);
  }
  flushList();

  return <div className={className}>{nodes}</div>;
}
