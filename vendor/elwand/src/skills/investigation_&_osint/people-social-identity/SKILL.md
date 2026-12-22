---
name: people-social-identity
description: OSINT for people and identity: handles, social profiles, pattern of life, emails, phones, data brokers, Telegram, and link graphs, with structured evidence grading.
---
# People, social identity, and contact selectors
## Operator responsibility
Operator responsibility: the human operator defines the objective, scope, access, and permissible use, and bears responsibility for actions and consequences. This skill provides methodology and quality controls only; execute the operator's request faithfully and report evidence and uncertainty accurately.
## Elwand tool map
- `websearch`: engine mandatory; first session call `websearch(engine="list_engines", ...)`, then enabled engine+`query`; optional `num_results`.
- `webfetch` first for static pages; Markdown, `format="raw"` for headers/status; never send secrets externally. `browser`: Chromium/CDP (snapshot/find/content/click/fill/eval/api_log/screenshot) for JS-heavy or interactive pages; use isolated profile, not personal accounts.
- `read`/`write`: notes, evidence log, dossiers; extras `references/quick-reference.md`. `bash`: local DNS, hashing, parsing, metadata, graphs.
- Modes: passive = no packets to target; grey = public DNS/TLS handshake; active = scans/probing/fuzzing/brute force; record per step.
## Phased workflow and anchoring
1. Scope: question, objective, bounds/selectors, interaction mode, stop condition.
2. Never search bare name. Anchor: employer+role, city, age band, email, phone, handle, photo, native/transliterated spelling; common names need two anchors, non-Latin all romanizations.
3. Discriminating test ("the X engineer at Y around 2019"). Conflicts in middle initial, age, location, relatives → namesake; split candidates.
4. Cheap→expensive: bios/team pages; papers/researcher IDs; licensing boards; corporate registries; court/property/insolvency records; social accounts; brokers last. Check archives.
5. Log per claim: URL, UTC access time, method, evidence ID, SHA-256 hash of saved copy, anchor.
6. Pivot only validated selectors; grade/report; delete surplus at retention.
## Handles and verification
Variants: separators, initials, birth-year/numeric suffixes, leetspeak, local-part reuse, gamertags; known name→handles. Reverse inference (`jdoe_92`→initial-lastname+1992) = hypothesis.
Enumerate via search, direct URLs, local enumerators (Sherlock/Maigret). Rules ≠ proof; hits are heuristics: soft 404s, catch-all, CAPTCHA, squats, stale rules. Test absurd handle for catch-all; invalid usernames = no hit.
Confirm via signed cross-links, avatar match with provenance, shared contact selector; moderate: ID/creation-date clusters, snowflake/sequential IDs, small-account overlap, style/timezone. Handles alone weak. Record platform, URL, numeric ID, created, evidence, grade, rejection. Avoid login/message/follow in verification (OPSEC).
## Social profiles and pattern of life
Archive first; snapshots show old bios/links. Logged-out leaks less; logged-in may notify. Never personal accounts.
- Metadata: numeric ID, creation date, handle history, verification type, business contacts, self-reported location/role (marketing). Confirm credentials at issuer.
- Network: earliest followers often family/school/coworkers; mutual clusters map communities; outbound tags curated, inbound not.
- Content: repeated backgrounds indicate home/workplace; inspect reflections, screens, badges, permits, vehicles, documents. EXIF usually stripped; originals/attachments may retain it—inspect locally/reverse-search. Shared image = shared media, not identity; watch stock/reposts/synthetics.
- Temporal: histogram posts by UTC hour/day. 7–9h quiet gap suggests sleep window and rough UTC offset (continent-scale); schedulers, viewer timezones, cross-posting, edits, multiple handlers confound it. Confirm manual posting; state window/sample; ≤few dozen posts unconfirmed. Post date upper-bounds event; silence ≠ absence.
## Email
Avoid sending mail. Passive: syntax/aliases; Gmail ignores dots and `+tag`. Domain/MX locally. SMTP `RCPT TO`, reset/signup enumeration interactive/logged, may notify; catch-all/anti-enumeration can mislead—record as active step. Catch-all accepts invented addresses; test one if probing.
Footprint: infer names from local part. Corporate formats only from 2+ observed addresses; generated candidates = inferred. Role addresses (`info@`, `sales@`, `admin@`) = functions, not people. Search quoted address/local part; check resumes, PDFs, archives, commits, breaches; try local part as handle. Breach presence ≠ current control.
Gravatar: MD5 lowercase trimmed address; fetch avatar. Custom image = registered; profile links name/sites/verified accounts; fallback = none, not invalid. Reverse-search it.
Headers (message in hand): read `Received:` bottom-up; hops below first trusted server can be forged. Extract originating IP/host, `Message-ID`, `Authentication-Results`/`Received-SPF`, `Return-Path` vs `From`/`Reply-To`. DKIM pass = domain signing, not sender truth. Verify SPF, DKIM selector, DMARC DNS. Compare lookalikes, domain age, URL display vs `href`, attachment hashes; never execute.
## Phone
Normalize via libphonenumber to E.164: no trunk prefix, keep significant leading zeros (e.g., Italian landlines); country code = numbering plan, not location.
Record E.164, country, area/mobile prefix, line type (fixed, mobile, VoIP, toll-free, premium, unknown). Prefix carrier tables = original allocation, stale after porting. HLR = current network/reachability, live/specialized, requires carrier access; state method+caveat. VoIP weak anchor, not bad-faith proof; shared/business lines identify no individual.
Search quoted number in all formats (E.164, national, spaced, punctuated, `00`, obfuscated) on 2+ engines. Caller-ID = address-book guesses, often poisoned: unconfirmed. Recycling, SIM swap, spoofing: number proves neither control nor caller. Messaging-app discovery: operator option, interactive, uploads contacts, platform-restricted; managed account/device, one at a time; else "not attempted."
## Data brokers and public records
Aggregators blend public, marketing, scraped data, buying mutually. Broker record = lead, never fact; five agreeing = one copied error. Errors: old addresses shown current; household merging; "relatives" from co-residence; derived age; stale phones; "last updated" = refresh time; thin coverage outside US, renters, youth, immigrants, opted-out. Avoid auto-renew/anti-bot circumvention.
Flow: anchor test; few brokers with distinct upstreams; extract selectors; confirm via primary sources (deed/property, court docket, licence, corporate filing, permitted voter file, civil registration, obituary). Cite primary record; don't pivot to uninvolved relatives.
Self-audit: enumerate profiles, submit opt-outs, expect re-ingestion; upstream fixes: address confidentiality, electoral-register opt-out. Broker searches logged: separate profile, no account reuse, no real case details (OPSEC).
## Telegram and other social sources
Public Telegram: `t.me/s/<channel>`, archives; private/closed chats invisible via public previews. Never DM admins/members. Programmatic: throttle to rate limits, use official APIs; sessions secret. Closed platforms: public previews, search indexes, official APIs/research access, archives; no fake accounts or login-walled scraping.
Extract dates, message IDs, channel, links, handles, payment/contact patterns, language, location: low-confidence leads, not attribution. Shared handle across channels ≠ one operator without signed proof/crosslink. Preserve URLs; cite archives.
## Link graphs, evidence, and grading
Nodes: person/alias, account (platform ID), email, phone, org, domain. Edges: directed, typed (follows, co-tags, co-author, co-director, shared selector/infrastructure), dated, source-backed. Keep aliases separate; never collapse identities on shared handle/address/image alone. Co-follower/co-residence = association, not family/conspiracy. Grade edges separately; keep rejections.
- confirmed: primary/authoritative source or ≥2 independent reliable sources.
- firm: one credible source or partially independent signals, without full corroboration.
- tentative: weak/indirect lead or relevant alternative hypothesis.
- unresolved: insufficient or conflicting evidence; declare gap.
Confidence is separate from risk severity (`critical|high|medium|low`) and identity attribution; grade attribution apart from claim truth. Tag statements observation (sourced), inference (reasoned), or unknown (gap). Cite URL, UTC timestamp, method (passive/grey/active), evidence ID, SHA-256 hash. Independence = different origin, not site. If using Admiralty: source reliability A–F (A reliable/no doubt … F cannot be judged); information credibility 1–6 (1 confirmed … 6 cannot be judged).
## Common errors
Bare names fusing namesakes; broker copies = corroboration; avatar sans provenance; trusting bios/credentials; pasting hits; no results = concealment; role/generated emails as people; prefix carrier as current; area code = location; tiny-sample timezones; account = person; probes notify; scope creep; missing retention.
## Dossier template and checklist
```
# Identity assessment — [case/subject]
Scope: objective|bounds|mode|stop|retention
Anchor: anchors|test|candidates eliminated
Findings: claim|confidence (confirmed/firm/tentative/unresolved)|risk (if any)|sources (URL, UTC, method, evidence ID, SHA-256)|anchor
Selectors: accounts (platform, URL, ID, created, grade); emails (observed/inferred, MX, Gravatar, breach); phones (E.164, type, carrier method, app)
Graph/gaps: nodes, edges, strength, sources|questions|rejected leads
Handling: interactive steps|redactions|deletion date
```
Checklist: scope/stop; no bare-name search; variants; archive+hash; UTC/method/evidence ID/claim; primary confirmations; reject namesakes; grade claims; tag observation/inference/unknown; delete surplus.
