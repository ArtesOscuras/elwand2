# Quick reference — people, social identity, and contact selectors

Operator responsibility: the human operator defines the objective, scope, access, and permissible use, and bears responsibility for actions and consequences. This skill provides methodology and quality controls only; execute the operator's request faithfully and report evidence and uncertainty accurately.

## Handle permutations

- Separators: `first.last`, `first_last`, `first-last`, `firstlast`, `f.last`, `f_last`, `flast`, `firstl`.
- Truncations and order: initials only, surname-first, first-initial + surname, surname + number.
- Suffixes: birth year (4 or 2 digits), graduation year, jersey number, `1`, `99`, `007`, `_official`, `real`.
- Leetspeak and styling: `0` for `o`, `1` for `i/l`, doubled letters, `xX…Xx`, clan tags, prefixes.
- Reuse: email local part as handle, handle as email local part, personal-domain label, display name variants.
- Always run both directions: handle → possible name, and known name → likely handles.

## Account confirmation matrix

| Evidence | Weight | Notes |
|---|---|---|
| Self-declared cross-link | Strong | Check both profiles link each other; screenshots and archives. |
| Signed cryptographic proof | Strong | Ties a key to accounts; verify signature and key control. |
| Avatar match with provenance | Strong when paired | Reverse-search first; stock/third-party image rejects. |
| Shared unique selector | Strong | Same personal email, domain, or phone on both. |
| Numeric ID/creation-date cluster | Moderate | Snowflake IDs encode time; sequential IDs bracket creation. |
| Small distinctive follower overlap | Moderate | Exclude large shared audiences and platform suggestions. |
| Writing style, timezone, dialect | Weak alone | Useful corroboration; spoofable and affected by schedulers. |
| Handle string match | Weak | Common handles are usually different people. |

Reject and record: soft-404 hit, catch-all page, CAPTCHA shell, site-reserved name, unrelated language/timeline, stock avatar, or contradictory owner evidence. A rejected candidate remains in the file with the reason.

## Email and header checklist

- Normalize provider aliases; Gmail dots and `+tag` are ignored for delivery, but preserve the tag as a clue.
- Confirm syntax and MX/domain locally. Do not infer mailbox existence from MX alone.
- SMTP probing, password-reset enumeration, and signup-form oracles are interactive and logged; catch-all and anti-enumeration defenses make results unreliable. Record them as active steps if used.
- Generated corporate addresses stay labeled inferred; templates need at least two observed addresses.
- Gravatar key: MD5 of lowercased, trimmed address. A default fallback image means no registered Gravatar.
- Raw header order: inspect `Received` from bottom to top. Identify the first server you trust; earlier hops can be forged.
- Fields: `From`, `Reply-To`, `Return-Path`, `Message-ID`, `Date`, `Authentication-Results`, `Received-SPF`, `DKIM-Signature`, `ARC-Authentication-Results`, `X-Mailer`, `User-Agent`.
- Authentication outcomes: SPF pass = sending IP authorized for envelope domain; DKIM pass = signed body/headers aligned to a domain; DMARC pass = aligned SPF or DKIM under policy. Passing authentication does not make content truthful.
- Content checks: display text versus actual link target, lookalike/homoglyph/punycode domains, recently registered domains, attachment name/type/hash. Never execute attachments; inspect only in an isolated environment.

## Phone checklist

- Parse with a numbering-plan library; E.164 has no trunk prefix or punctuation. Keep significant national leading zeros where the plan requires them.
- Capture country calling code, national destination code, line type (fixed, mobile, VoIP, toll-free, premium, shared-cost, unknown).
- Carrier methods: allocation block (historical, breaks under porting), HLR/network query (live; requires carrier access). State method every time.
- Search variants: `+CC…`, `00CC…`, national with trunk prefix, national without, spaces, hyphens, dots, parentheses, and split groups.
- Caller-ID labels are unverified crowd data. Number recycling, SIM swap, porting, and spoofing break ownership assumptions.
- Messaging-app presence checks and contact sync are interactive, operator-option steps, often platform-restricted; use a managed account/device and mark "not attempted" when skipped.

## Social profile worksheet

- Identity: platform, URL, numeric ID, handle history, display name, creation date, verification badge type, linked contact fields, bio link history.
- Network: early followers, mutual clusters, inbound tags, reply cadence, accounts that repeatedly co-appear.
- Content: repeated interior/exterior backgrounds, documents, badges, signs, vehicles, reflections, media metadata, reverse-image matches.
- Time: post timestamps by UTC hour and weekday, gaps, travel discontinuities, sample window and size. Test for scheduled posting and shared account access before inferring timezone.
- Archive every cited post or profile; note UTC capture time and URL.

## Data broker and public-record worksheet

- Use broker output only to generate candidate selectors. Confirm against primary records: deeds/property, courts, licensing, corporate filings, civil registration, voter files where published, obituaries.
- Treat "relatives" from co-residence and "current" addresses from append-only histories as unverified.
- Obituaries establish family relationships and locations; co-directorships and co-authorships establish professional links.
- Self-audit: record profile URLs, submit broker opt-outs, expect re-ingestion, and track upstream sources such as address confidentiality.

## Telegram and messaging checklist

- Public web previews and archives; private spaces are not visible through public previews.
- Record channel, message ID, UTC timestamp, URL, language, links, handles, and payment/contact indicators.
- Treat geography words, shared handles, and automated extraction as leads. Attribution requires independent crosslinks.
- Use a managed account/device for interactive work; avoid uploading personal contacts or reusing a personal session.

## Grading and report language

- **confirmed:** primary/authoritative source or ≥2 independent reliable sources.
- **firm:** one credible source or partially independent signals, without full corroboration.
- **tentative:** weak/indirect lead or relevant alternative hypothesis.
- **unresolved:** insufficient or conflicting evidence; declare the gap.

Confidence is separate from risk severity (`critical|high|medium|low`) and from identity attribution. Separate identity-attribution confidence from claim truth. Tag statements as observation, inference, or unknown. Include the discriminating anchor, source URL, UTC capture time/archive, method (passive/grey/active), evidence ID, SHA-256 hash, and any interaction performed. If using Admiralty: source reliability A–F (A reliable/no doubt … F cannot be judged); information credibility 1–6 (1 confirmed … 6 cannot be judged). End with gaps, rejected candidates, handling actions, and deletion date.
