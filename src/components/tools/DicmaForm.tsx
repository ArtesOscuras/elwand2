import { useState } from 'react';
import type { Entity, WorkspaceFile } from '../../types';

type Values = Record<string, string | boolean>;
type Tab = 'users' | 'related' | 'passwords' | 'rules';

const DEFAULTS: Record<Tab, string> = {
  users: 'dicma_users.txt',
  related: 'dicma_related.txt',
  passwords: 'dicma_passwords.txt',
  rules: 'dicma_rules.rule',
};

function fileOptions(files: WorkspaceFile[]): string[] {
  return files
    .filter((file) => file.path.endsWith('.txt') || file.kind === 'text')
    .map((file) => file.path)
    .sort();
}

function personNames(entities: Entity[]): string[] {
  return entities
    .filter((entity) => entity.kind === 'person')
    .map((entity) => entity.name)
    .sort();
}

export function DicmaForm({
  values,
  setValue,
  entities,
  files,
  running,
}: {
  values: Values;
  setValue: (key: string, value: string | boolean) => void;
  entities: Entity[];
  files: WorkspaceFile[];
  running: boolean;
}) {
  const [tab, setTab] = useState<Tab>('users');
  const [personIndex, setPersonIndex] = useState(0);
  const people = personNames(entities);
  const lists = fileOptions(files);
  const input = String(values.input ?? '');
  const output = String(values.output ?? '');
  const n1 = String(values.n1 ?? '30');
  const n2 = String(values.n2 ?? '10');
  const n3 = String(values.n3 ?? '2');

  const switchTab = (next: Tab) => {
    setTab(next);
    setValue('mode', next);
    if (!output.trim() || Object.values(DEFAULTS).includes(output)) {
      setValue('output', DEFAULTS[next]);
    }
  };

  const setN = (nextN1: string, nextN2: string, nextN3: string) => {
    setValue('n1', nextN1);
    setValue('n2', nextN2);
    setValue('n3', nextN3);
    setValue('n', `${nextN1},${nextN2},${nextN3}`);
  };

  const appendLines = (lines: string[]) => {
    const current = input ? input.split('\n').filter(Boolean) : [];
    const merged = Array.from(new Set([...current, ...lines]));
    setValue('input', merged.join('\n'));
  };

  return (
    <div className="scanner-form">
      <div className="scanner-tabs" role="tablist" aria-label="DICMA mode">
        {(
          [
            ['users', 'Users'],
            ['related', 'Related words'],
            ['passwords', 'Passwords'],
            ['rules', 'Rules'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`scanner-tab ${tab === id ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => switchTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="fuzzer-grid">
        <label className="tool-field tool-field--wide">
          <span className="tool-field__label">Output file</span>
          <input
            className="tool-input"
            value={output || DEFAULTS[tab]}
            disabled={running}
            onChange={(event) => setValue('output', event.target.value)}
          />
          <span className="tool-field__help">
            Saved under {tab === 'rules' ? 'rules/' : 'dictionaries/'}.
          </span>
        </label>

        {tab === 'users' ? (
          <>
            <div className="tool-field tool-field--wide">
              <span className="tool-field__label">Add from people</span>
              <div className="dicma-people">
                <select
                  className="tool-input"
                  value={String(personIndex)}
                  disabled={running || people.length === 0}
                  onChange={(event) => setPersonIndex(Number(event.target.value))}
                >
                  {people.length === 0 ? <option value="0">No people in this session</option> : null}
                  {people.map((name, index) => (
                    <option value={index} key={name}>{name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={running || people.length === 0}
                  onClick={() => {
                    const name = people[personIndex];
                    if (name) appendLines([name]);
                  }}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={running || people.length === 0}
                  onClick={() => appendLines(people)}
                >
                  Add all
                </button>
              </div>
            </div>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Names</span>
              <textarea
                className="tool-input tool-textarea"
                value={input}
                placeholder="one name per line"
                disabled={running}
                onChange={(event) => setValue('input', event.target.value)}
              />
            </label>
            <label className="tool-check">
              <input
                type="checkbox"
                checked={Boolean(values.light)}
                disabled={running}
                onChange={(event) => setValue('light', event.target.checked)}
              />
              Light mode
            </label>
          </>
        ) : null}

        {tab === 'related' ? (
          <>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Related words</span>
              <textarea
                className="tool-input tool-textarea"
                value={input}
                placeholder="words, interests, places… (one per line or comma-separated)"
                disabled={running}
                onChange={(event) => setValue('input', event.target.value)}
              />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">n1</span>
              <input className="tool-input" value={n1} disabled={running} onChange={(event) => setN(event.target.value, n2, n3)} />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">n2</span>
              <input className="tool-input" value={n2} disabled={running} onChange={(event) => setN(n1, event.target.value, n3)} />
            </label>
            <label className="tool-field">
              <span className="tool-field__label">n3</span>
              <input className="tool-input" value={n3} disabled={running} onChange={(event) => setN(n1, n2, event.target.value)} />
            </label>
          </>
        ) : null}

        {tab === 'passwords' ? (
          <>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Dictionary (optional)</span>
              <input
                className="tool-input"
                list="dicma-dicts-passwords"
                value={String(values.dict ?? '')}
                placeholder="leave empty to use built-in patterns"
                disabled={running}
                onChange={(event) => setValue('dict', event.target.value)}
              />
              <datalist id="dicma-dicts-passwords">
                {lists.map((item) => <option value={item} key={item} />)}
              </datalist>
            </label>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Seed words</span>
              <textarea
                className="tool-input tool-textarea"
                value={input}
                placeholder="passwords, interests, names…"
                disabled={running}
                onChange={(event) => setValue('input', event.target.value)}
              />
            </label>
            <label className="tool-check">
              <input type="checkbox" checked={Boolean(values.light)} disabled={running} onChange={(event) => setValue('light', event.target.checked)} />
              Light mode
            </label>
            <label className="tool-check">
              <input type="checkbox" checked={Boolean(values.full)} disabled={running} onChange={(event) => setValue('full', event.target.checked)} />
              Full mode
            </label>
          </>
        ) : null}

        {tab === 'rules' ? (
          <>
            <label className="tool-field tool-field--wide">
              <span className="tool-field__label">Dictionary (optional)</span>
              <input
                className="tool-input"
                list="dicma-dicts-rules"
                value={String(values.dict ?? '')}
                placeholder="leave empty to use built-in patterns"
                disabled={running}
                onChange={(event) => setValue('dict', event.target.value)}
              />
              <datalist id="dicma-dicts-rules">
                {lists.map((item) => <option value={item} key={item} />)}
              </datalist>
            </label>
            <label className="tool-check">
              <input type="checkbox" checked={Boolean(values.light)} disabled={running} onChange={(event) => setValue('light', event.target.checked)} />
              Light mode
            </label>
            <label className="tool-check">
              <input type="checkbox" checked={Boolean(values.full)} disabled={running} onChange={(event) => setValue('full', event.target.checked)} />
              Full mode
            </label>
          </>
        ) : null}
      </div>
    </div>
  );
}
