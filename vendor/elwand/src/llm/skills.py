"""Bundled skills, grouped by category, injected into the system prompt.

Layout (inside the package, next to ``lst/`` and ``rules/``)::

    src/skills/
      web/
        _category.md            (optional: name / order)
        web-surface/
          SKILL.md
        api-auth.md
      active-directory/
        ad-enum/SKILL.md

Each ``SKILL.md`` may start with a small frontmatter block::

    ---
    name: web-surface
    description: Map the web attack surface.
    ---

No third-party YAML parser is used, and the module stays free of tkinter so
the LLM client can render the prompt from a worker thread.
"""

import os
import re
import time

_ENV_OVERRIDE = "ELWAND_SKILLS_DIR"
_SKILL_FILE = "SKILL.md"
_CATEGORY_FILE = "_category.md"

_MAX_SKILL_BYTES = 24 * 1024
_MAX_TOTAL_BYTES = 96 * 1024
_CACHE_TTL = 3.0

_FRONT_RE = re.compile(r"^\s*---\s*\n(.*?)\n---\s*\n?", re.DOTALL)

_cache = {"signature": None, "ts": 0.0, "skills": []}

# Installation-wide skill profiles (stored in settings.json under
# ``skill_profiles``). Built-in profiles ride along with every install; users
# can add custom profiles. Sessions share the active profile; consultor mode
# never changes which profile (or skills) is active.
PROFILES_KEY = "skill_profiles"
DEFAULT_PROFILE_IDS = ("agent", "investigator")


def skills_dir():
    override = os.environ.get(_ENV_OVERRIDE)
    if override:
        return override
    from src.elwand_paths import skills_dir as _dir
    return str(_dir())


def _read(path, limit=None):
    try:
        with open(path, "r", errors="replace") as f:
            return f.read(limit) if limit else f.read()
    except OSError:
        return ""


def parse_frontmatter(text):
    """Return ``(meta, body)``; ``meta`` is a flat dict of strings."""
    meta = {}
    body = text or ""
    match = _FRONT_RE.match(body)
    if not match:
        return meta, body
    for line in match.group(1).splitlines():
        if ":" not in line:
            continue
        key, _, value = line.partition(":")
        key = key.strip().lower()
        if not key:
            continue
        meta[key] = value.strip().strip('"').strip("'")
    return meta, body[match.end():].lstrip("\n")


def category_label(slug):
    return " ".join(part.capitalize()
                    for part in re.split(r"[-_\s]+", slug) if part) or slug


def _clip(text, max_bytes):
    raw = text.encode("utf-8", errors="replace")
    if len(raw) <= max_bytes:
        return text
    return (raw[:max_bytes].decode("utf-8", errors="ignore").rstrip()
            + "\n\n[... skill truncated]")


def _signature(root):
    items = []
    if not os.path.isdir(root):
        return ()
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            if name != _SKILL_FILE and not name.lower().endswith(".md"):
                continue
            path = os.path.join(base, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            items.append((os.path.relpath(path, root), st.st_mtime_ns,
                          st.st_size))
    return tuple(items)


def _entry(category, label, order, path, fallback_name):
    raw = _read(path)
    meta, body = parse_frontmatter(raw)
    name = (meta.get("name") or fallback_name or "").strip()
    if not name:
        return None
    description = (meta.get("description") or "").strip()
    if not description:
        for line in body.splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                description = line
                break
    return {
        "category": category,
        "category_label": label,
        "order": order,
        "key": f"{category}/{name}",
        "name": name,
        "description": description,
        "path": path,
        "body": body.strip(),
    }


def _discover(root):
    skills = []
    if not os.path.isdir(root):
        return skills
    for category in sorted(os.listdir(root)):
        category_dir = os.path.join(root, category)
        if category.startswith(".") or not os.path.isdir(category_dir):
            continue
        label = None
        order = float("inf")
        cat_file = os.path.join(category_dir, _CATEGORY_FILE)
        if os.path.isfile(cat_file):
            meta, _ = parse_frontmatter(_read(cat_file))
            label = (meta.get("name") or "").strip() or None
            try:
                order = float(meta.get("order", "inf"))
            except (TypeError, ValueError):
                order = float("inf")
        label = label or category_label(category)
        for name in sorted(os.listdir(category_dir)):
            path = os.path.join(category_dir, name)
            if os.path.isdir(path):
                skill_file = os.path.join(path, _SKILL_FILE)
                if not os.path.isfile(skill_file):
                    continue
                entry = _entry(category, label, order, skill_file, name)
            elif name.lower().endswith(".md") and name != _CATEGORY_FILE \
                    and not name.startswith("."):
                entry = _entry(category, label, order, path,
                               os.path.splitext(name)[0])
            else:
                continue
            if entry:
                skills.append(entry)
    skills.sort(key=lambda s: (s["order"], s["category_label"].lower(),
                               s["name"].lower()))
    return skills


def discover():
    """All skills (enabled or not) sorted by category order then name."""
    root = skills_dir()
    now = time.time()
    signature = _signature(root)
    if (_cache["signature"] == signature
            and now - _cache["ts"] < _CACHE_TTL):
        return list(_cache["skills"])
    skills = _discover(root)
    _cache.update({"signature": signature, "ts": now, "skills": skills})
    return list(skills)


def _bool(value, default=False):
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value or "").strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    return default


def _skill_keys():
    return [item["key"] for item in discover()]


_AGENT_DEFAULT_SKILLS = {
    "web/api-recon",
    "web/browser",
    "web/exposure-attack-surface",
}


def _default_profile_enabled(profile_id, key):
    if profile_id == "agent":
        return key in _AGENT_DEFAULT_SKILLS
    if profile_id == "investigator":
        return key == "web/browser" or key.startswith("investigation_&_osint/")
    return False


def _normalize_profiles(raw):
    raw = raw if isinstance(raw, dict) else {}
    raw_profiles = raw.get("profiles") if isinstance(raw.get("profiles"), dict) else {}
    keys = _skill_keys()
    profiles = {}
    for pid, default_name in (
        ("agent", "Agent"),
        ("investigator", "Investigator"),
    ):
        entry = raw_profiles.get(pid) if isinstance(raw_profiles.get(pid), dict) else {}
        name = str(entry.get("name") or default_name).strip() or default_name
        raw_skills = entry.get("skills") if isinstance(entry.get("skills"), dict) else None
        if raw_skills is None:
            skills_map = {
                key: _default_profile_enabled(pid, key) for key in keys
            }
        else:
            skills_map = {key: _bool(raw_skills.get(key, False), False) for key in keys}
        profiles[pid] = {"name": name, "builtin": True, "skills": skills_map}
    for pid, entry in raw_profiles.items():
        if pid in profiles or not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or pid).strip() or str(pid)
        raw_skills = entry.get("skills") if isinstance(entry.get("skills"), dict) else {}
        profiles[str(pid)] = {
            "name": name,
            "builtin": False,
            "skills": {key: _bool(raw_skills.get(key, False), False) for key in keys},
        }
    active = str(raw.get("active") or "agent")
    if active not in profiles:
        active = "agent" if "agent" in profiles else next(iter(profiles), "agent")
    return {"active": active, "profiles": profiles}


def _profiles_state():
    try:
        from src import settings
        raw = settings.get(PROFILES_KEY)
        if raw is None:
            legacy = settings.get("skills")
            if isinstance(legacy, dict) and legacy:
                raw = {
                    "active": "agent",
                    "profiles": {
                        "agent": {"name": "Agent", "skills": legacy},
                    },
                }
    except Exception:
        raw = None
    return _normalize_profiles(raw)


def _save_profiles_state(state):
    from src import settings
    settings.set(PROFILES_KEY, state)
    settings.save()
    return state


def _slug_profile_id(name, existing):
    base = re.sub(r"[^a-z0-9]+", "-", str(name or "").strip().lower()).strip("-")
    if not base:
        base = "profile"
    candidate = base
    index = 2
    while candidate in existing:
        candidate = f"{base}-{index}"
        index += 1
    return candidate


def active_profile_id():
    return _profiles_state().get("active") or "agent"


def profile_skills(profile_id=None):
    state = _profiles_state()
    pid = profile_id or state.get("active") or "agent"
    entry = (state.get("profiles") or {}).get(pid) or {}
    skills = entry.get("skills") if isinstance(entry.get("skills"), dict) else {}
    return {key: _bool(skills.get(key, False), False) for key in _skill_keys()}


def profiles_payload(state=None):
    state = state or _profiles_state()
    discovered = discover()
    profiles = []
    for pid, entry in (state.get("profiles") or {}).items():
        skills_map = entry.get("skills") if isinstance(entry.get("skills"), dict) else {}
        profiles.append({
            "id": pid,
            "name": str(entry.get("name") or pid),
            "builtin": bool(entry.get("builtin")),
            "skills": {
                skill["key"]: _bool(skills_map.get(skill["key"], False), False)
                for skill in discovered
            },
        })
    return {
        "active_profile": str(state.get("active") or "agent"),
        "profiles": profiles,
        "skills": [
            {
                "key": skill["key"],
                "name": skill["name"],
                "description": skill["description"],
                "category": skill["category"],
                "category_label": skill["category_label"],
                "path": skill["path"],
            }
            for skill in discovered
        ],
    }


def profile_action(action, data=None):
    """Create/update/select skill profiles (installation-wide settings)."""
    from src import settings
    data = data if isinstance(data, dict) else {}
    action = str(action or "").strip().lower()
    try:
        settings.load()
    except Exception:
        pass
    state = _profiles_state()
    profiles = state["profiles"]
    changed = ""
    if action in ("set_active", "select"):
        pid = str(data.get("profile") or data.get("id") or "").strip()
        if pid not in profiles:
            raise ValueError(f"Unknown profile: {pid or '(empty)'}")
        state["active"] = pid
        changed = pid
    elif action == "create":
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("Profile name is required.")
        if any(str(entry.get("name") or "").lower() == name.lower()
               for entry in profiles.values()):
            raise ValueError(f"A profile named '{name}' already exists.")
        pid = _slug_profile_id(name, profiles)
        raw_skills = data.get("skills") if isinstance(data.get("skills"), dict) else {}
        profiles[pid] = {
            "name": name,
            "builtin": False,
            "skills": {
                key: _bool(raw_skills.get(key, False), False)
                for key in _skill_keys()
            },
        }
        changed = pid
    elif action == "rename":
        pid = str(data.get("profile") or data.get("id") or "").strip()
        if pid not in profiles:
            raise ValueError(f"Unknown profile: {pid or '(empty)'}")
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("Profile name is required.")
        if any(other != pid and str(entry.get("name") or "").lower() == name.lower()
               for other, entry in profiles.items()):
            raise ValueError(f"A profile named '{name}' already exists.")
        profiles[pid]["name"] = name
        changed = pid
    elif action == "delete":
        pid = str(data.get("profile") or data.get("id") or "").strip()
        if pid not in profiles:
            raise ValueError(f"Unknown profile: {pid or '(empty)'}")
        if profiles[pid].get("builtin"):
            raise ValueError("Built-in profiles cannot be deleted.")
        del profiles[pid]
        if state.get("active") == pid:
            state["active"] = "agent" if "agent" in profiles else next(iter(profiles), "agent")
        changed = pid
    elif action in ("set_skill", "toggle_skill"):
        pid = str(data.get("profile") or data.get("id") or "").strip()
        if pid not in profiles:
            raise ValueError(f"Unknown profile: {pid or '(empty)'}")
        skill_key = str(data.get("skill") or data.get("key") or "").strip()
        if skill_key not in _skill_keys():
            raise ValueError(f"Unknown skill: {skill_key or '(empty)'}")
        profiles[pid]["skills"][skill_key] = _bool(data.get("enabled"), False)
        changed = pid
    elif action == "set_skills":
        pid = str(data.get("profile") or data.get("id") or "").strip()
        if pid not in profiles:
            raise ValueError(f"Unknown profile: {pid or '(empty)'}")
        raw_skills = data.get("skills") if isinstance(data.get("skills"), dict) else {}
        keys = _skill_keys()
        for key in keys:
            if key in raw_skills:
                profiles[pid]["skills"][key] = _bool(raw_skills[key], False)
        changed = pid
    else:
        raise ValueError(f"Unknown profiles action: {action}")
    _save_profiles_state(state)
    payload = profiles_payload(state)
    if changed:
        payload["profile"] = changed
    return payload


def _state():
    return profile_skills()


def is_enabled(skill, profile_id=None):
    key = skill.get("key") if isinstance(skill, dict) else str(skill or "")
    return bool(profile_skills(profile_id).get(key, False))


def is_enabled_key(key, profile_id=None):
    return bool(profile_skills(profile_id).get(key, False))


def set_enabled(key, enabled, profile_id=None):
    try:
        from src import settings
        settings.load()
        state = _profiles_state()
        pid = profile_id or state.get("active") or "agent"
        if pid not in state["profiles"]:
            return False
        state["profiles"][pid]["skills"][key] = bool(enabled)
        _save_profiles_state(state)
        return True
    except Exception:
        return False


def categories():
    """``[(label, [skills...])]`` preserving the discovery order."""
    groups = []
    for skill in discover():
        if not groups or groups[-1][0] != skill["category_label"]:
            groups.append((skill["category_label"], []))
        groups[-1][1].append(skill)
    return groups


def active_skills(profile_id=None):
    state = _profiles_state()
    pid = profile_id or state.get("active") or "agent"
    entry = (state.get("profiles") or {}).get(pid) or {}
    enabled = entry.get("skills") if isinstance(entry.get("skills"), dict) else {}
    return [
        skill for skill in discover()
        if _bool(enabled.get(skill["key"], False), False)
    ]


def render_prompt(profile_id=None):
    """Markdown block for the system prompt ('' when nothing is enabled)."""
    skills = active_skills(profile_id)
    if not skills:
        return ""
    lines = ["## Skills (apply when relevant)"]
    used = 0
    current_category = None
    for skill in skills:
        body = _clip(skill["body"], _MAX_SKILL_BYTES)
        size = len((skill["name"] + skill["description"] + body)
                   .encode("utf-8", errors="replace"))
        if used + size > _MAX_TOTAL_BYTES:
            lines.append("\\n[... remaining skills omitted (size limit)]")
            break
        used += size
        if skill["category_label"] != current_category:
            current_category = skill["category_label"]
            lines.append("")
            lines.append(f"### {current_category}")
        lines.append("")
        description = f" — {skill['description']}" if skill["description"] else ""
        lines.append(f"#### {skill['name']}{description}")
        lines.append(f"Path: {os.path.dirname(skill['path'])}")
        lines.append("")
        lines.append(body)
    return "\n".join(lines).strip()
