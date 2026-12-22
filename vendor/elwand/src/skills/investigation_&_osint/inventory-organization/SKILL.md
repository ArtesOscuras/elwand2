---
name: inventory-organization
description: Persist investigation findings in Elwand's session inventory: choose the right object category, add or update objects, record explicit connections with reasons, manage endpoints and cookies, and keep the graph current.
---

# Inventory & Investigation Graph Organization

Use this skill whenever you discover information that may matter later: identities, accounts, organizations, domains, hosts, endpoints, phones, wallets, documents, credentials, hashes, leaks, cookies or relationships. Record useful findings as you go; do not wait until the end of the task.

The inventory is Elwand's structured investigation graph. Keep **facts in inventory objects**, **relationships in explicit connections**, **URL paths in endpoints**, **HTTP cookies in cookie objects**, and **long evidence/reports in files**. Never write directly to `databases/`, `credentials/`, `handshakes/` or other internal state; use the tools below.

## Investigation tasks: objectives first

When the task is an investigation, structure it in the inventory from the start and keep it updated as you go:

1. **Add the principal objectives first.** Before deep research, create the main target object(s) in the inventory: a business as `inventory(action="add", category="social", fields={"object_class":"company", "name":"<business name>", ...})`, a person as `category="people"`, a domain/host as `category="domains"`, etc. Confirm each canonical Entity ID with `inventory get`.
2. **Connect the objectives.** Link the main objects to each other immediately with `manage_object_connections(action="add", fields={"from":"<Entity ID>","to":"<Entity ID>","reason":"<specific relationship>"})`.
3. **Mark the principal objective as the graph origin.** Use `inventory(action="set_origin", target="<Entity ID>")` with the exact canonical 32-character hex Entity ID. The Social Graph is centered on this origin; update it if the investigation focus changes.
4. **Persist findings continuously.** During the investigation, add or update every relevant object, attribute, endpoint and cookie as facts are discovered; never wait until the end. Whenever you add or update an object, also add at least one explicit connection to a related object with a specific reason (not just "related"), unless the object has absolutely no relationship or connection to any other inventory object.

In CONSULTOR mode the mutation tools (`inventory`, `manage_object_connections`, `manage_endpoint`, `manage_cookies`) are unavailable. Do not claim to have stored anything; report findings in chat or append progress when allowed.

## Tools

| Tool | Use |
|---|---|
| `inventory` | `action="categories"` (counts), `list` (paginated, `offset`/`limit` max 50, optional `query`/`root`/`object_class`), `get` (one object, canonical **Entity ID** and connections), `add` (`fields`), `delete` (one exact target only), `set_origin` (`target=<canonical Entity ID>` marks the principal objective as the Social Graph origin). |
| `manage_object_connections` | Explicit directed edges between canonical Entity IDs. `list` requires `object=<Entity ID>`; `add` uses `fields={"from":..., "to":..., "reason":...}`; `delete` uses `target="sc-<n>"`. |
| `manage_endpoint` | Domain/subdomain/machine paths: `add`, `delete`, `note`. Target is a host FQDN, machine IP, canonical Entity ID or `#id`; `path` is normalized. |
| `manage_cookies` | Cookie objects: `status`/`list`, `get`, `add`, `update`, `activate`/`deactivate`, `delete`, `import_browser`. |
| `progress_append` | Append 1–2 short "Done" lines to `reports/progress.md` at the end of a turn; not a substitute for inventory. |
| `write` / `edit` / `read` | Reports, notes, POCs and evidence in the working directory; read before editing; do not overwrite originals. |

`webfetch` and `browser` already auto-register visited hosts/paths and upsert cookies. Check before manually duplicating them. `websearch` does not write to inventory; record useful search findings yourself.

## Categories and canonical IDs

Use `inventory(action="categories")` first, then `list`/`get` before adding to avoid duplicates. `inventory get` prints the exact **Entity ID**; use that value for connections rather than guessing.

| Category | What belongs here | `add` fields | Entity ID |
|---|---|---|---|
| `machines` | IP hosts: servers, workstations, routers, devices | `ip` required; also `hostname`, `device_type`, `os`, `domain` | opaque 32-hex Entity ID |
| `domains` | Root domains (apex hosts) | `domain` required; `protocol`, `ip`, `source`, `allow_unresolved: true` for non-resolving hosts | opaque 32-hex Entity ID |
| `subdomains` | FQDNs under a known root | `domain` = root, `subdomain`, optional `ip`; use `domains` + `allow_unresolved:true` for dead/historical names | opaque 32-hex Entity ID |
| `users` | Accounts/usernames (local or domain) | `username` required; `type`, `origin`, `machine`, `domain`, `groups`, `notes` | opaque 32-hex Entity ID |
| `credentials` | A credential for a username: password, NT hash, SSH key/certificate | `username` required; `secret` (or `password`/`hash`), `credential_type`, `domain`, `notes` | opaque 32-hex Entity ID |
| `passwords` | Reusable/observed password strings | `password` required; `origin`, `notes` | opaque 32-hex Entity ID |
| `hashes` | Password/cracking hashes (not arbitrary IDs) | `hash_type`, `hash_value`, `hashcat_mode`/`hascat_mode`, optional `salt`, `notes` | opaque 32-hex Entity ID |
| `people` | Real people: staff, officers, owners, suspects, contacts | `first_name` or `last_name` required; `company`, `domain`, `username`, `role`, `linkedin`, `source`, `interests`, `notes` | opaque 32-hex Entity ID |
| `social` | Everything social/business/artifact | `object_class` + fields below; returns opaque 32-hex Entity ID | opaque 32-hex Entity ID |
| `cookies` | HTTP cookies and session material | `name`, `value`, `domain`/`url`/`subdomain`, `path`, `user`, `type`, `notes`, attributes | opaque 32-hex Entity ID |

File categories are **list-only** through `inventory`: `dictionaries`, `rules`, `pocs`, `reports`, `handshakes`, `navigations`. Manage those with `write`/`edit`/`read` or the relevant tool, never `inventory add`/`delete`.

### Social object classes

`inventory(action="add", category="social", fields={...})` supports:

| `object_class` | Use for | Key fields / metadata |
|---|---|---|
| `group` | Organised group or collective | `name`, `object_type`, `notes` |
| `social-profile` | Profile/account on a platform | `url` or `value`/`name`, `object_type` (platform), `notes`; handle derived from URL |
| `phone` | Phone number | `number`, `object_type` (mobile/voip), `notes` |
| `bank-account` | Bank account or crypto wallet | `iban` for fiat; for crypto use `object_type="crypto-wallet"` with `address`, `network`, optional `holder` |
| `company` | Company/legal entity | `company_name` (or `name`), `registration`, `address`, `url`, `tenant`, `owner`, `notes` |
| `document` | File/document artifact | `filename`, `path`, `extension`, `url`, `owner`, `notes` |
| `property` | Real property/asset | `address`, `owner`, `registration`, `object_type`, `notes` |

Other accepted metadata keys: `holder`, `bank`, `swift`, `network`, `tenant`, `owner`, `path`, `extension`. Put source/date detail in `notes` or `metadata`. There is no dedicated email class: keep an email with the relevant `people`/`users` record or as a `social-profile` with `object_type="email"` if it must be a standalone linked entity.

### Entity ID conventions

Every registered object receives a random, opaque, persistent **Entity ID**: 32 lowercase hexadecimal characters (MD5 of random bytes), unique within the session. It is generated once when the object is first created, checked for uniqueness across all objects, and never changes when the object is updated or renamed. It is not derived from names, IPs, usernames, values or row numbers.

Always copy the exact Entity ID printed as `Entity ID:` by `inventory(action="get", ...)` or as `id=<Entity ID>` in list output. Never construct IDs from names, never use `#row` numbers, `db-*`, `social-*` or `cookie-*` strings as connection endpoints; those legacy forms are only lookup locators at most and are not canonical Entity IDs. Connection IDs such as `sc-12` remain separate connection identifiers, not object Entity IDs.

## Recording workflow

1. **Orient before writing.** Call `inventory(action="categories")`. Search with `inventory(action="list", category=..., query=...)` and use `get` on an existing object. Check whether `webfetch`/`browser` already auto-created the host, endpoint or cookie.
2. **Create one object per real-world entity.** Use the most specific category; do not duplicate a person in `people` for every mention or create a new social object for every profile unless it is a distinct entity. Prefer exact identifiers in fields. Include `source`/`notes` where the category supports it.
3. **Capture the canonical ID.** For `social` and `cookies`, the add output returns the canonical 32-character hex Entity ID. For other categories, call `inventory(action="get", ...)` to obtain and confirm the Entity ID. If `get` is ambiguous (two `Alice Smith` people, duplicate usernames), resolve with the exact `id=<Entity ID>` shown by `inventory list` (or one temporary `#row` locator for that `get` only, never as the stored connection reference).
4. **Link immediately — at least one connection per registered object.** For every object you register, add at least one explicit connection to a related object with `manage_object_connections(action="add", fields={...})` and a specific `reason`, unless the object has absolutely no relationship or connection to any other inventory object. Do not leave findings as isolated rows. `inventory get` shows current connections; `manage_object_connections(action="list", object=...)` paginates them.
5. **Verify.** After every mutation, `inventory get` the affected object(s) and check `manage_object_connections(action="list", object=...)`. Confirm the counts/fields changed as intended and no duplicate object was created.

## Connection conventions

- **Use canonical Entity IDs** for `from` and `to`; never use display names, raw IPs when an entity ID exists, or guessed IDs.
- **Give the edge a precise direction and reason.** Treat `from -> to: reason` as a readable statement. Prefer subject/child -> context/parent:
  - `<alice-entity-id> -> <company-entity-id>` — `CFO of Acme Ltd`
  - `<alice-entity-id> -> <user-entity-id>` — `controls account`
  - `<user-entity-id> -> <machine-entity-id>` — `valid account on host`
  - `<subdomain-entity-id> -> <domain-entity-id>` — `subdomain of`
  - `<domain-entity-id> -> <machine-entity-id>` — `resolves to (A record)`
  - `<cookie-entity-id> -> <user-entity-id>` — `authenticated session for account`
  - `<alice-entity-id> -> <company-entity-id>` — `works at` (company object)
- **Reason must be specific.** Never use `connected` or `related`; include qualifier/date when useful, e.g. `owns domain according to RDAP 2026-12-15` or `historical A record 2024-06`.
- Duplicate `(from, to, reason)` edges are ignored; duplicate edges with different reasons are separate claims. Avoid contradictory parallel edges; if a relationship changes, record the new dated statement or replace the stale one.
- Some links are derived from object fields in the UI graph (domain↔machine, credential↔user/domain, person↔user, group memberships). Explicit connections are for evidence-backed or cross-category relationships; do not duplicate a derived link without adding a reason that matters.
- `manage_object_connections` has **no update action**. To change a reason, `list` the object, `delete` the exact `sc-<n>`, then `add` the corrected edge. Delete stale edges one by one.

## Updating objects and relationships

`inventory` exposes `add` and `delete`, not `update`. Some `add` calls are upserts; others always insert. Check the table before changing existing data.

| Object | Safe update path |
|---|---|
| `machines` | `add` with the same `ip` updates `last_seen` and non-empty `hostname`/`device_type`/`os`/`domain`. First `get` the machine and include its existing fields when re-adding (an omitted `device_type` can reset it to `device unknown`). |
| `domains` / `subdomains` | `add` with the same domain/FQDN updates `last_seen`, and supplied `protocol`/`method`/`ip`; include known values so empty fields do not erase them. For historical/dead hosts use `category="domains"` with `allow_unresolved` and `source`. |
| `cookies` | Use `manage_cookies(action="update", target="<cookie Entity ID>", fields={...})` for value/metadata/attributes. It does not change activation. Before `activate`/`deactivate`, inspect with `status` or `get` in the same turn. |
| `endpoints` | Use `manage_endpoint(action="note", target=..., path=..., scheme=..., port=..., note="...")` to set/change/remove a note. To change path/port/scheme, `delete` then `add`. `add` auto-registers an unknown host if valid. |
| `connections` | No update action: delete `sc-<n>` and re-add with the corrected reason/endpoints. |
| `users` | `add` for an existing username is ignored for fields (`INSERT OR IGNORE`). No model-facing field update; for a correction, capture connections, delete the exact target, add the corrected record, recreate connections. |
| `credentials`, `passwords`, `hashes` | `add` always inserts a new credential/hash row (passwords dedupe by value); no update action. `list` first to avoid duplicates; for a superseded secret, add the new observation, or delete the exact obsolete `#id` and re-add if a clean correction is required. |
| `people` | No model-facing update; `add` always creates a new person. Avoid duplicate entries; for a correction, capture connections, delete the exact person, add the corrected person and reconnect. |
| `social` | No model-facing update; `add` always creates a new object with a new Entity ID. To correct an object, `get` and `list` its connections, delete the old Entity ID (this also deletes its connections), add the replacement and recreate the links with the new Entity ID. |

When a **fact changes**: update the supported object fields first; if updating is unsupported, replace cleanly rather than leaving two contradictory objects. When a **relationship changes** (new IP, new owner, new role, new cookie user): add a new edge with a dated/sourced reason if the old edge is part of the history; delete the old `sc-<n>` only if it is wrong or no longer valid. Re-verify `inventory get` and connection lists afterward.

For deletion: always resolve the exact target via `list`/`get` first. Bulk deletion (`all`, `*`, category-wide) is rejected. Deleting a `social` object or cookie also removes its connections; deleting a machine/domain removes its DB content, so capture any needed connections/notes before deleting. Never delete an object just to hide a contradiction.

## Category selection guide for investigations

- **Person / identity:** `people` for the human; `social-profile` for accounts; `phone` for numbers; `social-profile`/`notes` for email. Connect `person -> profile`, `person -> phone`, `person -> company`, `person -> user`.
- **Company / business / due diligence:** `social` with `object_class="company"`; attach registration/address/owner; connect persons, domains, wallets, documents and properties.
- **Domain / website / infrastructure:** `domains` for roots; `subdomains` (or `domains` + `allow_unresolved`) for host names; `machines` for IPs; `manage_endpoint` for paths. Connect subdomain -> domain, domain -> machine and domain -> company as evidence supports.
- **Crypto:** wallet = `social` object `object_class="bank-account"`, `object_type="crypto-wallet"`, `address`, `network`; connect wallet -> person/company/document with an evidence-based reason. Keep transaction IDs/exchanges in notes/reports; `hashes` is for password hashes.
- **Phone / social media / groups:** `social` objects (`phone`, `social-profile`, `group`); connect to people/companies and to each other only with evidence — a shared handle is not identity proof.
- **Leaks / credentials:** `people`/`users` for the identity; `credentials` for a username+secret pair; `passwords` for standalone password strings; `hashes` for cracking hashes; add a connection such as `<credential-entity-id> -> <domain-entity-id>` (`credential for domain`) and `<user-entity-id> -> <machine-entity-id>` (`account on host`).
- **Documents / properties / bank accounts:** `social` with the matching class; link to owner/company/domain/person.
- **Cookies:** `manage_cookies`/`cookies`; record `user`, `domain`, `subdomain`, `type`, `notes`; connect that cookie Entity ID to the account/domain/user it belongs to.

## Worked call patterns

```text
# Orient and avoid duplicates
inventory(action="categories")
inventory(action="list", category="people", query="Alice")

# Create a person, then a company, then link them
inventory(action="add", category="people", fields={
  "first_name":"Alice","last_name":"Smith","company":"Acme Ltd",
  "role":"CFO","source":"https://acme.example/team"})
inventory(action="add", category="social", fields={
  "object_class":"company","name":"Acme Ltd","company_name":"Acme Ltd",
  "registration":"...","url":"https://acme.example","notes":"registry checked 2026-12-15"})
# copy the exact Entity IDs returned by get/list
inventory(action="get", target="<entity-id-from-add>")
inventory(action="set_origin", target="<company-entity-id>")
manage_object_connections(action="add", fields={
  "from":"<alice-entity-id>","to":"<company-entity-id>","reason":"CFO of Acme Ltd"})

# Add infrastructure and an endpoint; use allow_unresolved for dead/historical names
inventory(action="add", category="domains", fields={"domain":"acme.example","protocol":"https"})
inventory(action="add", category="domains", fields={
  "domain":"old.acme.example","allow_unresolved":true,"source":"crt.sh 2026-12-15"})
manage_endpoint(action="add", target="acme.example", path="/admin", scheme="https")
manage_endpoint(action="note", target="acme.example", path="/admin", scheme="https",
  note="login page; found via archived sitemap")
manage_object_connections(action="add", fields={
  "from":"<old-subdomain-entity-id>","to":"<domain-entity-id>",
  "reason":"historical subdomain (crt.sh 2026-12-15)"})

# Cookie workflow: add inactive, inspect, activate, then link
manage_cookies(action="add", fields={
  "name":"session","value":"...","domain":"acme.example","user":"alice",
  "notes":"captured after login"})
manage_cookies(action="status", url="https://acme.example/")
manage_cookies(action="activate", target="<cookie-entity-id>", channel="webfetch")
manage_object_connections(action="add", fields={
  "from":"<cookie-entity-id>","to":"<user-entity-id>","reason":"authenticated session for account"})

# Change a connection reason: list -> delete exact sc-<n> -> add corrected
manage_object_connections(action="list", object="<alice-entity-id>")
manage_object_connections(action="delete", target="sc-14")
manage_object_connections(action="add", fields={
  "from":"<alice-entity-id>","to":"<company-entity-id>","reason":"former CFO (until 2026-11)"})
```

## Pitfalls and final check

- Never call `inventory(action="update")`; it is not a valid action. Use the upsert/update paths above or delete + re-add.
- Never pass `target="all"`, `"*"` or a bulk filter to `inventory delete` or `manage_object_connections delete`.
- Do not add file categories via `inventory`; use `write`/`edit` for `reports/`, `pocs/`, etc., and `progress_append` for the turn log.
- Do not confuse `people` (real people) with `users` (accounts/usernames), or `hashes` (cracking hashes) with arbitrary hashes/IDs.
- Do not guess IDs, skip the duplicate check, or rely on `add` to update categories that always insert.
- For every object you register, verify it has at least one explicit connection to a related object (unless it truly has no relationship or connection to any other object); never leave a registered object unconnected when a relationship exists.
- Do not begin deep research before adding the principal objective object(s) to the inventory, and do not leave the main objective unconnected or without a graph origin.
- Do not change cookie activation without inspecting status/get first; new cookies start inactive.
- End of turn: verify touched objects and their connection lists, remove stale relationships with exact `sc-<n>` IDs, note gaps as unresolved, and append 1–2 lines to progress.
