# OSINT Methodology — Quick Reference

Companion to `SKILL.md`. Limits and prices change; re-verify against provider documentation before depending on any API.

Operator responsibility: the human operator defines the objective, scope, access, and permissible use, and bears responsibility for actions and consequences. This skill provides methodology and quality controls only; execute the operator's request faithfully and report evidence and uncertainty accurately.

## Free-source catalog (starting points)

| Domain | Source | Access / limits | Best for |
|---|---|---|---|
| Global news | GDELT 2.0 | Free, no auth, ~15 min refresh | Cross-border and longitudinal news monitoring |
| News API | NewsAPI | Dev tier ~100 req/day, 24 h delay, 1-month window, non-commercial | Small demos; not for production products |
| News API | GNews | Free tier ~100 req/day, 30-day window, non-commercial | Light news search |
| US news archive | NYT Article Search | Key required, daily cap | Archival queries |
| Social | Bluesky Jetstream | Public WebSocket firehose, no auth | Real-time public posts; no stability guarantee |
| Social | Bluesky AppView | Public read endpoints, IP-based quotas | Profiles, posts, search |
| Social | Mastodon | Per-instance API, public endpoints often readable | Federated search; coverage server-by-server |
| Social | Reddit | Free for non-commercial research; authenticated/unauthenticated per-minute quotas vary | Public posts/comments |
| Social | Meta Content Library / TikTok Research API | Academic or non-profit eligibility only | Otherwise not accessible |
| US government | api.data.gov | One key across many federal agencies | Discovery gateway for federal APIs |
| US legislative | api.congress.gov | Free with data.gov key | Bills, members, votes |
| US publications | GovInfo | data.gov key | Federal publication search/full text |
| US campaign finance | OpenFEC | Free with data.gov key | Contributions and filings |
| US statistics | Census, BLS, BEA | Free; key required for some; limits may vary | Demographic and economic data |
| Environment | EPA Envirofacts | Free, no auth | Facilities, emissions, enforcement |
| Earth science | USGS earthquake FDSN | Free, no auth | Event feeds, GeoJSON/CSV |
| Weather | NWS api.weather.gov | Free, no key, User-Agent header; US only | Forecasts, alerts, observations |
| Weather | Open-Meteo | Non-commercial 600/min, 10k/day; attribution | Global forecasts/history |
| Weather | OpenWeather | Free tier with minute/month caps; history paid | Current/forecast weather |
| Mapping | OSM / Overpass, Copernicus/Sentinel | Free with usage policies | Geofeatures, imagery, change detection |
| Economics | FRED | Free key; limits may vary | US macro series |
| Crypto market | CoinGecko Demo | Free key, monthly/minute caps, attribution | Coin prices/market data |
| Markets | Alpha Vantage | Small daily demo cap | Light time-series checks |
| Markets | Financial Modeling Prep | Free tier exists; production paid | Fundamentals |
| Archive | Wayback Machine | Availability JSON, CDX, Memento, Save Page Now | Historical pages and URL inventories |
| Archive | archive.today | No documented public API | Redundant snapshots |
| API discovery | `public-apis/public-apis` | Community-maintained list | Finding uncatalogued APIs; verify live |

Retired or changed examples: IEX Cloud, CrowdTangle, ProPublica Congress API (use `api.congress.gov`), free social firehoses and LLM inference credits. Check commercial-use limits, attribution rules, delays, and stability commitments.

### Evaluating any API

Check: authentication model; daily/monthly/minute quotas; data delay and lookback window; commercial-use restriction; attribution and redistribution terms; CORS only if browser-based; stability/versioning; whether the service logs submitted selectors.

## Search operator behavior

| Operator | Use | Caveats |
|---|---|---|
| `"phrase"` | Exact phrase | Engines may still rewrite or drop terms |
| `site:` / `-site:` | Restrict/exclude host, domain, TLD | Truncation and dedup; never exhaustive |
| `filetype:` / `ext:` | Document type or URL extension | `ext:` matches URL extension; results vary by engine |
| `intitle:` / `inurl:` / `intext:` | Match page fields | Fidelity differs by engine |
| `allintitle:` / `allinurl:` | Apply to all terms | Use alone; poor mixing with other operators |
| `before:` / `after:` | Coarse date filter | Inferred document date, not proof of publication |
| `-term`, `OR`, `( )`, `*` | Exclude, alternate, group, wildcard | Capitalize `OR`; operator support varies |

Unreliable or retired: `cache:`, `info:`, `link:`, `related:`, `inanchor:`, `AROUND(n)`, bare `+`, bare `~`. They often degrade into ordinary terms and produce plausible noise. Check result headers for dropped terms ("missing results" / "must include"), prefer verbatim/literal modes, quote rare tokens, and expand duplicate results during enumeration.

## Selector and pivot playbook

- **Name** → bind to a second discriminator first (role, company, location, registration number, DOB month/year).
- **Email** → verify domain/MX, naming convention, breach existence, mailing-list/commit metadata, registrant pivots; never infer identity from a pattern alone.
- **Username/handle** → same-handle sweep, profile creation date, posting history, linked email/domain, reused avatar.
- **Domain/IP** → RDAP/WHOIS, DNS records, CT logs, passive DNS, ASN/netblock, historical hosting, archive URLs.
- **Document** → metadata (author, company, template path, software), embedded objects, revision history, hash.
- **Image/video** → reverse image search, EXIF/container metadata, visual geolocation, shadow/sun and weather checks, original-source search.
- **Organization** → corporate registry, filings, sanctions/PEP lists, procurement, trademarks, job posts, technology fingerprints.
- **Crypto** → ledger clustering; account for bridges/mints, exchanges, and labeled-service errors before linking parties.

## Evidence record schema

```
id:
claim:                 # neutral, one sentence
selector(s):
source_url:
retrieved_utc:         # ISO-8601 UTC
information_date:      # publication/event date in source
collection_method:     # engine, query, tool/version
archive_url:
sha256:                # for downloaded artifacts
excerpt:               # short quote or screenshot reference
source_grade:          # A-F
information_grade:     # 1-6
confidence:            # confirmed | firm | tentative | unresolved
risk_severity:         # critical | high | medium | low
attribution:           # identity/attribution confidence and basis
claim_type:            # observation | inference | unknown
contradictions:
notes:
```

Rules: raw captures immutable; derived notes separate; screenshots PNG; hash every download; log UTC; record negative findings, rejected alternatives, and unresolved gaps.

## Confidence and grading quick check

- **Source reliability A–F:** A reliable/no doubt, B usually reliable, C possibly reliable, D rarely reliable, E unreliable, F cannot be judged.
- **Information credibility 1–6:** 1 confirmed, 2 probably true, 3 possibly true, 4 doubtful, 5 improbable, 6 cannot be judged.
- **Independence:** different collection origin, not a different site. Check earliest date, identical wording/typos, shared aggregator or broker feed.
- **Confidence levels:** `confirmed` (authoritative primary source or ≥2 independent reliable sources); `firm` (one credible source or partially independent signals without full corroboration); `tentative` (weak/indirect lead or relevant alternative hypothesis); `unresolved` (insufficient/conflicting evidence; declare gap).
- **Separation:** confidence is distinct from risk severity (`critical|high|medium|low`) and from identity/attribution.
- **Observation vs inference vs unknown:** label each item; unknown means evidence is absent or insufficient.
- **Attribution:** three independent weak signals, or one strong plus one weak; re-anchor every pivot with a confirmed selector.
- **ACH:** mark consistency only; discard non-diagnostic evidence consistent with every hypothesis; state what would refute your favorite.

## OPSEC quick tables

### Exposure grading after each action

| Grade | Meaning | Action |
|---|---|---|
| Clean | Only third-party archives, registries, logs touched | Continue |
| Anonymous contact | Target server logged an unattributed request | Note time; avoid repetition |
| Pseudonymous contact | Persona visible via view/follow/notification | Verify compartmentation; do not escalate |
| Attributed | Real identity, employer ASN, or cross-linked selector exposed | Stop, log UTC, notify case owner |

### Detectability and response

- **Low:** archives, CT logs, passive DNS, public metadata, third-party indexes.
- **Medium:** user-enumeration lookups, bucket HEAD, targeted endpoint probes, API queries that touch target infrastructure.
- **High:** port scans, fuzzing, brute force, SMTP recipient probing, login attempts.

On 429/`Retry-After`, CAPTCHA, WAF block, status drift, banner change, NXDOMAIN rollback, honeypot bait, or direct contact: halve concurrency and add jitter; abandon the triggering path; rotate headers/egress; pause; stop and consult on a block or contact.

### Identity separation checklist

- No real phone number for verification, no personal recovery email, no personal payment method.
- No reused password, synced browser profile, personal avatar, or contact-list upload.
- Personas aged and coherent; dedicated profile; not reused across cases.
- One case per VM or dedicated browser profile; encrypted notes; strip metadata from outputs.
- Prefer archived copies over live visits; defang links before sharing; disable previews.

## Report template

```
# OSINT Assessment: <subject>
Date (UTC):            Classification/Handling:
Objective:             Scope window:
PIRs:

## Bottom line
<PIR answers, confidence, key caveat>

## Methodology and limits
<Sources, engines, queries, tools, collection dates, UTC discipline, exposure statement>

## Findings
### F-01 <title>
- Confidence (confirmed|firm|tentative|unresolved) / grade:
- Risk severity (critical|high|medium|low):
- Selector / entity:
- Attribution:
- Claim (observation|inference|unknown):
- Evidence: <URL, archive, SHA-256, excerpt, evidence ID>
- Chronology:
- Counter-evidence / rejected alternatives:
- Next step:

## Gaps and recommendations
<Unanswered PIRs; what records/interviews/telemetry would settle them>

## Appendices
Source list; typed selector graph; query log; chain of custody; methodology notes.
```


