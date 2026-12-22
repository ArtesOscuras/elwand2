# Skills

Each skill lives in a category folder:

```
skills/
  web/
    api-recon/
      SKILL.md        <- the skill (optional frontmatter + markdown body)
      scripts/        <- extra files are allowed and can be read by the agent
    browser/
      SKILL.md
```

Optional frontmatter:

```markdown
---
name: browser
description: One line shown in the Skills view and the prompt.
---
```

## Profiles

Skills are organized into installation-wide **profiles** stored in
`settings.json` under `skill_profiles` (not tied to a session). Every install
ships with two built-in profiles:

- `agent` — **Agent**
- `investigator` — **Investigator**

Users can create, rename and delete custom profiles (built-in profiles cannot
be deleted) and toggle which skills are active for each profile from the
**Skills** workspace.

Only the skills enabled in the **active profile** are injected into the system
prompt. The active profile is selected from the **Agent** workspace:

```json
{
  "skill_profiles": {
    "active": "agent",
    "profiles": {
      "agent": {
        "name": "Agent",
        "builtin": true,
        "skills": {"web/api-recon": true, "web/browser": true}
      },
      "investigator": {
        "name": "Investigator",
        "builtin": true,
        "skills": {"web/api-recon": true, "web/browser": true}
      }
    }
  }
}
```

Consultor is a secondary mode available to every profile; it uses the same
active profile's skills and system prompt. Switching profiles shares the
session message history and only changes the skills block in the next prompt,
which makes the prompt cache miss (compact before switching to control cost).
