const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export interface SkillDefinition {
  key: string;
  name: string;
  description: string;
  category: string;
  category_label: string;
  path: string;
}

export interface SkillProfile {
  id: string;
  name: string;
  builtin: boolean;
  skills: Record<string, boolean>;
}

export interface SkillsPayload {
  active_profile: string;
  profiles: SkillProfile[];
  skills: SkillDefinition[];
  profile?: string;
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

export function loadSkills(): Promise<SkillsPayload> {
  return request<SkillsPayload>('/api/skills');
}

function skillsAction(body: Record<string, unknown>): Promise<SkillsPayload> {
  return request<SkillsPayload>('/api/skills', {
    method: 'POST',
    body,
  });
}

export function setActiveSkillProfile(profile: string): Promise<SkillsPayload> {
  return skillsAction({ action: 'set_active', profile });
}

export function createSkillProfile(name: string): Promise<SkillsPayload> {
  return skillsAction({ action: 'create', name });
}

export function renameSkillProfile(
  profile: string,
  name: string,
): Promise<SkillsPayload> {
  return skillsAction({ action: 'rename', profile, name });
}

export function deleteSkillProfile(profile: string): Promise<SkillsPayload> {
  return skillsAction({ action: 'delete', profile });
}

export function setProfileSkill(
  profile: string,
  skill: string,
  enabled: boolean,
): Promise<SkillsPayload> {
  return skillsAction({ action: 'set_skill', profile, skill, enabled });
}
