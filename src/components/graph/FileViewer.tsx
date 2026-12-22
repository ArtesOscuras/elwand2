import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Search, WrapText, X } from 'lucide-react';
import {
  loadTrafficDetail,
  loadTrafficFormat,
  loadTrafficHistory,
  type TrafficDetail,
} from '../../api/traffic';

function fmtBytes(value: number): string {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

type CodeLanguage =
  | 'js'
  | 'css'
  | 'json'
  | 'html'
  | 'xml'
  | 'yaml'
  | 'markdown'
  | 'sql'
  | 'python'
  | 'shell'
  | 'toml'
  | 'ini'
  | '';

const EXTENSION_LANGUAGES: Record<string, CodeLanguage> = {
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'js',
  '.ts': 'js',
  '.tsx': 'js',
  '.mts': 'js',
  '.cts': 'js',
  '.css': 'css',
  '.scss': 'css',
  '.sass': 'css',
  '.less': 'css',
  '.json': 'json',
  '.jsonc': 'json',
  '.json5': 'json',
  '.map': 'json',
  '.webmanifest': 'json',
  '.geojson': 'json',
  '.jsonld': 'json',
  '.html': 'html',
  '.htm': 'html',
  '.xhtml': 'html',
  '.vue': 'html',
  '.svelte': 'html',
  '.xml': 'xml',
  '.svg': 'xml',
  '.xsl': 'xml',
  '.xslt': 'xml',
  '.rss': 'xml',
  '.atom': 'xml',
  '.plist': 'xml',
  '.wsdl': 'xml',
  '.xsd': 'xml',
  '.kml': 'xml',
  '.gpx': 'xml',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',
  '.sql': 'sql',
  '.py': 'python',
  '.pyw': 'python',
  '.pyi': 'python',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.ksh': 'shell',
  '.toml': 'toml',
  '.ini': 'ini',
  '.cfg': 'ini',
  '.conf': 'ini',
  '.properties': 'ini',
  '.env': 'ini',
};

const FORMATTABLE = new Set<CodeLanguage>(['js', 'css', 'json', 'html', 'xml', 'sql']);

function codeLanguage(path: string, contentType: string): CodeLanguage {
  const lowerPath = path.toLowerCase().split('?', 1)[0].split('#', 1)[0];
  const lowerType = contentType.toLowerCase();

  const extension = lowerPath.slice(lowerPath.lastIndexOf('.'));
  const byExtension = EXTENSION_LANGUAGES[extension];
  if (byExtension) return byExtension;
  if (/(?:^|\/)(?:dockerfile|makefile)$/.test(lowerPath)) return 'shell';

  if (lowerType.includes('json')) return 'json';
  if (lowerType.includes('text/css')) return 'css';
  if (
    lowerType.includes('javascript') ||
    lowerType.includes('ecmascript') ||
    lowerType.includes('typescript')
  ) {
    return 'js';
  }
  if (
    lowerType.includes('+xml') ||
    lowerType.includes('application/xml') ||
    lowerType.includes('text/xml')
  ) {
    return 'xml';
  }
  if (lowerType.includes('text/html')) return 'html';
  if (lowerType.includes('yaml')) return 'yaml';
  if (lowerType.includes('markdown')) return 'markdown';
  if (lowerType.includes('sql')) return 'sql';
  if (lowerType.includes('python')) return 'python';
  if (
    lowerType.includes('shellscript') ||
    lowerType.includes('x-sh') ||
    lowerType.includes('x-shellscript')
  ) {
    return 'shell';
  }
  if (lowerType.includes('toml')) return 'toml';
  return '';
}

interface ViewerPrefs {
  formatted: boolean;
  highlight: boolean;
  lineNumbers: boolean;
  softWrap: boolean;
}

const PREFS_KEY = 'nice-elwand-file-viewer-prefs-v1';
const DEFAULT_PREFS: ViewerPrefs = {
  formatted: true,
  highlight: true,
  lineNumbers: true,
  softWrap: true,
};

const LANGUAGE_LABELS: Record<string, string> = {
  js: 'JavaScript',
  css: 'CSS',
  json: 'JSON',
  html: 'HTML',
  xml: 'XML',
  yaml: 'YAML',
  markdown: 'Markdown',
  sql: 'SQL',
  python: 'Python',
  shell: 'Shell',
  toml: 'TOML',
  ini: 'Config',
};

const FORMAT_OPTIONS: { value: CodeLanguage | 'auto'; label: string }[] = [
  { value: 'auto', label: 'Auto detect' },
  { value: 'js', label: 'JavaScript / TypeScript' },
  { value: 'css', label: 'CSS / SCSS / LESS' },
  { value: 'html', label: 'HTML' },
  { value: 'xml', label: 'XML / SVG' },
  { value: 'json', label: 'JSON' },
  { value: 'sql', label: 'SQL' },
];

function loadPrefs(): ViewerPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const value = JSON.parse(raw) as Partial<ViewerPrefs>;
    return { ...DEFAULT_PREFS, ...value };
  } catch {
    return DEFAULT_PREFS;
  }
}

interface Token {
  text: string;
  kind: string;
}

interface TokenRule {
  pattern: RegExp;
  kinds: string[];
}

const JS_TOKENS: TokenRule = {
  pattern:
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|implements|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|delete|void|yield|this|super|interface|type|enum|namespace|declare|readonly|public|private|protected|static|abstract|as|satisfies|keyof|never|unknown|any|string|number|boolean|bigint|symbol|object)\b|\b(true|false|null|undefined)\b|\b(\d+(?:\.\d+)?)\b/g,
  kinds: ['plain', 'comment', 'string', 'keyword', 'literal', 'number'],
};

const CSS_TOKENS: TokenRule = {
  pattern:
    /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[-\w]+)|\b(#[0-9a-fA-F]{3,8})\b|(\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|fr)?\b)|([-\w]+)(?=\s*:)/g,
  kinds: ['plain', 'comment', 'string', 'keyword', 'number', 'number', 'property'],
};

const MARKUP_TOKENS: TokenRule = {
  pattern:
    /(<!--[\s\S]*?-->)|((?<=<\/?)[A-Za-z_][\w:.-]*)|("(?:[^"]*)"|'(?:[^']*)')|(&[#\w]+;)/g,
  kinds: ['plain', 'comment', 'tag', 'string', 'literal'],
};

const YAML_TOKENS: TokenRule = {
  pattern:
    /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:[^']|'')*')|^(\s*(?:-\s+)?[-\w.$/"]+)(?=\s*:)|(\b(?:true|false|null|yes|no|on|off)\b)|(-?\b\d+(?:\.\d+)?\b)/g,
  kinds: ['plain', 'comment', 'string', 'property', 'literal', 'number'],
};

const MARKDOWN_TOKENS: TokenRule = {
  pattern:
    /(^#{1,6}\s.*$)|(^```.*$|^~~~.*$)|(`[^`]*`)|(!?\[[^\]]*\]\([^)]*\))|(^>\s.*$)|(^[-*+]\s|\d+\.\s)|(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g,
  kinds: ['plain', 'heading', 'string', 'string', 'link', 'comment', 'punct', 'literal'],
};

const SQL_TOKENS: TokenRule = {
  pattern:
    /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|\b(SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|HAVING|LIMIT|OFFSET|UNION|ALL|DISTINCT|AS|AND|OR|NOT|NULL|IS|IN|EXISTS|CASE|WHEN|THEN|ELSE|END|PRIMARY|KEY|FOREIGN|REFERENCES|INDEX|VIEW|WITH|RETURNING)\b|(\b\d+(?:\.\d+)?\b)/gi,
  kinds: ['plain', 'comment', 'string', 'keyword', 'number'],
};

const PYTHON_TOKENS: TokenRule = {
  pattern:
    /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|yield|lambda|and|or|not|in|is|pass|break|continue|global|nonlocal|async|await|match|case|assert|del|print)\b|\b(None|True|False)\b|\b(\d+(?:\.\d+)?)\b/g,
  kinds: ['plain', 'comment', 'string', 'keyword', 'literal', 'number'],
};

const SHELL_TOKENS: TokenRule = {
  pattern:
    /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:[^']|'')*')|\b(if|then|else|elif|fi|for|while|until|do|done|case|esac|function|return|export|local|echo|cd|set|unset|source|alias|sudo|exit|read|shift|trap|exec|eval)\b|(\$\{?[A-Za-z_][\w]*\}?|\$[0-9?@*#])|\b(\d+)\b/g,
  kinds: ['plain', 'comment', 'string', 'keyword', 'property', 'number'],
};

const TOML_TOKENS: TokenRule = {
  pattern:
    /(#[^\n]*)|^(\s*\[[^\]]+\])|^(\s*[-\w.$"]+)(?=\s*=)|("(?:\\.|[^"\\])*"|'[^']*')|\b(true|false)\b|\b(\d+(?:\.\d+)?)\b/g,
  kinds: ['plain', 'comment', 'tag', 'property', 'string', 'literal', 'number'],
};

const INI_TOKENS: TokenRule = {
  pattern: /([#;][^\n]*)|^(\s*\[[^\]]+\])|^(\s*[-\w.$]+)(?=\s*[=:])/g,
  kinds: ['plain', 'comment', 'tag', 'property'],
};

const TOKEN_RULES: Partial<Record<CodeLanguage, TokenRule>> = {
  js: JS_TOKENS,
  css: CSS_TOKENS,
  json: JS_TOKENS,
  html: MARKUP_TOKENS,
  xml: MARKUP_TOKENS,
  yaml: YAML_TOKENS,
  markdown: MARKDOWN_TOKENS,
  sql: SQL_TOKENS,
  python: PYTHON_TOKENS,
  shell: SHELL_TOKENS,
  toml: TOML_TOKENS,
  ini: INI_TOKENS,
};

function tokenize(line: string, language: CodeLanguage): Token[] {
  const rule = TOKEN_RULES[language];
  if (!rule) return [{ text: line, kind: 'plain' }];
  rule.pattern.lastIndex = 0;
  const tokens: Token[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = rule.pattern.exec(line))) {
    if (match.index > cursor) {
      tokens.push({ text: line.slice(cursor, match.index), kind: 'plain' });
    }
    let kind = 'plain';
    for (let group = 1; group < match.length; group += 1) {
      if (match[group] !== undefined) {
        kind = rule.kinds[group] ?? 'plain';
        break;
      }
    }
    tokens.push({ text: match[0], kind });
    cursor = rule.pattern.lastIndex;
    if (match[0].length === 0) rule.pattern.lastIndex += 1;
  }
  if (cursor < line.length) {
    tokens.push({ text: line.slice(cursor), kind: 'plain' });
  }
  return tokens;
}

function renderCode(
  text: string,
  language: CodeLanguage,
  highlight: boolean,
): ReactNode {
  if (!text) return null;
  if (!highlight || !language) return text;
  return (
    <>
      {tokenize(text, language).map((token, index) => (
        <span className={`tok-${token.kind}`} key={index}>
          {token.text}
        </span>
      ))}
    </>
  );
}

interface SearchMatch {
  line: number;
  start: number;
  end: number;
}

export function FileViewer({
  sessionId,
  host,
  path,
  url,
  onClose,
}: {
  sessionId: string;
  host: string;
  path: string;
  url: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<TrafficDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [prefs, setPrefs] = useState<ViewerPrefs>(loadPrefs);
  const [formatMenu, setFormatMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const [manualLanguage, setManualLanguage] = useState<CodeLanguage | 'auto'>(
    'auto',
  );
  const [formattedText, setFormattedText] = useState('');
  const [formatting, setFormatting] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);
  const codeRef = useRef<HTMLDivElement | null>(null);

  const detectedLanguage = useMemo(
    () => codeLanguage(path, detail?.content_type ?? ''),
    [path, detail?.content_type],
  );
  const language =
    manualLanguage === 'auto' ? detectedLanguage : manualLanguage;
  const canFormat = FORMATTABLE.has(language);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore unavailable storage
    }
  }, [prefs]);

  useEffect(() => {
    setManualLanguage('auto');
    setFormatMenu(false);
  }, [path]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEmpty(false);
    setDetail(null);
    setFormattedText('');
    setFormatError(null);
    void loadTrafficHistory(sessionId, host, path, 20)
      .then(async (items) => {
        const candidate =
          items.find(
            (item) =>
              (item.status ?? 0) >= 200 &&
              (item.status ?? 0) < 300 &&
              item.resp_len > 0,
          ) ??
          items.find((item) => item.resp_len > 0) ??
          items[0];
        if (!candidate) {
          if (!cancelled) setEmpty(true);
          return;
        }
        const value = await loadTrafficDetail(sessionId, candidate.id);
        if (!cancelled) setDetail(value);
      })
      .catch((exc) => {
        if (!cancelled) {
          setError(exc instanceof Error ? exc.message : String(exc));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, host, path]);

  useEffect(() => {
    if (
      !detail ||
      !canFormat ||
      !prefs.formatted ||
      detail.resp_body.base64
    ) {
      setFormattedText('');
      setFormatting(false);
      setFormatError(null);
      return;
    }
    let cancelled = false;
    setFormatting(true);
    setFormatError(null);
    void loadTrafficFormat(sessionId, detail.id, language)
      .then((text) => {
        if (!cancelled) setFormattedText(text);
      })
      .catch((exc) => {
        if (!cancelled) {
          setFormattedText('');
          setFormatError(exc instanceof Error ? exc.message : String(exc));
        }
      })
      .finally(() => {
        if (!cancelled) setFormatting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detail, canFormat, language, prefs.formatted, sessionId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (formatMenu) {
        setFormatMenu(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [formatMenu, onClose]);

  useEffect(() => {
    if (!formatMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.file-viewer__format')) setFormatMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
    };
  }, [formatMenu]);

  const contentType = detail?.content_type ?? '';
  const isImage =
    contentType.toLowerCase().startsWith('image/') && detail?.resp_body.base64;
  const rawBody = detail?.resp_body.base64
    ? `[binary body · ${fmtBytes(detail.resp_body.bytes)}]`
    : detail?.resp_body.text ?? '';
  const displayText =
    prefs.formatted && formattedText ? formattedText : rawBody;
  const lines = useMemo(() => displayText.split('\n'), [displayText]);

  const searchMatches = useMemo<SearchMatch[]>(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return [];
    const matches: SearchMatch[] = [];
    lines.forEach((line, lineIndex) => {
      const haystack = line.toLowerCase();
      let from = 0;
      while (from <= haystack.length) {
        const start = haystack.indexOf(needle, from);
        if (start === -1) break;
        matches.push({
          line: lineIndex,
          start,
          end: start + needle.length,
        });
        from = start + needle.length;
      }
    });
    return matches;
  }, [lines, searchQuery]);

  const matchesByLine = useMemo(() => {
    const map = new Map<
      number,
      { start: number; end: number; index: number }[]
    >();
    searchMatches.forEach((match, index) => {
      const existing = map.get(match.line) ?? [];
      existing.push({ start: match.start, end: match.end, index });
      map.set(match.line, existing);
    });
    return map;
  }, [searchMatches]);

  const safeActive =
    searchMatches.length > 0
      ? Math.min(activeMatch, searchMatches.length - 1)
      : 0;

  useEffect(() => {
    setActiveMatch(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!searchMatches.length) return;
    codeRef.current
      ?.querySelector('.file-viewer__hit.is-current')
      ?.scrollIntoView({ block: 'center' });
  }, [safeActive, searchMatches]);

  const stepMatch = (delta: number) => {
    if (!searchMatches.length) return;
    setActiveMatch(
      (safeActive + delta + searchMatches.length) % searchMatches.length,
    );
  };

  const toggle = (key: keyof ViewerPrefs) => {
    setPrefs((previous) => ({ ...previous, [key]: !previous[key] }));
  };

  const chooseLanguage = (value: CodeLanguage | 'auto') => {
    setManualLanguage(value);
    if (value !== 'auto') {
      setPrefs((previous) => ({ ...previous, formatted: true }));
    }
    setFormatMenu(false);
  };

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="file-viewer" role="dialog" aria-modal="true">
        <div className="tool-modal__head">
          <div className="tool-modal__title">
            <span className="tool-modal__name">
              {path.split('/').pop() || path}
            </span>
            <span className="tool-modal__desc">{url}</span>
          </div>
          <span className="tool-modal__state">
            {detail
              ? `${detail.status ?? '—'} · ${fmtBytes(detail.resp_body.bytes)}`
              : loading
                ? 'loading…'
                : 'no response'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close viewer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="file-viewer__meta">
          <div className="file-viewer__search">
            <Search size={11} />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  stepMatch(event.shiftKey ? -1 : 1);
                } else if (event.key === 'Escape' && searchQuery) {
                  event.preventDefault();
                  event.stopPropagation();
                  setSearchQuery('');
                  setActiveMatch(0);
                }
              }}
              placeholder="Search file…"
              aria-label="Search file"
              spellCheck={false}
            />
            {searchQuery.trim() ? (
              <span className="file-viewer__search-count">
                {searchMatches.length ? `${safeActive + 1}/${searchMatches.length}` : '0/0'}
              </span>
            ) : null}
            <button
              type="button"
              className="file-viewer__search-btn"
              onClick={() => stepMatch(-1)}
              disabled={!searchMatches.length}
              aria-label="Previous match"
              title="Previous match (Shift+Enter)"
            >
              <ChevronUp size={11} />
            </button>
            <button
              type="button"
              className="file-viewer__search-btn"
              onClick={() => stepMatch(1)}
              disabled={!searchMatches.length}
              aria-label="Next match"
              title="Next match (Enter)"
            >
              <ChevronDown size={11} />
            </button>
            {searchQuery ? (
              <button
                type="button"
                className="file-viewer__search-btn"
                onClick={() => {
                  setSearchQuery('');
                  setActiveMatch(0);
                }}
                aria-label="Clear search"
                title="Clear search"
              >
                <X size={11} />
              </button>
            ) : null}
          </div>
          {contentType ? <span>{contentType}</span> : null}
          {detail ? <span>{fmtBytes(detail.resp_body.bytes)}</span> : null}
          {formatting ? <span>formatting…</span> : null}
          {formatError ? <span title={formatError}>raw view</span> : null}
          <div className="file-viewer__toggles">
            <button
              type="button"
              className={`file-viewer__toggle ${
                prefs.formatted ? 'is-active' : ''
              }`}
              onClick={() => toggle('formatted')}
              aria-pressed={prefs.formatted}
              title="Pretty-print the file"
            >
              Format
            </button>
            <div className="file-viewer__format">
              <button
                type="button"
                className={`file-viewer__toggle ${
                  manualLanguage !== 'auto' ? 'is-active' : ''
                }`}
                onClick={() => setFormatMenu((value) => !value)}
                aria-haspopup="menu"
                aria-expanded={formatMenu}
                title={`Format type: ${
                  LANGUAGE_LABELS[language] ?? (language || 'plain text')
                }`}
              >
                Type
              </button>
              {formatMenu ? (
                <div className="file-viewer__format-menu" role="menu">
                  <div className="file-viewer__format-title">Type</div>
                  {FORMAT_OPTIONS.map((option) => {
                    const active = manualLanguage === option.value;
                    const label =
                      option.value === 'auto' && detectedLanguage
                        ? `${option.label} (${LANGUAGE_LABELS[detectedLanguage] ?? detectedLanguage})`
                        : option.label;
                    return (
                      <button
                        type="button"
                        key={option.value}
                        role="menuitemradio"
                        aria-checked={active}
                        className={`file-viewer__format-item ${
                          active ? 'is-active' : ''
                        }`}
                        onClick={() => chooseLanguage(option.value)}
                      >
                        <span>{label}</span>
                        {active ? <Check size={11} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            {language ? (
              <button
                type="button"
                className={`file-viewer__toggle ${
                  prefs.highlight ? 'is-active' : ''
                }`}
                onClick={() => toggle('highlight')}
                aria-pressed={prefs.highlight}
                title="Syntax highlighting"
              >
                Highlight
              </button>
            ) : null}
            <button
              type="button"
              className={`file-viewer__toggle ${
                prefs.lineNumbers ? 'is-active' : ''
              }`}
              onClick={() => toggle('lineNumbers')}
              aria-pressed={prefs.lineNumbers}
              title="Line numbers"
            >
              Lines
            </button>
            <button
              type="button"
              className={`file-viewer__toggle ${
                prefs.softWrap ? 'is-active' : ''
              }`}
              onClick={() => toggle('softWrap')}
              aria-pressed={prefs.softWrap}
              title="Soft wrap"
            >
              <WrapText size={11} /> Wrap
            </button>
          </div>
        </div>

        <div className="file-viewer__body">
          {loading ? (
            <div className="file-viewer__empty">Loading recorded response…</div>
          ) : error ? (
            <div className="file-viewer__empty">{error}</div>
          ) : empty || !detail ? (
            <div className="file-viewer__empty">
              No response recorded for this file yet.
            </div>
          ) : isImage ? (
            <div className="file-viewer__image">
              <img
                src={`data:${contentType};base64,${detail.resp_body.text}`}
                alt={path}
              />
            </div>
          ) : (
            <div
              className={`file-viewer__code ${
                prefs.softWrap ? 'is-wrapped' : ''
              }`}
              ref={codeRef}
            >
              {lines.map((line, index) => {
                const lineMatches = matchesByLine.get(index) ?? [];
                const parts: ReactNode[] = [];
                let cursor = 0;
                lineMatches.forEach((match) => {
                  if (match.start > cursor) {
                    parts.push(
                      renderCode(
                        line.slice(cursor, match.start),
                        language,
                        prefs.highlight,
                      ),
                    );
                  }
                  parts.push(
                    <mark
                      key={`hit-${match.index}`}
                      className={`file-viewer__hit ${
                        match.index === safeActive ? 'is-current' : ''
                      }`}
                    >
                      {line.slice(match.start, match.end)}
                    </mark>,
                  );
                  cursor = match.end;
                });
                if (cursor < line.length) {
                  parts.push(
                    renderCode(
                      line.slice(cursor),
                      language,
                      prefs.highlight,
                    ),
                  );
                }
                return (
                  <div className="file-viewer__line" key={index}>
                    {prefs.lineNumbers ? (
                      <span className="file-viewer__lineno">{index + 1}</span>
                    ) : null}
                    <span
                      className={`file-viewer__linecode ${
                        prefs.softWrap ? 'is-wrapped' : ''
                      }`}
                    >
                      {parts.length ? parts : '\u200b'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
