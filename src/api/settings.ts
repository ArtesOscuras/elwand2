const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface ProviderConfig {
  base_url: string;
  api_key: string;
  models: string[];
  context_limit?: number;
  name?: string;
}

export interface ModelsConfig {
  providers: Record<string, ProviderConfig>;
  active_provider: string;
  active_models: Record<string, string>;
}

export interface RecurrentPromptConfig {
  enabled: boolean;
  text: string;
}

export type SearchEngineCategory =
  | 'keyless'
  | 'optional_key'
  | 'required_key'
  | 'provider';

export interface SearchEngineConfig {
  id: string;
  name: string;
  category: SearchEngineCategory;
  description: string;
  default_enabled: boolean;
  docs_url: string;
  enabled: boolean;
  api_key: string;
  key_required: boolean;
  key_optional: boolean;
  ready: boolean;
  mode: string;
  detail: string;
  org_id?: string;
}

export interface SearchEnginesPayload {
  engines: SearchEngineConfig[];
}

export interface SearchTestResult {
  ok: boolean;
  engine: string;
  error?: string;
  count?: number;
  results?: {
    title: string;
    url: string;
    description?: string;
  }[];
  mode?: string;
  detail?: string;
}

export interface SettingsPayload {
  models: ModelsConfig;
  prompts: {
    system: string;
    recurrent: RecurrentPromptConfig;
  };
  safety: Record<string, boolean>;
  console: Record<string, boolean>;
  search_engines?: SearchEnginesPayload;
}

async function request<T>(
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: options?.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(options?.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    ...(options?.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `${response.status} ${response.statusText}`,
    );
  }
  return payload as T;
}

export function loadSettings(): Promise<SettingsPayload> {
  return request<SettingsPayload>('/api/settings');
}

export function saveSearchEngines(
  engines: Record<string, { enabled: boolean; api_key?: string; org_id?: string }>,
): Promise<SettingsPayload> {
  return request<SettingsPayload>('/api/settings/search-engines', {
    method: 'POST',
    body: { action: 'save', engines },
  });
}

export function testSearchEngine(payload: {
  engine: string;
  query?: string;
  api_key?: string;
}): Promise<SearchTestResult> {
  return request<SearchTestResult>('/api/settings/search-engines', {
    method: 'POST',
    body: { action: 'test', ...payload },
  });
}

export function savePrompts(
  system: string,
  recurrent: RecurrentPromptConfig,
): Promise<SettingsPayload> {
  return request<SettingsPayload>('/api/settings/prompts', {
    method: 'POST',
    body: { system, recurrent },
  });
}

export function updatePreference(
  key: string,
  value: boolean,
): Promise<{ key: string; value: boolean }> {
  return request('/api/settings/preferences', {
    method: 'POST',
    body: { key, value },
  });
}

export function saveProvider(payload: {
  original_name: string;
  name: string;
  base_url: string;
  api_key: string;
  models: string[];
  selected_model: string;
  context_limit: string;
}): Promise<ModelsConfig> {
  return request<ModelsConfig>('/api/settings/models', {
    method: 'POST',
    body: { action: 'save_provider', ...payload },
  });
}

export function deleteProvider(name: string): Promise<ModelsConfig> {
  return request<ModelsConfig>('/api/settings/models', {
    method: 'POST',
    body: { action: 'delete_provider', name },
  });
}

export function setActiveProvider(name: string): Promise<ModelsConfig> {
  return request<ModelsConfig>('/api/settings/models', {
    method: 'POST',
    body: { action: 'set_active', name },
  });
}

export function saveModelsConfig(models: ModelsConfig): Promise<ModelsConfig> {
  return request<ModelsConfig>('/api/settings/models', {
    method: 'POST',
    body: { action: 'save_config', ...models },
  });
}

export function detectModels(payload: {
  base_url: string;
  api_key: string;
  provider: string;
}): Promise<{
  models: string[];
  context_limit: number | null;
  context_source: string | null;
}> {
  return request('/api/settings/models/detect', {
    method: 'POST',
    body: payload,
  });
}
