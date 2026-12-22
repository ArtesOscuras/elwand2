# Exposure & Attack Surface — Quick Reference

Companion to `SKILL.md`. Operator responsibility: the human operator defines the objective, scope, access, and permissible use, and bears responsibility for actions and consequences. This skill provides methodology and quality controls only; execute the operator's request faithfully and report evidence and uncertainty accurately.

Passive = no packets to the target; grey = public DNS/TLS handshake/single metadata GET; active = scans, probing, fuzzing, brute force. Keep UTC timestamps, raw responses, and hashes.

## 1. Passive inventory and services

**Public data sources:** certificate transparency (`crt.sh/?q=%25.<domain>&output=json`, `crt.sh/?O=<org>&output=json`), passive DNS, web archives, RDAP/WHOIS, GLEIF LEI API, SEC EDGAR full-text/Exhibit 21, OpenCorporates, Wikidata SPARQL, ARIN Whois-RWS, RIPE DB REST, RIPEstat, BGPView, Team Cymru bulk WHOIS, and public internet-scan indexes. Keyless sources first; paid keys only enrich.

**Scan-index pivots:** search by IP, CIDR, ASN, organization, certificate subject/issuer/serial, JARM/JA3, favicon hash, and unique HTTP body string. Common field names:
- Shodan: `net:`, `asn:`, `org:`, `port:`, `hostname:`, `http.title:`, `http.favicon.hash:`, `ssl.cert.subject.CN:`, `ssl.jarm:`, `vuln:`, `before:`/`after:`.
- Censys: `services.port:`, `services.service_name:`, `services.tls.certificates.leaf_data.subject_dn:`, `dns.names:`, `autonomous_system.asn:`, `location.country:` with `and`/`or`/`not`.
- Free single-IP check: `https://internetdb.shodan.io/<ip>` (ports, hostnames, CPEs, vuln tags).

Record `observed_at`, port/cert facts separately from banner claims. CVE tags from version matching are hypotheses; backported patches and forged banners break them in both directions. Cross-check two scan platforms/dates before "confirmed exposure". Query by `org:`/`isp:` is network registration, not ownership; shared hosting and honeypots create false positives.

**Origin behind CDN leads:** certificate served outside CDN ASNs; favicon/body-string match outside CDN; historical DNS before CDN adoption; MX/ftp/cpanel/direct/origin/non-HTTP hosts; SPF `ip4:` authorizations. Candidate origins remain hypotheses; validation with the target's `Host` header is active.

**High-value ports to flag:** databases 3306/5432/1433/27017/6379/9200; remote access 22/3389/445/5985/5986/5900/VPN; control planes 2375/2376 Docker, 2379/2380 etcd, 6443 K8s API, 10250 kubelet; CI/CD and admin panels. CI/CD strings: Jenkins/GitLab/Argo CD/Harbor/TeamCity. Open port does not prove unauthenticated access.

**Cloud-native URL patterns:** `*.lambda-url.<region>.on.aws`, `*.execute-api.<region>.amazonaws.com`, `*.<region>.elasticbeanstalk.com`, `*.run.app`, `*.appspot.com`, `*.cloudfunctions.net`, `*.azurewebsites.net`, `*.azurecontainerapps.io`, `*.file|queue|table.core.windows.net`. Owned if CNAME/SAN/FQDN provenance ties it to the target; otherwise unverified.

## 2. Secrets and AWS account IDs

Search breach corpora, public repos/gists, package artifacts, CI logs, JS/source maps, `.env`, private keys, kubeconfig, Terraform state. Dedupe records: within one source sum disjoint `employees` and `users`; across sources take `max`, never sum. Report evidence and rotate/revoke steps.

**Offline AWS account ID from access key:** key is 4-char prefix (`AKIA`, `ASIA`, `AROA`, `AIDA`, `AGPA`, `AIPA`, etc.) + 16 base32 chars (`A-Z2-7`). Uppercase, take first 20 chars, base32-decode chars 4–20 to 10 bytes, take first 6 bytes big-endian `z`, compute `(z & 0x7FFFFFFFFF80) >> 7`, zero-pad to 12. Reject >999,999,999,999 and documented example IDs (`123456789012`, `111122223333`, `012345678901`, etc.). Extraction regex for ARNs: `arn:aws[a-z0-9-]*:[a-z0-9-]*:[a-z0-9-]*:(\d{12}):`. A decoded ID is at most a `medium` finding when tied to an owned asset.

## 3. Buckets and dependency confusion

**Endpoints (one GET each):**
- S3: `https://<name>.s3.amazonaws.com/`; listable marker `<ListBucketResult`; 403/301/307 = exists/private (follow region redirect once); 404 `NoSuchBucket` = absent.
- GCS: `https://storage.googleapis.com/<name>`; `<ListBucketResult` = listable; 403 = private; 404 = absent.
- Azure: `https://<name>.blob.core.windows.net/?comp=list`; `<EnumerationResults` = listable; 400/403 = exists/private; 404 = absent.

**Ownership-gated severity:** unverified public listable or public-read bucket: record as asset only, no finding. Verified by name token, target DNS/cert/archive provenance, or a branded key:
- Listable: `critical`, `confirmed`.
- Public-read, not listable: `medium`, `confirmed`.
- Exists, 403/400: `low`, `firm`.
- Dangling CNAME to a 404 bucket: takeover, `high`, `confirmed`.

**Key triage by filename from listing (no object-body fetch):** critical — `.sql`/dumps/`.bak`/`.sqlite`, `.env`, private keys, `.pem`/`.p12`/`.pfx`/`.kdbx`/`.ppk`/`.jks`, credentials, `.tfstate`/`terraform.tfvars`, kubeconfig; high — `.git`/`.svn`/`.hg`, config files, `.zip`/`.tar*`/`.7z`, PII patterns (employee/customer/passport/ssn/payroll/kyc); medium — logs.

**Dependency confusion:** mine manifests (`package.json`, lockfiles, `.npmrc`, `requirements.txt`, `pyproject.toml`, `pip.conf`) for internal package names. Require BOTH an internal signal (private registry binding or org-namespace token) AND public-registry 404. For `@scope/pkg`, also require `GET https://www.npmjs.com/org/<scope>` and `GET https://www.npmjs.com/~<scope>` to both 404; the npm search API can report `total:0` for privately owned scopes. Treat 200/403/5xx/timeout as not confirmable. Severity/confidence: strong private-registry signal `high`/`firm`; namespace-only `medium`/`tentative`.

## 4. DNS / email commands and SPF walk

Use public resolvers and capture raw text:
```bash
D="target.example"
dig @1.1.1.1 +short TXT "$D" | grep -i 'v=spf1'
dig @1.1.1.1 +short TXT "_dmarc.$D"
dig @1.1.1.1 +short TXT "_dmarc.$D" | grep -oE '(p|sp|pct)=[^; ]+'
dig @1.1.1.1 +short MX "$D"
dig @1.1.1.1 +short TXT "default._domainkey.$D"
dig @1.1.1.1 +short TXT "_mta-sts.$D" "*.bimi.$D" "_smtp._tls.$D"
```
Try DKIM selectors (`default`, `google`, `selector1`, `selector2`, `k1`, date/season variants) and inspect DKIM public keys/CNAMEs. Check duplicate SPF/DMARC counts; duplicates invalidate the set. Check `pct`, `sp` (explicit overrides inheritance), DMARC reporting addresses, BIMI, MTA-STS/TLS-RPT, DNSSEC state, CAA.

**SPF recursive accounting:** mechanisms costing 1 lookup: `include`, `a`, `mx`, `ptr`, `exists`, `redirect=` (skip `redirect=` if a terminal `all` is present). `ip4`, `ip6`, `all`, `v=spf1` cost 0. Weights are cumulative across all recursive hops. `>10` total lookups or `>2` void lookups => PermError (fail-open as no SPF; `medium`). Void = NXDOMAIN or NOERROR with no SPF TXT. Outcomes per include target:
- active SPF TXT → recurse;
- NXDOMAIN → void + dead lead (base `medium`; `high`/`critical` only after RDAP proves registrable domain unregistered);
- NOERROR with no SPF TXT → void, registered/stale, not takeover;
- timeout/SERVFAIL/no nameserver → transient, inconclusive, requery later;
- macro `%{...}` → count lookup, do not resolve literally.
`ptr` is deprecated (`low`).

**Verdict order (header-From spoofability via SPF/DMARC):** duplicate DMARC or SPF `+all`/bare `all` → `high`; no/malformed DMARC or `p=none` → `high`; `p=quarantine` or `p=reject pct<100` → `medium`; `p=reject pct=100` with weak effective `sp=` → `medium`; enforced `p=reject pct=100` and enforced subdomain policy → no finding. SPF `-all` does not protect the header From; DMARC alignment does. DKIM alignment is defender-side posture for legitimate mail. Actual spoofed delivery testing is active.

## 5. Identity-provider endpoints

- **Entra namespace:** `GET https://login.microsoftonline.com/getuserrealm.srf?login=admin@<domain>&xml=1` → `NameSpaceType` Managed/Federated/Unknown, `AuthURL`, `FederationBrandName`. `Managed` means no on-prem ADFS lockout buffer; `medium` posture.
- **Entra OIDC:** `GET https://login.microsoftonline.com/<domain>/.well-known/openid-configuration`; GUID in `issuer`/`token_endpoint` (`[0-9a-f]{8}-...-[0-9a-f]{12}`); `low`/`confirmed`.
- **Autodiscover v2:** `GET https://autodiscover-s.outlook.com/autodiscover/autodiscover.json/v1.0/<email>?Protocol=Autodiscoverv1` → Protocol/Url confirms M365 mailbox.
- **Seamless SSO:** `GET https://autologon.microsoftazuread-sso.com/<domain>/winauth/trust/2005/usernamemixed`; `401` + `WWW-Authenticate: Negotiate` = enabled (`low`/`firm`).
- **MDI presence:** resolve `<tenant-prefix>sensorapi.atp.azure.com` A record; resolves = defensive `low`/`firm`, not a weakness. Tenant prefix comes from the `.onmicrosoft.com` domain.
- **Microsoft federation map:** unauthenticated SOAP `GetFederationInformation` POST to `https://autodiscover-s.outlook.com/autodiscover/autodiscover.svc` with `SOAPAction: "http://schemas.microsoft.com/exchange/2010/Autodiscover/Autodiscover/GetFederationInformation"` and body `<autodiscover:Domain>target.example</autodiscover:Domain>`. Parse all `<Domain>` values namespace-agnostically; exclude seed, subdomains, `*.onmicrosoft.com`. Emit siblings as discover-only, non-confirming brand signal; `FEDERATED_WITH` edges never become attack-path pivots. No keyless equivalent for Okta/Google/SAML.
- **Okta:** test bounded slugs (`<stem>`, `<stem>-prod`, `<stem>-dev`, `<stem>corp`, `<stem>-corp`) via `https://<slug>.okta.com/.well-known/openid-configuration`; require `issuer` contains `okta.com`; `/oauth2/` = OIE, absence = Classic. After confirmation, `GET https://<slug>.okta.com/api/v1/domains` lists verified custom identity domains (tenant-map nodes).
- **ADFS:** `GET https://adfs.<domain>/adfs/ls/idpinitiatedsignon.aspx`; markers `adfs/portal/css/style.css` + `2012` = old 2012 R2 (`medium`), `adfs/portal/illustration/illustration.png` = 2016/2019, generic "federation service" = unknown. Mex `GET https://adfs.<domain>/adfs/services/trust/mex` is target-logged active work after passive confirmation; WSDL `wsdl:definitions` confirms live metadata.
- **Workspace:** MX contains `aspmx.l.google.com` or `googlemail.com`; no tenant-scoped OIDC endpoint.
- **Generic OIDC/SAML:** probe apex and `auth`, `login`, `sso`, `idp`, `iam`, `identity`, `accounts`, `oauth` hosts (bounded). OIDC `/.well-known/openid-configuration`; SAML paths `/saml/metadata`, `/FederationMetadata/2007-06/FederationMetadata.xml`, `/simplesaml/saml2/idp/metadata.php`, `/auth/saml2/metadata`. Issuer markers: `auth0.com`, `keycloak` or `/realms/<realm>`, `pingidentity`/`pingone`, `onelogin.com`, `duosecurity.com`. Public metadata = `low`/`firm`. Multiple confirmed IdPs = multiple nodes (hybrid is normal).

**User-existence oracle (active, Medium detectability; requires strong tenant confirmation, not MX alone):**
- Microsoft: `POST https://login.microsoftonline.com/common/GetCredentialType` JSON `{"Username":"<email>","isOtherIdpSupported":true}`. `IfExistsResult`: 0 exists, 6 exists in another/federated tenant, 5 throttled → back off with jitter; otherwise unresolved.
- Okta: `POST https://<org>.okta.com/api/v1/authn` JSON `{"username":"<email>","password":"<oracle-placeholder>"}` using a non-functional placeholder. Parse `errorCode`; `E0000004` = authentication failed for known account. Accept 200/401/403.
- Hard cap 20 candidates/tenant; rank admin/ops/security 9, person-shaped 6, single-token 4, generic role inbox 2. Synthesize only from a confirmed org email pattern, one address per name; without a confirmed pattern fail closed (zero candidates). Eight passive permutations are enrichment only and not oracle input.
- Store evidence with `probed_count`, split outcome lists, `credential_submitted:false`; confidence `confirmed`, severity `low`.

**SaaS footprint indicators:** email MX/SPF includes matching SaaS tenants, verification TXT prefixes (site verification/service tokens), CNAMEs to SaaS/vendor hosts, OAuth/OIDC redirects, certificate SANs, IdP app endpoints, public status/help pages. Correlate shared verification prefixes and custom domains to connect subsidiaries.

## 6. Risk model weights

`Risk = round(Likelihood × Impact × 100, 1)`; `Likelihood = combine(E, T) = 1 - Π(1 - w_i)`, weights clamped [0,1].
- Exposure `S = Σ severity_weight` (critical 1.0, high 0.4, medium 0.1, low 0.02); `E = min(1 - e^(-S/25), 1)`; owned (`owner_confidence ≥70`) proven/`confirmed` critical floors `E ≥ 0.5`. Ownership tiers (attribution, separate from confidence): ≤0 none, <40 weak, <70 moderate, <90 strong, ≥90 confirmed. Ownership caps confidence: confirmed/strong none, moderate→`firm`, weak/none→`tentative`, unless finding is proven.
- Threat weights: owned proven exploit or owned confirmed/proven critical 0.90; KEV 0.90; EPSS `min(1,epss)×0.7`; active sale 0.90; held leaked org credentials 0.80 (else); ransomware/adversary listing `high`+ 0.85; any attack chain score ≥85 adds 0.60 (binary, no stacking).
- Impact: max `asset_weight × owner_confidence/100`: typosquat 0.1; credentials/secrets/firebase-style projects 1.0; exposed admin/SSRF/smuggling/host-header/XSS/auth-bypass or payment hostname 0.9; internal-token hostname (`jenkins`, `gitlab`, `grafana`, `kibana`, `vault`, `jira`, `confluence`, `vpn`, `internal`, `staging`, `admin`, `sso`, `idp`, `okta`, `keycloak`, `adfs`) 0.85; unauth API 0.7; generic web/domain/IP 0.4; else 0.1. Match whole hostname segments (`payroll` ≠ `pay`).
- Grade: low ≤40, medium 41–60, high 61–80, critical >80. Attack-path credibility: chains need a semantic edge (secret, credential, ownership, exposed endpoint) or jewel endpoint; co-location-only (`RESOLVES_TO`/`HOSTED_ON`/`ALIAS_OF`/`LISTED_IN_CERT`) is shared-fate/blast-radius, not a kill-chain.
- Loss: record count from leaked-credential `employees`+`users`, max across sources; `low/expected/high = records × 150/165/200 USD`; `annualized = expected × (Threat/100)`, NOT composite risk. Hero logic: records >0 → $ range; records 0 + confirmed criticals >0 → "N confirmed-critical exposure(s)" (no $); both zero → "No quantified record exposure".

## 7. Monitoring schemas and tracked attributes

Fingerprint: `sha1(f"{module}\x1f{asset_key}\x1f{category}\x1f{normalized_title}")[:16]`, `normalized_title` lowercased, digit runs → `#`, whitespace collapsed. Lifecycle: `open → triaged → {risk_accepted, resolved, false_positive}`; `resolved` reappearing reopens to `open`; absent `open`/`triaged` auto-resolves; `risk_accepted`/`false_positive` untouchable automatically; only `resolved`/`false_positive` suppressed from scoring.

Tracked change attributes: webapp `status, title, server, tech, waf, cdn_name, jarm, favicon_hash, content_hash, redirect_off_scope`; certificate `not_after, issuer, self_signed`; port `ip, port, transport`; service `ip, port, product`; bucket `provider, listable, public`; credential `email, breach`; existence-only types (subdomain, ip, email, person, repo, domain, typosquat_domain, wayback_endpoint, asn, netblock) signal IP re-points as removed+new. Alert-worthy: new finding at/above threshold (default medium), or any new hot asset type (`credential`, `typosquat_domain`, `bucket`, `repo`) regardless of severity. Suppress duplicate/resolved/risk-accepted re-alerts; avoid broad watchlist rules that dedupe on per-scan finding IDs. SLA: critical 7d, high 14d, medium 30d, low 90d (active statuses only; `due_soon` within 3 days).

Outbox: enqueue with dedup `sha1(url + sorted-payload-json)[:16]`; retry backoff `min(60 × 2^attempts, 21600)` seconds; dead-letter after 8 attempts; worker every 30s; purge delivered rows older than 14d; never report queued as delivered. Webhook payload: Slack-compatible `text` plus structured summary (target, scan_a/scan_b metadata, new findings hot list, new hot assets). Chatter sources: full-corpus capture, source-aware severity (leak site/forum/telegram/paste), `tentative` confidence, isolated browser/VM for all adversary URLs, no ambient-hit promotion, retroactive corpus search on new watchlists without alert spam.

## 8. Evidence and confidence rubric

| Claim | Minimum evidence / confidence |
|---|---|
| `confirmed` exposure | Same service/IP/port in ≥2 independent reliable scan datasets or multiple dates, IP tied via controlled cert/reassigned netblock; record dates and queries. |
| `firm` | One credible source or partially independent signals without full corroboration: single recent observation tied by favicon/body string/reverse DNS, or cross-platform match on unverified ownership. |
| `tentative` | Weak/indirect lead or relevant alternative hypothesis: only `org:`/`isp:`, shared hosting, stale record, CVE tag, or honeypot indicators. |
| `unresolved` | Evidence insufficient or conflicting; declare gap and what evidence would resolve it. |
| Domain belongs to target | Ownership score ≥70 (`strong`) from ≥2 independent signal classes. |
| Subsidiary of target | Filed GLEIF direct-child (exact LEI), EDGAR Exhibit 21, or two independent corroborating signals. |
| Netblock belongs to target | Exact-slug RIR match and/or seed IP inside; shared cloud/CDN only seed-containing block. |
| Promote discover-only lead | Explicit out-of-band human ownership confirmation; score alone never promotes. |
| `confirmed` spoofability | Send-and-verify test; passive DNS caps at `firm`. |

Optional Admiralty scale: source reliability A–F (A reliable/no doubt … F cannot be judged); information credibility 1–6 (1 confirmed … 6 cannot be judged). Confidence is separate from risk severity (`critical|high|medium|low`) and ownership/attribution.

Ownership signal weights (combine `1-Π(1-w)`): registry-listed domain 0.95 (confirming), reverse-WHOIS email 0.88, cert O= match 0.85, reverse-WHOIS org 0.80, shared cert SAN cross-root 0.80, ASN holder match 0.75, security-trail association 0.70, netblock reverse-DNS root 0.70, entity-pivoted cert match 0.68, Wikidata 0.60, shared SaaS TXT 0.55, shared custom MX 0.50, shared specific NS 0.35; seed domain itself 1.0 confirming. `NOT_OWNED` caps score at 20/100. Reject masked-WHOIS/registrar/generic strings before pivoting. GLEIF expansion caps (suggested): depth 1–2, ~200 total nodes, ≤50 children/parent, flag truncation; register cycle safety.
