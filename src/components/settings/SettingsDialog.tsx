import { useEffect, useState } from 'react';
import { Plus, Settings, X } from 'lucide-react';
import { Button } from '../ui/primitives';
import { useEscapeClose } from '../../lib/useEscapeClose';
import {
  deleteProvider,
  detectModels,
  loadSettings,
  saveModelsConfig,
  savePrompts,
  saveProvider,
  saveSearchEngines,
  setActiveProvider,
  testSearchEngine,
  updatePreference,
  type ModelsConfig,
  type ProviderConfig,
  type SearchEngineConfig,
  type SettingsPayload,
} from '../../api/settings';

type TabId = 'models' | 'search' | 'prompts' | 'safety' | 'console' | 'mobile';

const TABS: { id: TabId; label: string; disabled?: boolean }[] = [
  { id: 'models', label: 'Models' },
  { id: 'search', label: 'Search engine' },
  { id: 'prompts', label: 'Prompts' },
  { id: 'safety', label: 'Safety' },
  { id: 'console', label: 'Console' },
  { id: 'mobile', label: 'Mobile', disabled: true },
];

const SEARCH_ENGINE_GROUPS: {
  title: string;
  categories: SearchEngineConfig['category'][];
}[] = [
  {
    title: 'No API key required',
    categories: ['keyless', 'optional_key'],
  },
  {
    title: 'API key required',
    categories: ['required_key'],
  },
  {
    title: 'Model provider accounts',
    categories: ['provider'],
  },
];

const SAFETY_ROWS: { key: string; label: string; dangerWhenOn?: boolean }[] = [
  {
    key: 'agent_default_shell_access',
    label: 'Agent has default access to shells',
    dangerWhenOn: true,
  },
  {
    key: 'agent_write_exec_outside',
    label: 'Agent can write/execute outside the working directory',
    dangerWhenOn: true,
  },
  {
    key: 'record_bash_http',
    label: 'Record HTTP traffic from bash (curl/wget/python)',
  },
  {
    key: 'browser_headless',
    label: 'Browser runs headless (restart the browser to apply)',
  },
];

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function ToggleButton({
  on,
  dangerWhenOn = false,
  onClick,
  disabled,
}: {
  on: boolean;
  dangerWhenOn?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  const tone = dangerWhenOn
    ? on
      ? 'is-danger'
      : 'is-safe'
    : on
      ? 'is-on'
      : 'is-off';
  return (
    <button
      type="button"
      className={`settings-toggle ${tone}`}
      disabled={disabled}
      onClick={onClick}
    >
      {on ? 'ON' : 'OFF'}
    </button>
  );
}

function ProviderDialog({
  config,
  initialName,
  isNew,
  onClose,
  onSaved,
}: {
  config: ModelsConfig;
  initialName?: string;
  isNew: boolean;
  onClose: () => void;
  onSaved: (next: ModelsConfig) => void;
}) {
  const providerNames = Object.keys(config.providers);
  const initialProviderId =
    initialName && config.providers[initialName]
      ? initialName
      : providerNames[0] ?? '';
  const [selectedId, setSelectedId] = useState(
    isNew ? '' : initialProviderId,
  );
  const [originalName, setOriginalName] = useState(
    isNew ? '' : initialProviderId,
  );
  const initialProvider =
    !isNew && initialProviderId
      ? config.providers[initialProviderId]
      : undefined;
  const [name, setName] = useState(isNew ? '' : initialProviderId);
  const [baseUrl, setBaseUrl] = useState(initialProvider?.base_url ?? '');
  const [apiKey, setApiKey] = useState(initialProvider?.api_key ?? '');
  const [modelOptions, setModelOptions] = useState<string[]>(
    initialProvider?.models ?? [],
  );
  const [selectedModel, setSelectedModel] = useState(
    isNew
      ? ''
      : config.active_models[initialProviderId] ??
          initialProvider?.models?.[0] ??
          '',
  );
  const [contextLimit, setContextLimit] = useState(
    initialProvider?.context_limit
      ? String(initialProvider.context_limit)
      : '',
  );
  const [feedback, setFeedback] = useState('');
  const [feedbackError, setFeedbackError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);

  useEscapeClose(onClose);

  const loadProvider = (pid: string) => {
    const provider: ProviderConfig | undefined = config.providers[pid];
    setSelectedId(pid);
    setOriginalName(pid);
    setName(pid);
    setBaseUrl(provider?.base_url ?? '');
    setApiKey(provider?.api_key ?? '');
    setModelOptions(provider?.models ?? []);
    setSelectedModel(
      config.active_models[pid] ?? provider?.models?.[0] ?? '',
    );
    setContextLimit(
      provider?.context_limit ? String(provider.context_limit) : '',
    );
    setFeedback('');
    setFeedbackError(false);
  };

  const runDetect = async (
    base = baseUrl,
    key = apiKey,
    provider = name,
  ) => {
    if (!base.trim()) return;
    setDetecting(true);
    setFeedback('Detecting models...');
    setFeedbackError(false);
    try {
      const result = await detectModels({
        base_url: base.trim(),
        api_key: key.trim(),
        provider: provider.trim(),
      });
      const ids = result.models ?? [];
      setModelOptions(ids);
      if (ids.length && !ids.includes(selectedModel)) {
        setSelectedModel(ids[0]);
      }
      if (!contextLimit.trim() && result.context_limit) {
        setContextLimit(String(result.context_limit));
      }
      if (!ids.length) {
        setFeedback('Found 0 model(s).');
      } else if (result.context_limit) {
        setFeedback(
          `Found ${ids.length} model(s). ${
            selectedModel || ids[0]
          }: server context ${result.context_limit}${
            result.context_source ? ` (${result.context_source})` : ''
          }.`,
        );
      } else {
        setFeedback(`Found ${ids.length} model(s).`);
      }
    } catch (reason) {
      setFeedback(errorMessage(reason));
      setFeedbackError(true);
    } finally {
      setDetecting(false);
    }
  };

  useEffect(() => {
    if (!isNew && initialProvider?.base_url) {
      void runDetect(
        initialProvider.base_url,
        initialProvider.api_key,
        initialProviderId,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (!name.trim()) {
      setFeedback('Provider name is required.');
      setFeedbackError(true);
      return;
    }
    setBusy(true);
    setFeedback('');
    setFeedbackError(false);
    try {
      const next = await saveProvider({
        original_name: isNew ? '' : originalName,
        name: name.trim(),
        base_url: baseUrl.trim(),
        api_key: apiKey.trim(),
        models: modelOptions,
        selected_model: selectedModel.trim(),
        context_limit: contextLimit.trim(),
      });
      onSaved(next);
      onClose();
    } catch (reason) {
      setFeedback(errorMessage(reason));
      setFeedbackError(true);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (isNew || !originalName) return;
    setBusy(true);
    setFeedback('');
    setFeedbackError(false);
    try {
      const next = await deleteProvider(originalName);
      onSaved(next);
      onClose();
    } catch (reason) {
      setFeedback(errorMessage(reason));
      setFeedbackError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="settings-provider-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="settings-provider-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? 'New Provider' : 'Edit Provider'}
      >
        <div className="settings-provider-modal__title">
          {isNew ? 'New Provider' : 'Edit Provider'}
        </div>
        <div className="settings-provider-modal__body">
          {!isNew ? (
            <label className="settings-field">
              <span>Provider</span>
              <select
                value={selectedId}
                onChange={(event) => loadProvider(event.target.value)}
              >
                {providerNames.map((pid) => (
                  <option value={pid} key={pid}>
                    {pid}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="settings-field">
            <span>Name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="settings-field">
            <span>Base URL</span>
            <input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              onBlur={() => void runDetect()}
            />
          </label>
          <label className="settings-field">
            <span>API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              onBlur={() => void runDetect()}
            />
          </label>
          <label className="settings-field">
            <span>Models</span>
            <div className="settings-inline">
              <input
                list="settings-model-options"
                value={selectedModel}
                onChange={(event) => setSelectedModel(event.target.value)}
              />
              <datalist id="settings-model-options">
                {modelOptions.map((model) => (
                  <option value={model} key={model} />
                ))}
              </datalist>
              <Button
                size="sm"
                variant="ghost"
                disabled={detecting}
                onClick={() => void runDetect()}
              >
                {detecting ? '...' : 'Detect'}
              </Button>
            </div>
          </label>
          <label className="settings-field">
            <span>Context limit (tokens)</span>
            <input
              value={contextLimit}
              onChange={(event) => setContextLimit(event.target.value)}
            />
          </label>
          {feedback ? (
            <div
              className={`settings-feedback ${
                feedbackError ? 'is-error' : 'is-ok'
              }`}
            >
              {feedback}
            </div>
          ) : null}
        </div>
        <div className="settings-provider-modal__actions">
          {!isNew ? (
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              Delete
            </Button>
          ) : null}
          <span className="settings-actions__spacer" />
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

function SettingsDialogBody({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<TabId>('models');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelsConfig | null>(null);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [recurrentEnabled, setRecurrentEnabled] = useState(true);
  const [recurrentText, setRecurrentText] = useState('');
  const [safety, setSafety] = useState<Record<string, boolean>>({});
  const [consolePrefs, setConsolePrefs] = useState<Record<string, boolean>>(
    {},
  );
  const [searchEngines, setSearchEngines] = useState<SearchEngineConfig[]>([]);
  const [searchTests, setSearchTests] = useState<
    Record<string, { busy?: boolean; ok?: boolean; text?: string }>
  >({});
  const [searchFeedback, setSearchFeedback] = useState('');
  const [searchFeedbackError, setSearchFeedbackError] = useState(false);
  const [savingSearch, setSavingSearch] = useState(false);
  const [providerDialog, setProviderDialog] = useState<{
    isNew: boolean;
    name?: string;
  } | null>(null);
  const [modelsFeedback, setModelsFeedback] = useState('');
  const [promptsFeedback, setPromptsFeedback] = useState('');
  const [safetyError, setSafetyError] = useState('');
  const [savingPrompts, setSavingPrompts] = useState(false);

  useEscapeClose(onClose, !providerDialog);

  const applyPayload = (payload: SettingsPayload) => {
    setModels(payload.models);
    setSystemPrompt(payload.prompts.system ?? '');
    setRecurrentEnabled(Boolean(payload.prompts.recurrent?.enabled ?? true));
    setRecurrentText(payload.prompts.recurrent?.text ?? '');
    setSafety(payload.safety ?? {});
    setConsolePrefs(payload.console ?? {});
    setSearchEngines(payload.search_engines?.engines ?? []);
  };

  const updateSearchEngine = (
    id: string,
    patch: Partial<SearchEngineConfig>,
  ) => {
    setSearchEngines((previous) =>
      previous.map((engine) =>
        engine.id === id ? { ...engine, ...patch } : engine,
      ),
    );
  };

  const saveSearchConfiguration = async () => {
    if (savingSearch) return;
    setSavingSearch(true);
    setSearchFeedback('');
    setSearchFeedbackError(false);
    try {
      const engines: Record<
        string,
        { enabled: boolean; api_key?: string; org_id?: string }
      > = {};
      for (const engine of searchEngines) {
        engines[engine.id] = {
          enabled: engine.enabled,
          api_key: engine.api_key,
          ...(engine.org_id !== undefined ? { org_id: engine.org_id } : {}),
        };
      }
      const payload = await saveSearchEngines(engines);
      applyPayload(payload);
      setSearchFeedback('Saved.');
    } catch (reason) {
      setSearchFeedback(errorMessage(reason));
      setSearchFeedbackError(true);
    } finally {
      setSavingSearch(false);
    }
  };

  const runSearchTest = async (engine: SearchEngineConfig) => {
    setSearchTests((previous) => ({
      ...previous,
      [engine.id]: { busy: true, text: 'Testing…' },
    }));
    try {
      const result = await testSearchEngine({
        engine: engine.id,
        query: 'OpenCode AI coding agent',
        api_key: engine.api_key,
      });
      if (result.ok) {
        setSearchTests((previous) => ({
          ...previous,
          [engine.id]: {
            busy: false,
            ok: true,
            text: `${result.count ?? 0} result(s)`,
          },
        }));
      } else {
        setSearchTests((previous) => ({
          ...previous,
          [engine.id]: {
            busy: false,
            ok: false,
            text: result.error || 'Test failed',
          },
        }));
      }
    } catch (reason) {
      setSearchTests((previous) => ({
        ...previous,
        [engine.id]: {
          busy: false,
          ok: false,
          text: errorMessage(reason),
        },
      }));
    }
  };

  useEffect(() => {
    let cancelled = false;
    void loadSettings()
      .then((payload) => {
        if (cancelled) return;
        applyPayload(payload);
        setLoading(false);
      })
      .catch((reason) => {
        if (cancelled) return;
        setError(errorMessage(reason));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (tab !== 'search' || loading) return;
    let cancelled = false;
    void loadSettings()
      .then((payload) => {
        if (!cancelled) applyPayload(payload);
      })
      .catch(() => {
        // Keep the current state if the refresh fails.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const handleModelsSaved = (next: ModelsConfig) => {
    setModels(next);
    setModelsFeedback('');
  };

  const setActive = async (pid: string) => {
    setModelsFeedback('');
    try {
      const next = await setActiveProvider(pid);
      setModels(next);
    } catch (reason) {
      setModelsFeedback(errorMessage(reason));
    }
  };

  const saveModelConfiguration = async () => {
    if (!models) return;
    setModelsFeedback('');
    try {
      const next = await saveModelsConfig(models);
      setModels(next);
      setModelsFeedback('Saved.');
    } catch (reason) {
      setModelsFeedback(errorMessage(reason));
    }
  };

  const savePromptConfiguration = async () => {
    setSavingPrompts(true);
    setPromptsFeedback('');
    try {
      const payload = await savePrompts(systemPrompt, {
        enabled: recurrentEnabled,
        text: recurrentText,
      });
      applyPayload(payload);
      setPromptsFeedback('Saved.');
    } catch (reason) {
      setPromptsFeedback(errorMessage(reason));
    } finally {
      setSavingPrompts(false);
    }
  };

  const togglePreference = async (
    key: string,
    current: boolean,
    group: 'safety' | 'console',
  ) => {
    setSafetyError('');
    try {
      const result = await updatePreference(key, !current);
      if (group === 'safety') {
        setSafety((prev) => ({ ...prev, [key]: result.value }));
      } else {
        setConsolePrefs((prev) => ({ ...prev, [key]: result.value }));
      }
    } catch (reason) {
      setSafetyError(errorMessage(reason));
    }
  };

  const activeProviderId = models?.active_provider ?? '';
  const providerNames = models ? Object.keys(models.providers) : [];

  return (
    <div
      className="tool-modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !providerDialog) {
          onClose();
        }
      }}
    >
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Elwand Settings"
      >
        <div className="settings-dialog__head">
          <span className="settings-dialog__icon">
            <Settings size={17} strokeWidth={1.7} />
          </span>
          <span className="settings-dialog__title">Elwand — Settings</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={15} />
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="Settings">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              disabled={item.disabled}
              title={
                item.disabled
                  ? 'Mobile settings are not available yet'
                  : undefined
              }
              className={`settings-tab ${tab === item.id ? 'is-active' : ''} ${
                item.disabled ? 'is-disabled' : ''
              }`}
              onClick={() => {
                if (!item.disabled) setTab(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="settings-dialog__body">
          {loading ? (
            <div className="settings-loading">Loading settings…</div>
          ) : null}
          {error ? <div className="settings-error">{error}</div> : null}

          {!loading && !error && tab === 'models' && models ? (
            <div className="settings-panel settings-panel--models">
              <div className="settings-section-title">
                Models Configuration
              </div>
              <div className="settings-provider-list">
                {providerNames.length === 0 ? (
                  <div className="settings-provider-empty">
                    No providers configured.
                  </div>
                ) : null}
                {providerNames.map((pid) => {
                  const provider = models.providers[pid];
                  const isActive = pid === activeProviderId;
                  const activeModel =
                    models.active_models[pid] ?? provider.models?.[0] ?? '';
                  return (
                    <div
                      className={`settings-provider ${
                        isActive ? 'is-active' : ''
                      }`}
                      key={pid}
                    >
                      <button
                        type="button"
                        className="settings-provider__marker"
                        title={isActive ? 'Active provider' : 'Set active'}
                        onClick={() => void setActive(pid)}
                      >
                        {isActive ? '●' : '○'}
                      </button>
                      <button
                        type="button"
                        className="settings-provider__body"
                        onClick={() =>
                          setProviderDialog({ isNew: false, name: pid })
                        }
                      >
                        <div className="settings-provider__line">
                          <span className="settings-provider__name">{pid}</span>
                          {isActive ? (
                            <span className="settings-provider__active">
                              ← active
                            </span>
                          ) : null}
                        </div>
                        <div className="settings-provider__url">
                          {provider.base_url || '(no URL set)'}
                        </div>
                        <div className="settings-provider__model">
                          Model: {activeModel || '(none)'}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
              {modelsFeedback ? (
                <div className="settings-feedback is-ok">
                  {modelsFeedback}
                </div>
              ) : null}
              <div className="settings-actions">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void saveModelConfiguration()}
                >
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!activeProviderId}
                  onClick={() => {
                    if (!activeProviderId) return;
                    setProviderDialog({
                      isNew: false,
                      name: activeProviderId,
                    });
                  }}
                >
                  Edit / Set active
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setProviderDialog({ isNew: true })}
                >
                  <Plus size={12} /> Add provider
                </Button>
                <Button size="sm" variant="ghost" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          ) : null}

          {!loading && !error && tab === 'search' ? (
            <div className="settings-panel settings-panel--search">
              <div className="settings-section-title">Search engines</div>
              <div className="settings-search-hint">
                Enable the engines the model may choose from. The websearch tool
                always requires an explicit engine; the first call in each session
                must be <code>list_engines</code>.
              </div>
              {SEARCH_ENGINE_GROUPS.map((group) => {
                const engines = searchEngines.filter((engine) =>
                  group.categories.includes(engine.category),
                );
                if (!engines.length) return null;
                return (
                  <div
                    className="search-engine-group"
                    key={group.title}
                  >
                    <div className="search-engine-group__title">
                      {group.title}
                    </div>
                    <div className="search-engine-list">
                      {engines.map((engine) => {
                        const test = searchTests[engine.id];
                        const providerBlocked =
                          engine.category === 'provider' &&
                          !engine.ready &&
                          !engine.enabled;
                        const showKeyInput =
                          engine.category !== 'provider' &&
                          engine.category !== 'keyless';
                        return (
                          <div
                            className="search-engine-card"
                            key={engine.id}
                          >
                            <div className="search-engine-card__head">
                              <div className="search-engine-card__identity">
                                <div className="search-engine-card__name">
                                  {engine.name}
                                  <span className="search-engine-card__id">
                                    {engine.id}
                                  </span>
                                </div>
                                <div className="search-engine-card__desc">
                                  {engine.description}
                                </div>
                              </div>
                              <ToggleButton
                                on={engine.enabled}
                                disabled={providerBlocked}
                                onClick={() =>
                                  updateSearchEngine(engine.id, {
                                    enabled: !engine.enabled,
                                  })
                                }
                              />
                            </div>
                            <div className="search-engine-card__meta">
                              <span>
                                {engine.ready
                                  ? engine.enabled
                                    ? 'enabled · ready'
                                    : 'ready · disabled'
                                  : 'unavailable'}
                                {engine.detail ? ` — ${engine.detail}` : ''}
                              </span>
                              {engine.docs_url ? (
                                <a
                                  href={engine.docs_url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Docs
                                </a>
                              ) : null}
                            </div>
                            {showKeyInput ? (
                              <label className="search-engine-card__key">
                                <span>
                                  {engine.key_required
                                    ? 'API key (required)'
                                    : 'API key (optional)'}
                                </span>
                                <input
                                  type="password"
                                  value={engine.api_key}
                                  placeholder={
                                    engine.key_required
                                      ? 'Required'
                                      : 'Optional — improves limits'
                                  }
                                  onChange={(event) =>
                                    updateSearchEngine(engine.id, {
                                      api_key: event.target.value,
                                    })
                                  }
                                />
                              </label>
                            ) : null}
                            <div className="search-engine-card__actions">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={Boolean(test?.busy)}
                                onClick={() => void runSearchTest(engine)}
                              >
                                {test?.busy ? 'Testing…' : 'Test'}
                              </Button>
                              {test?.text ? (
                                <span
                                  className={`settings-feedback ${
                                    test.ok ? 'is-ok' : 'is-error'
                                  }`}
                                >
                                  {test.text}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {searchFeedback ? (
                <div
                  className={`settings-feedback ${
                    searchFeedbackError ? 'is-error' : 'is-ok'
                  }`}
                >
                  {searchFeedback}
                </div>
              ) : null}
              <div className="settings-actions">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingSearch}
                  onClick={() => void saveSearchConfiguration()}
                >
                  {savingSearch ? 'Saving…' : 'Save'}
                </Button>
                <Button size="sm" variant="ghost" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          ) : null}

          {!loading && !error && tab === 'prompts' ? (
            <div className="settings-panel settings-panel--prompts">
              <div className="settings-section-title">System prompt</div>
              <textarea
                className="settings-textarea settings-textarea--system"
                value={systemPrompt}
                spellCheck={false}
                onChange={(event) => setSystemPrompt(event.target.value)}
              />
              <div className="settings-inline-head">
                <div className="settings-section-title">Recurrent prompt</div>
                <ToggleButton
                  on={recurrentEnabled}
                  onClick={() => setRecurrentEnabled((value) => !value)}
                />
              </div>
              <textarea
                className="settings-textarea settings-textarea--recurrent"
                value={recurrentText}
                spellCheck={false}
                onChange={(event) => setRecurrentText(event.target.value)}
              />
              <div className="settings-save-center">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingPrompts}
                  onClick={() => void savePromptConfiguration()}
                >
                  Save
                </Button>
                {promptsFeedback ? (
                  <span
                    className={`settings-feedback ${
                      promptsFeedback === 'Saved.' ? 'is-ok' : 'is-error'
                    }`}
                  >
                    {promptsFeedback}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {!loading && !error && tab === 'safety' ? (
            <div className="settings-panel">
              <div className="settings-section-title">Agent Safety</div>
              <div className="settings-card">
                {SAFETY_ROWS.map((row) => (
                  <div className="settings-toggle-row" key={row.key}>
                    <span>{row.label}</span>
                    <ToggleButton
                      on={Boolean(safety[row.key])}
                      dangerWhenOn={row.dangerWhenOn}
                      onClick={() =>
                        void togglePreference(
                          row.key,
                          Boolean(safety[row.key]),
                          'safety',
                        )
                      }
                    />
                  </div>
                ))}
              </div>
              {safetyError ? (
                <div className="settings-feedback is-error">{safetyError}</div>
              ) : null}
            </div>
          ) : null}

          {!loading && !error && tab === 'console' ? (
            <div className="settings-panel">
              <div className="settings-section-title">Console</div>
              <div className="settings-card">
                <div className="settings-toggle-row">
                  <span>Markdown interpretation</span>
                  <ToggleButton
                    on={Boolean(consolePrefs.console_markdown)}
                    onClick={() =>
                      void togglePreference(
                        'console_markdown',
                        Boolean(consolePrefs.console_markdown),
                        'console',
                      )
                    }
                  />
                </div>
              </div>
              {safetyError ? (
                <div className="settings-feedback is-error">{safetyError}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {providerDialog && models ? (
        <ProviderDialog
          config={models}
          initialName={providerDialog.name}
          isNew={providerDialog.isNew}
          onClose={() => setProviderDialog(null)}
          onSaved={handleModelsSaved}
        />
      ) : null}
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  return <SettingsDialogBody onClose={onClose} />;
}
