import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Plus, Trash2, X } from 'lucide-react';
import { Button, Tag } from '../components/ui/primitives';
import {
  createSkillProfile,
  deleteSkillProfile,
  loadSkills,
  renameSkillProfile,
  setProfileSkill,
  type SkillDefinition,
  type SkillsPayload,
} from '../api/skills';

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function ProfileToggle({
  on,
  disabled,
  onClick,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`settings-toggle ${on ? 'is-on' : 'is-off'}`}
      disabled={disabled}
      onClick={onClick}
      aria-pressed={on}
    >
      {on ? 'ON' : 'OFF'}
    </button>
  );
}

export function SkillsWorkspace() {
  const [payload, setPayload] = useState<SkillsPayload | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [feedbackError, setFeedbackError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [showNewProfile, setShowNewProfile] = useState(false);
  const [profileName, setProfileName] = useState('');

  const applyPayload = (next: SkillsPayload, preferredId?: string) => {
    setPayload(next);
    setSelectedId((previous) => {
      const wanted = preferredId || previous || next.active_profile;
      if (next.profiles.some((profile) => profile.id === wanted)) return wanted;
      return next.profiles[0]?.id ?? '';
    });
  };

  useEffect(() => {
    let cancelled = false;
    void loadSkills()
      .then((next) => {
        if (cancelled) return;
        applyPayload(next);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedProfile = useMemo(
    () => payload?.profiles.find((profile) => profile.id === selectedId) ?? null,
    [payload, selectedId],
  );

  useEffect(() => {
    setProfileName(selectedProfile?.name ?? '');
    setFeedback('');
    setFeedbackError(false);
  }, [selectedId, selectedProfile?.name]);

  const groupedSkills = useMemo(() => {
    const skills = payload?.skills ?? [];
    const groups: { label: string; items: SkillDefinition[] }[] = [];
    for (const skill of skills) {
      let group = groups.find((item) => item.label === skill.category_label);
      if (!group) {
        group = { label: skill.category_label, items: [] };
        groups.push(group);
      }
      group.items.push(skill);
    }
    return groups;
  }, [payload]);

  const report = (message: string, isError = false) => {
    setFeedback(message);
    setFeedbackError(isError);
  };

  const createProfile = async () => {
    const name = newProfileName.trim();
    if (!name || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await createSkillProfile(name);
      applyPayload(next, next.profile);
      setNewProfileName('');
      setShowNewProfile(false);
      report(`Profile '${name}' created.`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const renameProfile = async () => {
    if (!selectedProfile || busy) return;
    const name = profileName.trim();
    if (!name || name === selectedProfile.name) return;
    setBusy(true);
    setError('');
    try {
      const next = await renameSkillProfile(selectedProfile.id, name);
      applyPayload(next, selectedProfile.id);
      report('Profile renamed.');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeProfile = async () => {
    if (!selectedProfile || selectedProfile.builtin || busy) return;
    if (
      !window.confirm(
        `Delete profile '${selectedProfile.name}'? Its skill configuration will be removed.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const next = await deleteSkillProfile(selectedProfile.id);
      applyPayload(next);
      report('Profile deleted.');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const toggleSkill = async (skillKey: string, enabled: boolean) => {
    if (!selectedProfile || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await setProfileSkill(selectedProfile.id, skillKey, enabled);
      applyPayload(next, selectedProfile.id);
      setFeedbackError(false);
      setFeedback('');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="skills-workspace">
        <div className="empty">Loading skills…</div>
      </div>
    );
  }

  if (error && !payload) {
    return (
      <div className="skills-workspace">
        <div className="settings-error">{error}</div>
      </div>
    );
  }

  return (
    <div className="skills-workspace">
      <header className="tools-head">
        <div>
          <div className="eyebrow">ELWAND / SKILLS</div>
          <h1 className="tools-title">Skills</h1>
          <p className="tools-subtitle">
            Skills are grouped into installation-wide profiles. Only the active
            profile's skills are injected into the system prompt; the profile is
            selected from the Agent workspace.
          </p>
        </div>
        <Tag>Active profile: {payload?.active_profile ?? '—'}</Tag>
      </header>

      <div className="skills-warning" role="note">
        <AlertTriangle size={16} strokeWidth={1.8} />
        <div>
          <strong>Compact before changing skills.</strong> Editing skills changes
          the system prompt prefix and turns a prompt-cache hit into a cache miss,
          significantly increasing token cost. Run <code>compact</code> in the
          console before changing skills in a profile.
        </div>
      </div>

      {error ? <div className="settings-error">{error}</div> : null}

      <div className="skills-layout">
        <aside className="skills-profiles">
          <div className="skills-panel-head">
            <span className="settings-section-title">Profiles</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setShowNewProfile((value) => !value)}
            >
              {showNewProfile ? <X size={12} /> : <Plus size={12} />}
              {showNewProfile ? 'Cancel' : 'New profile'}
            </Button>
          </div>

          {showNewProfile ? (
            <div className="skills-new-profile">
              <input
                value={newProfileName}
                placeholder="Profile name"
                autoFocus
                spellCheck={false}
                onChange={(event) => setNewProfileName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void createProfile();
                  }
                }}
              />
              <Button
                size="sm"
                variant="primary"
                disabled={busy || !newProfileName.trim()}
                onClick={() => void createProfile()}
              >
                Create
              </Button>
            </div>
          ) : null}

          <div className="skills-profile-list">
            {(payload?.profiles ?? []).map((profile) => {
              const isSelected = profile.id === selectedId;
              const isActive = profile.id === payload?.active_profile;
              const enabledCount = Object.values(profile.skills).filter(Boolean).length;
              return (
                <button
                  type="button"
                  key={profile.id}
                  className={`skills-profile ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => setSelectedId(profile.id)}
                >
                  <span className="skills-profile__name">{profile.name}</span>
                  <span className="skills-profile__meta">
                    {isActive ? <span className="skills-profile__active">active</span> : null}
                    {profile.builtin ? 'built-in' : 'custom'} · {enabledCount} skill
                    {enabledCount === 1 ? '' : 's'}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="skills-editor">
          {!selectedProfile ? (
            <div className="empty">Select a profile.</div>
          ) : (
            <>
              <div className="skills-editor__head">
                <div className="skills-editor__identity">
                  <div className="eyebrow">
                    {selectedProfile.builtin ? 'BUILT-IN PROFILE' : 'CUSTOM PROFILE'}
                    {selectedProfile.id === payload?.active_profile ? ' · ACTIVE' : ''}
                  </div>
                  <div className="skills-editor__name-row">
                    <input
                      className="skills-editor__name"
                      value={profileName}
                      spellCheck={false}
                      onChange={(event) => setProfileName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void renameProfile();
                        }
                      }}
                    />
                    {profileName.trim() &&
                    profileName.trim() !== selectedProfile.name ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void renameProfile()}
                      >
                        <Check size={12} /> Rename
                      </Button>
                    ) : null}
                    {!selectedProfile.builtin ? (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => void removeProfile()}
                      >
                        <Trash2 size={12} /> Delete
                      </Button>
                    ) : null}
                  </div>
                  <div className="skills-editor__hint">
                    Toggle the skills that should be active in this profile. Changes
                    apply to the next model request that uses this profile.
                  </div>
                </div>
                {feedback ? (
                  <span
                    className={`settings-feedback ${
                      feedbackError ? 'is-error' : 'is-ok'
                    }`}
                  >
                    {feedback}
                  </span>
                ) : null}
              </div>

              {groupedSkills.length === 0 ? (
                <div className="empty">No skills found.</div>
              ) : (
                groupedSkills.map((group) => (
                  <div className="skills-group" key={group.label}>
                    <div className="settings-section-title">{group.label}</div>
                    <div className="skills-list">
                      {group.items.map((skill) => {
                        const enabled = Boolean(selectedProfile.skills[skill.key]);
                        return (
                          <div className="skills-card" key={skill.key}>
                            <div className="skills-card__body">
                              <div className="skills-card__name">
                                {skill.name}
                                <span className="skills-card__key">{skill.key}</span>
                              </div>
                              <div className="skills-card__desc">
                                {skill.description}
                              </div>
                            </div>
                            <ProfileToggle
                              on={enabled}
                              disabled={busy}
                              onClick={() =>
                                void toggleSkill(skill.key, !enabled)
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
