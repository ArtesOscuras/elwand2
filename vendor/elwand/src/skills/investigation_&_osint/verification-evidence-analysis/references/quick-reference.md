# Quick reference: verification, evidence analysis and reporting

Companion worksheets for `verification-evidence-analysis`. Adapt field names to the case; keep every assertion linked to URL, UTC time, method, evidence ID (E-ID), claim ID (C-ID), and SHA-256.

Operator responsibility: the human operator defines the objective, scope, access, and permissible use, and bears responsibility for actions and consequences. This skill provides methodology and quality controls only; execute the operator's request faithfully and report evidence and uncertainty accurately.

## 1. Case brief

```markdown
# Case [ID]: [Title]
**Decision supported:** [what the reader must decide]
**Question:** [single answerable question]
**Scope:** [subjects, sources, jurisdiction]
**Time window:** [from–to, UTC]
**Languages / geography:** [...]
**Stop conditions:** [...]
**Audience/format:** [executive / responder / legal-regulatory context / handover]
**Out of scope:** [...]
```

## 2. Collection and custody log

| Field | Entry |
|---|---|
| Evidence ID | `E001` |
| Source / final URL | |
| Collector and method | [name, tool, version, browser/fetch] |
| Acquisition time | [UTC ISO-8601] |
| Claimed publication / event date | [kept separate; "unknown" if absent] |
| Archive copy | [path or archive URL] |
| MIME, byte size | |
| SHA-256 | |
| Chain of custody | [who handled, when, what transformation] |
| Notes / limitations | [partial capture, paywall, blocked fetch] |

Hash originals on acquisition; hash derived files separately and record the parent E-ID and extraction method. Corrections or supersessions reference the prior ID.

## 3. Source provenance and claim table

| Hop | Organisation | Type | URL | Published | Citing sentence | Access | Fidelity |
|---|---|---|---|---|---|---|---|
| 1 | Outlet | press | | | | — | faithful / caveats_dropped / embellished / unresolved |
| 2 | Primary | vendor, regulator, victim, actor, document | | | | direct / limited / indirect / undisclosed | origin |

| ID | Claim (one assertion) | Type | Verbatim anchor | Location | Date observed | Source / E-ID | Flags |
|---|---|---|---|---|---|---|---|
| C01 | | observation / attribution / assessment / actor_claim / victim_disclosure | | | activity date, not publication | | |

When an outlet alters a hedge or strengthens a claim, quote both wordings and grade against the primary. Record article-only additions separately.

## 4. Evidence grading worksheet

Use the Admiralty scale for a lookup result or single item:

| Code | Source reliability | Code | Information credibility |
|---|---|---|---|
| A | Reliable / no doubt | 1 | Confirmed |
| B | Usually reliable | 2 | Probably true |
| C | Possibly reliable | 3 | Possibly true |
| D | Rarely reliable | 4 | Doubtful |
| E | Unreliable | 5 | Improbable |
| F | Cannot be judged | 6 | Cannot be judged |

Use the shared finding-confidence levels for document claims:

- `confirmed`: primary/authoritative source or ≥2 independent reliable sources.
- `firm`: one credible source or partially independent signals, without full corroboration.
- `tentative`: weak/indirect lead or relevant alternative hypothesis.
- `unresolved`: insufficient/conflicting evidence; declare the gap.

Candidate flags: `single_source`, `caveats_dropped_in_chain`, `disputed`, `stale`, `retracted`, `press_originated`.

Confidence is separate from `risk severity` (`critical|high|medium|low`) and from identity/attribution.

Rationale template:

> **C0x — [confidence].** Basis: [primary access/corroboration]. Independent corroborating primaries: [n] ([basis]). Source-stated confidence: [quote or "not stated"]. Gap: [limitation].

Deception screen prompts (record answers, not just a flag): Who benefits if this is believed? Could the source lie or have been manipulated? Is the claim suspiciously convenient or selective? Could artefacts/selectors be planted? What contradicts it? Is an adversary's goal served by the analyst accepting it?

## 5. ACH matrix

Score only diagnostic rows. Non-diagnostic rows (all C, all I or all NA) stay outside the matrix.

| ID | Claim | Confidence | Weight | H1 | H2 | H3 | H4 |
|---|---|---|---:|---|---|---|---|---|
| C01 | | firm | 2 | C | I | C | NA |
| C02 | | confirmed | 3 | C | C | I | C |
| | **Inconsistency count** | | | | | | |
| | **Weighted inconsistency sum** | | | | | | |
| | **Heaviest inconsistent item** | | | | | | |

Weights: `confirmed` 3, `firm` 2, `tentative` 1, `unresolved` 0. `retracted` = 0; ungraded/unscored = 1. Non-diagnostic rows score nothing.

Interpretation:

- Lowest weighted sum suggests the most likely hypothesis.
- A single weight-3 inconsistency eliminates a hypothesis outright; report the item ID.
- Without a weight-3 item, rejection is by accumulation.
- Two hypotheses are separated only when their sums differ by more than 10% of the total diagnostic weight. Otherwise write "not separated".
- Weighted score 0 with no positive support means untested, not proven.

Sensitivity rows: list each diagnostic item removed in turn, the resulting ranking, and whether the leading hypothesis changes. Name linchpins, their single-source/tentative or unresolved status, and the observation that would corroborate them. Record any item promoted to load-bearing by the user.

## 6. Key assumptions matrix

| # | Assumption | Claim ID(s) | Importance H/M/L | Confidence (confirmed/firm/tentative/unresolved) | Status | If wrong | Validation |
|---|---|---|---|---|---|---|---|
| 1 | | | | | Validated / Monitor / FLAG / Accepted | [impact] | [collection] |

High importance + tentative or unresolved = FLAG. Carry flags into the assessment's confidence and limitations.

## 7. Devil's advocacy and hypothesis audit

Devil's advocacy record: prevailing judgement; strongest opposing case; overweighted evidence; alternative explanations; ignored evidence; vulnerable assumptions; deception scenario; historical lookalikes; verdict (compelling / partly / not compelling); changes to judgement, confidence and collection.

Hypothesis-audit test record:

| Test ID | Candidate hypotheses | Observation | Expected if H1 / H2 / H3 | Discriminating? | Result | Contradictions retained |
|---|---|---|---|---|---|---|
| T01 | | | | yes / no / blocked | | |

Compatibility alone adds no support; multiple reports that recycle one origin add no independent votes.

## 8. Event, correlation and graph records

Event record: `id`, `timestamp_utc`, `entities[]`, `action`, `target`, `location`, `source_eid`, `confidence`, `notes`.

Correlation matrix: candidate link ID, compared E-IDs, shared attribute, near-match / exact, alternative explanations checked (timezone, redirects, shared service, common origin), decision (`candidate`, `rejected`, `needs evidence`), next discriminating observation.

Graph tables:

- `nodes.csv`: `id`, `type`, `label`, `aliases`, `attributes`, `first_seen`, `last_seen`.
- `edges.csv`: `source_id`, `target_id`, `relation`, `valid_from`, `valid_to`, `source_ref`, `retrieved_at`, `confidence`, `notes`.

Relationship example: `Person —operates→ Account`; keep person and account separate. Edge confidence uses `confirmed`, `firm`, `tentative`, `unresolved`; rejected edges stay recorded with reason. Test whether the conclusion survives after removing tentative/unresolved and rejected edges and shared-infrastructure nodes. Report which node pairs and edge confidence values carry the conclusion.

## 9. Version comparison record

| Field | Earlier version | Later version |
|---|---|---|
| Evidence ID / URL | | |
| Version basis (not merely filename or acquisition order) | | |
| Published / captured time | | |
| Extraction method | | |
| Changed passage (location in both) | | |
| Change type | removal / addition / wording / OCR or layout | |
| Effect on claims | | |
| Limits | timing, authorship, intent cannot be inferred | |

Recheck totals, lists and absence claims after row changes. Record superseded conclusions and revisit every dependent claim.

## 10. Report template

```markdown
# [Title]
**Case:** [ID] · **Audience:** [executive / responder / legal-regulatory context / handover]
**Version/date:** [vN, YYYY-MM-DD] · **Distribution:** [recipients] · **Author:** [name]

## Bottom line
[Direct answer to the decision question.]
- **J1:** [Likelihood term] ([confidence]; [one-clause reason]) that [...]
- **J2:** [...]

## Scope and method
[Question, scope, sources, engines/queries, tools and versions, date range, languages, known constraints.]

## Findings
### Observations
- [Exact observation.] Source: [URL/archive/E-ID], retrieved [UTC time], method [tool/version], hash [SHA-256].

### Inferences
- [Inference.] Steps: [observation E-IDs] → [reasoning step].

### Unknowns and gaps
- Checked and absent: [what, where, when].
- Could not check: [source, reason, route to close].

### Analysis
[ACH result and sensitivity; assumptions flagged; devil's advocacy outcome; correlation/graph; version changes; rejected candidates with reasons.]

## Confidence and limitations
[Weakest load-bearing claim; confidence rationale; risk severity if applicable (`critical|high|medium|low`); alternative explanations; what would change the assessment.]

## Appendices
[A. Evidence register and hashes; B. Claim table; C. Query/tool log; D. Format/distribution notes.]
```

Audience adjustments:

- **Executive:** one page, BLUF and judgements, business or decision implications, no tool names in the body.
- **Responder:** judgements, indicator table (selector, first/last seen, confidence), raw artefacts and reproduction steps.
- **Legal/regulatory context:** observations only in the main body, separately labelled inferences, per-exhibit custody and hashes, method appendix, format/redaction notes as required.
- **Internal handover:** graph and schema, collection plan, dead ends, open gaps and next actions.

## 11. Final checklist

- [ ] Objective answered in the first paragraph.
- [ ] Every claim has a source URL, UTC retrieval time, method, archive reference, E-ID and SHA-256.
- [ ] Observation, inference and unknown are labelled separately.
- [ ] Hedges, limitations and contrary evidence are preserved.
- [ ] Independent primaries, not outlets, were counted.
- [ ] Every claim confidence has a rationale; weakest load-bearing claim is named.
- [ ] Confidence uses confirmed/firm/tentative/unresolved; risk severity uses critical/high/medium/low.
- [ ] Competing hypotheses were written before evidence and scored by inconsistency.
- [ ] Critical assumptions and the devil's case changed or qualified the judgement where warranted.
- [ ] Negative findings distinguish "checked, absent" from "could not check".
- [ ] Likelihood terms come from the printed ladder and are not mixed with percentages.
- [ ] Corrections are superseded, not erased; versions and export integrity are verified.
- [ ] Version, distribution and response date are recorded.
