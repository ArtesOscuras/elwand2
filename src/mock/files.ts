import type { FileKind, WorkspaceFile } from '../types';

export type { FileKind, WorkspaceFile } from '../types';

export const workspaceFiles: WorkspaceFile[] = [
  {
    path: 'reports/technologies.md',
    name: 'technologies.md',
    kind: 'markdown',
    size: '64.2 KB',
    bytes: 65740,
    lines: 1204,
    updated: '15:12',
    generatedBy: 'agent · 35 edits',
    tags: ['recon', 'stack', 'endpoints'],
    content: `# Technologies & internal network map — Louis Vuitton (YWH PBB)

Last updated: 2026-12-02
Scope note: country locals under \`*.louisvuitton.com\` and \`*.api.louisvuitton.com\`.

## 1. Stack summary

| Layer | Component | Evidence |
|---|---|---|
| Edge | Akamai / AkamaiGHost | \`server: AkamaiGHost\`, CNAME \`*.edgekey.net\` |
| Front | Nuxt 3 SSR | \`/_nuxt/*\`, \`x-powered-by: Express\` |
| CMS | Adobe Experience Manager | \`/content/louisvuitton/...\` |
| API gateway | MuleSoft-style EAPI | \`EAPI-C002\`, \`EAPI-C003\` |
| Telemetry | Dynatrace | \`/ruxitagentjs_*\` |

## 2. Country locals

The front is cloned per locale. All country locals resolved to the same Akamai edge from Spain, which is expected for a distributed property.

| Host | Edge IP | Backend | In scope |
|---|---|---|---|
| \`es.louisvuitton.com\` | 23.40.113.82 | Nuxt + AEM | Yes |
| \`fr.louisvuitton.com\` | 23.40.113.82 | Nuxt + AEM | Yes |
| \`us.louisvuitton.com\` | 23.40.113.82 | Nuxt + AEM | Yes |
| \`jp.louisvuitton.com\` | 23.40.113.82 | Nuxt + AEM | Yes |
| \`api.louisvuitton.com\` | 23.40.113.82 | Mule EAPI | Yes (wildcard) |
| \`pass-api.louisvuitton.com\` | 184.24.3.165 | Akamai | No |

> The edge IP is shared by every local. Do not treat it as the origin.

## 3. API clusters

The gateway exposes the same service catalogue under \`eco-eu\` and \`eco-us\`:

\`\`\`
/eco-eu/lvcom-tkn-handlr-eapi/v1/{locale}/guest
/eco-eu/lvcom-core-conf-eapi/v1/configuration/{locale}
/eco-eu/lvcom-clt-acount-eapi/v1/accounts/{id}/accountType
/eco-eu/search-merch-eapi/v1/{locale}/plp
/eco-eu/lvcom-wishlist-eapi/v1/{locale}/wishlists
\`\`\`

## 4. Internal routing convention

Observed in client configuration and error templates:

\`\`\`
https://{eu|us}-api-prd-internal.example.internal:443/prd/{eco-eu|eco-us}/{service}-eapi/v{N}/{locale}/…
\`\`\`

This is an internal zone and stays out of scope. Kept here only as network intelligence.

## 5. Open questions

- Is \`accountId\` stable across sessions? (No, it changes per request.)
- Does the gateway normalize \`X-Forwarded-Host\` before routing?
- Which services accept an unauthenticated \`OPTIONS\` request?
- Can a leaked origin bypass the Akamai WAF?

## 6. Surfaces worth reaching through a relay

Goal: find any parameter that controls a URL, host or path fetched by the backend.

| Surface | Parameter | Observed behaviour | Interest |
|---|---|---|---|
| \`/eco-eu/search-merch-eapi/v1/{locale}/plp\` | \`sort\` | Echoed in the response | Reflection |
| \`/eco-eu/lvcom-core-conf-eapi\` | \`locale\` | 400 with template on unknown | Path oracle |
| \`/api/{locale}/account/check\` | \`redirect\` | 302 to the supplied URL | Open redirect candidate |

## 7. Notes

This report is intentionally long in a real session. The viewer shows an excerpt, but the file tree and metadata reflect the real size (1,204 lines).`,
  },
  {
    path: 'reports/findings.md',
    name: 'findings.md',
    kind: 'markdown',
    size: '12.8 KB',
    bytes: 13107,
    lines: 240,
    updated: '15:18',
    generatedBy: 'agent · 13 edits',
    tags: ['findings', 'api', 'enumeration'],
    content: `# Findings

## F1 — Account enumeration (email / phone) without authentication

- Status: Confirmed (not reportable alone; user enumeration is excluded)
- Severity: Info
- Target: \`https://api.louisvuitton.com/eco-eu/lvcom-clt-acount-eapi/v1/accounts/{Email_or_Phone}/accountType\`

### Impact
Existence and state (\`activated\`, \`unactivated\`, \`unknown\`) can be derived without authentication. The response also returns an opaque \`accountId\`, but it is ephemeral and changes on every request.

### Retest / notes
- \`OPTIONS\` acts as a route oracle: 404 \`EAPI-C002\` if the route does not exist; 405 \`EAPI-C003\` with the real template if it does.
- Used as a primitive to chain into the token flow, not reported on its own.

## F2 — Route oracle through OPTIONS

- Status: Confirmed
- Severity: Info / Low
- Target: \`https://api.louisvuitton.com/eco-eu/*\`

### Impact
The gateway returns a different error family depending on whether the route exists. This makes service and path enumeration reliable without touching business logic.

\`\`\`
OPTIONS /eco-eu/lvcom-tkn-handlr-eapi/v1/context
→ 405 Not Allowed
→ EAPI-C003 (route exists)

OPTIONS /eco-eu/does-not-exist
→ 404 Not Found
→ EAPI-C002 (route missing)
\`\`\`

## F3 — Guest token accepted across locales

- Status: Confirmed
- Severity: Low
- Target: \`/eco-eu/lvcom-tkn-handlr-eapi/v1/{locale}/guest\`

### Impact
A guest token minted for \`esp-es\` is accepted for other locales in the same cluster. This weakens the tenant boundary and simplifies automation.

## F4 — Internal hostnames leaked in configuration

- Status: Confirmed (informational)
- Severity: Info
- Target: \`/eco-eu/lvcom-core-conf-eapi/v1/configuration/esp-es\`

### Impact
The configuration exposes internal routing conventions on \`example.internal\`. No direct access was obtained.

## Open threads

- SSRF through \`redirect\` / \`returnUrl\` parameters.
- Cache poisoning on locale-prefixed routes.
- APK-only endpoints missing from the web surface.
- Rate-limit behaviour under Safari impersonation.

> This is an excerpt. The real file keeps 240 lines of notes, payloads and retest timestamps.`,
  },
  {
    path: 'reports/scope.md',
    name: 'scope.md',
    kind: 'markdown',
    size: '18.4 KB',
    bytes: 18841,
    lines: 312,
    updated: '10:36',
    generatedBy: 'agent · 1 write',
    tags: ['scope', 'yeswehack'],
    content: `# Louis Vuitton Malletier — Public Bug Bounty Program (YesWeHack)

Source: yeswehack.com/programs/louis-vuitton-malletier-public-bug-bounty-program
Type: Bug bounty / Public
Last update: 2026-11-30

## Summary

Louis Vuitton Malletier is a French fashion house. The program covers the e-commerce
country locals and the API wildcard. Everything else is out of scope.

## In scope

| Asset | Notes |
|---|---|
| \`https://[country].louisvuitton.com\` | Country locals e-commerce |
| \`https://*.api.louisvuitton.com\` | API wildcard; only \`api\` resolves |
| \`com.vuitton.android\` | Android package |

## Out of scope

- Any environment not listed above.
- Third-party services and CDNs.
- Social engineering, physical access and DoS.
- User enumeration as a standalone finding.
- Automated scanning that exceeds the rate limit.

## Rules

- One request per second during enumeration.
- Do not access, modify or exfiltrate customer data.
- Report only reproducible, security-relevant behaviour.
- Use the program's report template and include evidence.

## Notes

The scope text is stored verbatim here for reference. The original page also lists
bounty ranges, disclosure policy and safe-harbour terms.`,
  },
  {
    path: 'reports/progress.md',
    name: 'progress.md',
    kind: 'markdown',
    size: '4.1 KB',
    bytes: 4198,
    lines: 61,
    updated: '15:18',
    generatedBy: 'agent · progress_append',
    tags: ['progress', 'log'],
    content: `# Progress

- Read the public Louis Vuitton program on YesWeHack.
- Saved the literal scope, rules and exclusions to \`reports/scope.md\`.
- Added the 27 country locals from \`/dispatch\`, plus \`www\` and the parent domain.
- Confirmed 23.40.113.82 is an Akamai edge, not the origin.
- Registered \`api.louisvuitton.com\` and discarded \`pass-api\` as out of scope.
- Added the 18 certificate SAN subdomains that were missing.
- Created \`reports/technologies.md\` with stack, internal routing and endpoints.
- Mapped 126 unauthenticated endpoints through \`OPTIONS\` and browser fetches.
- Confirmed guest tokens are accepted across locales.
- Tested SSRF / redirect candidates at 1 req/s; WAF filters most payloads.
- APK downloaded and \`classes3.dex\` extracted for endpoint mining.

## Next

- Finish the APK endpoint extraction.
- Retest rate limit under Safari impersonation.
- Try cache poisoning on locale-prefixed routes.`,
  },
  {
    path: 'pocs/lvclient.py',
    name: 'lvclient.py',
    kind: 'python',
    size: '8.7 KB',
    bytes: 8909,
    lines: 214,
    updated: '14:52',
    generatedBy: 'agent · write',
    tags: ['python', 'client'],
    content: `#!/usr/bin/env python3
"""Louis Vuitton (YWH PBB) client with Safari impersonation.

Why: Akamai Bot Manager blocks curl and curl_cffi with a Chrome fingerprint
(403 Access Denied). The safari17_0 profile passes without cookies or JS.
"""

from __future__ import annotations

import json
import time
import urllib.parse

from curl_cffi import requests

BASE = "https://api.louisvuitton.com"
LOCALE = "esp-es"
CLUSTER = "eco-eu"
CLIENT_ID = "<CLIENT_ID>"
CLIENT_SECRET = "<CLIENT_SECRET>"

session = requests.Session(impersonate="safari17_0")
session.headers.update(
    {
        "Accept": "application/json",
        "Origin": "https://es.louisvuitton.com",
        "Referer": "https://es.louisvuitton.com/esp-es/homepage",
    }
)


def guest_token(locale: str = LOCALE) -> str:
    url = f"{BASE}/{CLUSTER}/lvcom-tkn-handlr-eapi/v1/{locale}/guest"
    response = session.get(url, timeout=20)
    response.raise_for_status()
    return response.json()["access_token"]


def get(path: str, **params):
    url = f"{BASE}{path}"
    response = session.get(url, params=params, timeout=20)
    return response.status_code, response.text


def account_type(value: str):
    path = f"/{CLUSTER}/lvcom-clt-acount-eapi/v1/accounts/{value}/accountType"
    return get(path)


def main():
    token = guest_token()
    print("token:", token[:24] + "…")
    for value in ("user@example.com", "+34600000000"):
        status, body = account_type(urllib.parse.quote(value))
        print(status, body[:160])
        time.sleep(1)


if __name__ == "__main__":
    main()
`,
  },
  {
    path: 'pocs/lv_param_fuzz.py',
    name: 'lv_param_fuzz.py',
    kind: 'python',
    size: '6.2 KB',
    bytes: 6348,
    lines: 168,
    updated: '14:58',
    generatedBy: 'agent · write',
    tags: ['python', 'fuzzing'],
    content: `#!/usr/bin/env python3
"""Parameter fuzzing against Louis Vuitton EAPI endpoints.

Strategy per endpoint type:
  * eco-*  (Mule): the validator returns every unknown parameter in one 400,
    so the dictionary is sent in batches and anything missing is accepted.
  * front  (Nuxt): compare 200/400/500 and response length.
"""

from __future__ import annotations

import json
import sys
import time

from lvclient import get

BATCH = 40


def load_words(path: str) -> list[str]:
    with open(path, encoding="utf-8", errors="ignore") as handle:
        return [line.strip() for line in handle if line.strip()]


def batches(words: list[str], size: int = BATCH):
    for index in range(0, len(words), size):
        yield words[index : index + size]


def probe(path: str, words: list[str]):
    accepted: list[str] = []
    for batch in batches(words):
        params = {word: "1" for word in batch}
        status, body = get(path, **params)
        if status == 400 and "EAPI-C" in body:
            rejected = set()
            for word in batch:
                if word in body:
                    rejected.add(word)
            accepted.extend(word for word in batch if word not in rejected)
        time.sleep(1)
    return accepted


def main():
    target = sys.argv[1]
    wordlist = sys.argv[2]
    words = load_words(wordlist)
    accepted = probe(target, words)
    print(json.dumps({"target": target, "accepted": accepted}, indent=2))


if __name__ == "__main__":
    main()
`,
  },
  {
    path: 'pocs/lv_route_map.py',
    name: 'lv_route_map.py',
    kind: 'python',
    size: '9.1 KB',
    bytes: 9318,
    lines: 231,
    updated: '15:04',
    generatedBy: 'agent · 6 edits',
    tags: ['python', 'enumeration'],
    content: `#!/usr/bin/env python3
"""Map the Mule gateway using OPTIONS as a route oracle.

For each eco-* service and candidate path:
  405 + EAPI-C003 -> the route EXISTS and the body reveals the template
  404 + EAPI-C002 -> the route does not exist
  401             -> route exists behind auth
"""

from __future__ import annotations

import json
import time

from lvclient import BASE, CLUSTER, session

SERVICES = [
    "lvcom-tkn-handlr-eapi",
    "lvcom-core-conf-eapi",
    "lvcom-clt-acount-eapi",
    "lvcom-prodct-dtl-eapi",
    "lvcom-wishlist-eapi",
    "search-merch-eapi",
    "seo-eapi",
    "shopping-cart-eapi",
]

PATHS = ["", "/v1", "/v1/context", "/v1/{locale}", "/v1/{locale}/guest"]


def probe(service: str, path: str):
    url = f"{BASE}/{CLUSTER}/{service}{path}"
    response = session.options(url, timeout=20)
    return {
        "service": service,
        "path": path,
        "status": response.status_code,
        "len": len(response.text),
        "oracle": "exists" if "EAPI-C003" in response.text else "missing",
    }


def main():
    results = []
    for service in SERVICES:
        for path in PATHS:
            results.append(probe(service, path))
            time.sleep(1)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
`,
  },
  {
    path: 'apk/audit/NOTES.md',
    name: 'NOTES.md',
    kind: 'markdown',
    size: '8.4 KB',
    bytes: 8602,
    lines: 156,
    updated: '15:06',
    generatedBy: 'agent · write',
    tags: ['apk', 'android', 'notes'],
    content: `# APK audit — com.vuitton.android

## Source

- Downloaded from APKPure (no Play account required).
- Package: \`com.vuitton.android\`.
- Decompiled with \`jadx\` into \`apk/audit/jadx_try/sources\`.

## Interesting strings

\`\`\`
lvAppDeeplinkBasePath
/mylv/wishlist
/account/login
/token/refresh
X-LV-Device-Id
\`\`\`

## Endpoint inventory

| Path | Method | Auth | Notes |
|---|---|---|---|
| \`/api/{locale}/account/login\` | POST | No | Login |
| \`/api/{locale}/account/check\` | POST | No | Enumeration primitive |
| \`/api/{locale}/cart\` | GET | Guest | Cart |
| \`/api/{locale}/wishlists\` | GET | Guest | Wishlist |

## Next

- Diff the APK endpoint list against the web surface.
- Look for debug-only hosts and feature flags.
- Check certificate pinning and root detection.
`,
  },
  {
    path: 'apk/audit/base/classes3.dex',
    name: 'classes3.dex',
    kind: 'binary',
    size: '12.4 MB',
    bytes: 13002342,
    lines: 0,
    updated: '15:05',
    generatedBy: 'apktool / unzip',
    tags: ['apk', 'dex', 'binary'],
    content: `dex\\n035\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00
\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00
com/vuitton/android/data/net/ApiClient
com/vuitton/android/data/net/AuthInterceptor
com/vuitton/android/feature/account/AccountRepository
com/vuitton/android/feature/cart/CartRepository`,
  },
  {
    path: 'cache/tool_1796207769_webfetch_raw.raw',
    name: 'tool_1796207769_webfetch_raw.raw',
    kind: 'raw',
    size: '2.4 MB',
    bytes: 2516582,
    lines: 18422,
    updated: '10:36',
    generatedBy: 'webfetch',
    tags: ['cache', 'http', 'raw'],
    content: `HTTP/2 200
server: nginx
date: Wed, 02 Dec 2026 10:36:09 GMT
content-type: text/html;charset=UTF-8
x-powered-by: Express
content-security-policy: default-src 'self'; frame-ancestors 'none'
vary: Accept-Encoding
x-cache: Hit from cloudfront

<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Louis Vuitton Malletier - Public Bug Bounty Program</title>
  <script>window.__NUXT__={...}</script>
</head>
<body>
  <nav>Public programs · Ranking · Hacktivity · Help center</nav>
  <main>
    <h1>Louis Vuitton Malletier - Public Bug Bounty Program</h1>
    <p>Louis Vuitton Malletier, commonly known as Louis Vuitton...</p>
  </main>
</body>
</html>

<!-- preview truncated: 2.4 MB / 18,422 lines -->`,
  },
  {
    path: 'cache/tool_1796208106_webfetch_raw.raw',
    name: 'tool_1796208106_webfetch_raw.raw',
    kind: 'raw',
    size: '1.8 MB',
    bytes: 1887436,
    lines: 13110,
    updated: '10:41',
    generatedBy: 'webfetch',
    tags: ['cache', 'dispatch', 'raw'],
    content: `HTTP/2 200
content-type: application/json
cache-control: public, max-age=300
x-lv-locale: esp-es

{
  "domainName": "louisvuitton.com",
  "locales": [
    { "name": "es", "locale": "esp-es", "url": "https://es.louisvuitton.com" },
    { "name": "fr", "locale": "fra-fr", "url": "https://fr.louisvuitton.com" },
    { "name": "us", "locale": "eng-us", "url": "https://us.louisvuitton.com" },
    { "name": "jp", "locale": "jpn-jp", "url": "https://jp.louisvuitton.com" }
  ]
}

<!-- preview truncated: 1.8 MB / 13,110 lines -->`,
  },
  {
    path: 'cache/fuzz/api_louisvuitton_20261202.txt',
    name: 'api_louisvuitton_20261202.txt',
    kind: 'text',
    size: '82 KB',
    bytes: 83968,
    lines: 2140,
    updated: '15:08',
    generatedBy: 'fuzz_start · dns',
    tags: ['cache', 'fuzz', 'dns'],
    content: `# fuzz result · dns · api.louisvuitton.com
# wordlist: subdomains.txt · workers: 30 · requests: 1/s
FOUND  api.louisvuitton.com           23.40.113.82
FOUND  pass-api.louisvuitton.com      184.24.3.165
FOUND  secure.louisvuitton.com        23.40.113.82
MISS   dev-api.louisvuitton.com
MISS   staging-api.louisvuitton.com
MISS   internal.louisvuitton.com
MISS   sandbox.louisvuitton.com
... 2,132 more lines`,
  },
  {
    path: 'dictionaries/subdomains.txt',
    name: 'subdomains.txt',
    kind: 'text',
    size: '54 KB',
    bytes: 55296,
    lines: 10000,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'dns'],
    content: `www
api
dev
staging
test
account
login
admin
portal
internal
vpn
mail
... 9,989 more lines`,
  },
  {
    path: 'dictionaries/common.txt',
    name: 'common.txt',
    kind: 'text',
    size: '36 KB',
    bytes: 36864,
    lines: 4600,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'dirs'],
    content: `admin
api
assets
backup
config
css
dashboard
debug
dev
docs
login
uploads
... 4,588 more lines`,
  },
  {
    path: 'dictionaries/cupones_por_probar.txt',
    name: 'cupones_por_probar.txt',
    kind: 'text',
    size: '12 KB',
    bytes: 12288,
    lines: 480,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'coupons'],
    content: `WELCOME10
SAVE20
FREESHIP
VIP2026
... 476 more lines`,
  },
  {
    path: 'dictionaries/parameters_watsons.txt',
    name: 'parameters_watsons.txt',
    kind: 'text',
    size: '64 KB',
    bytes: 65536,
    lines: 12000,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'params'],
    content: `client_id
client_secret
redirect_uri
scope
grant_type
locale
... 11,994 more lines`,
  },
  {
    path: 'dictionaries/tomcat.txt',
    name: 'tomcat.txt',
    kind: 'text',
    size: '8 KB',
    bytes: 8192,
    lines: 1200,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'tomcat'],
    content: `manager
manager/html
host-manager
examples
docs
WEB-INF
... 1,194 more lines`,
  },
  {
    path: 'dictionaries/parameters.txt',
    name: 'parameters.txt',
    kind: 'text',
    size: '38 KB',
    bytes: 38912,
    lines: 7200,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'params'],
    content: `id
uid
user
username
account
accountId
email
phone
token
redirect
redirect_uri
returnUrl
next
url
path
... 7,187 more lines`,
  },
  {
    path: 'dictionaries/directory-2-3-medium.txt',
    name: 'directory-2-3-medium.txt',
    kind: 'text',
    size: '1.1 MB',
    bytes: 1153434,
    lines: 220000,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'dirs'],
    content: `admin
api
assets
backup
config
css
dashboard
debug
dev
docs
fonts
health
images
includes
js
login
logs
metrics
old
... 219,981 more lines`,
  },
  {
    path: 'dictionaries/passwords.txt',
    name: 'passwords.txt',
    kind: 'text',
    size: '133 MB',
    bytes: 139460608,
    lines: 14344391,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['dictionary', 'passwords'],
    content: `123456
password
12345678
qwerty
123456789
... 14,344,386 more lines`,
  },
  {
    path: 'rules/OneRuleToRuleThemAll.rule',
    name: 'OneRuleToRuleThemAll.rule',
    kind: 'rule',
    size: '1.2 MB',
    bytes: 1258291,
    lines: 50357,
    updated: 'stock',
    generatedBy: 'stock',
    tags: ['hashcat', 'rule'],
    content: `# OneRuleToRuleThemAll
:
c
u
l
sa
se
so
s0
s1
$1
$2
$!
$@
... 50,343 more rules`,
  },
  {
    path: 'navigations/lv-checkout.json',
    name: 'lv-checkout.json',
    kind: 'json',
    size: '42 KB',
    bytes: 43008,
    lines: 884,
    updated: '12:18',
    generatedBy: 'browser recorder',
    tags: ['navigation', 'browser'],
    content: `{
  "name": "lv-checkout",
  "startUrl": "https://es.louisvuitton.com/esp-es/homepage",
  "created": "2026-12-02T12:18:00",
  "steps": [
    { "action": "goto", "url": "https://es.louisvuitton.com/esp-es/homepage" },
    { "action": "click", "selector": "[data-testid=search]" },
    { "action": "type", "selector": "input[name=q]", "text": "neverfull" },
    { "action": "capture", "name": "search-results" },
    { "action": "fetch", "url": "/eco-eu/search-merch-eapi/v1/esp-es/plp" }
  ]
}`,
  },
  {
    path: 'navigations/lv-login.json',
    name: 'lv-login.json',
    kind: 'json',
    size: '28 KB',
    bytes: 28672,
    lines: 512,
    updated: '12:24',
    generatedBy: 'browser recorder',
    tags: ['navigation', 'auth'],
    content: `{
  "name": "lv-login",
  "startUrl": "https://es.louisvuitton.com/esp-es/mi-cuenta",
  "steps": [
    { "action": "goto", "url": "https://es.louisvuitton.com/esp-es/mi-cuenta" },
    { "action": "capture", "name": "login-form" },
    { "action": "api_log", "filter": "account" },
    { "action": "note", "text": "No credentials submitted; UI flow only." }
  ]
}`,
  },
  {
    path: 'session.json',
    name: 'session.json',
    kind: 'json',
    size: '3.9 MB',
    bytes: 3945442,
    lines: 1970,
    updated: '14:19',
    generatedBy: 'Elwand session store',
    tags: ['session', 'messages', 'tools'],
    content: `{
  "mode": "agent",
  "updated": "2026-12-03T14:19:39",
  "messages": 1970,
  "assistant": 889,
  "tool": 1044,
  "user": 36,
  "tool_calls": 1045,
  "console_segments": 5368,
  "total_api_tokens": 595885,
  "note": "The real session.json is 3.9 MB. This is a summary preview."
}`,
  },
  {
    path: 'meta.json',
    name: 'meta.json',
    kind: 'json',
    size: '178 B',
    bytes: 178,
    lines: 9,
    updated: '11:35',
    generatedBy: 'Elwand session store',
    tags: ['session', 'meta'],
    content: `{
  "name": "louis-vuitton",
  "created": "2026-12-02T11:35:05",
  "target": "",
  "notes": "",
  "id": "20261202-113505-louis-vuitton-f410",
  "updated": "2026-12-02T11:35:05"
}`,
  },
];

export const SESSION_STATS = {
  messages: 1970,
  assistant: 889,
  toolMessages: 1044,
  userPrompts: 36,
  toolCalls: 1045,
  consoleSegments: 5368,
  apiTokens: 595885,
  sessionBytes: 3945442,
  files: workspaceFiles.length,
};

export function fileByPath(path: string | null | undefined): WorkspaceFile | undefined {
  if (!path) return undefined;
  return workspaceFiles.find((file) => file.path === path);
}

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  markdown: 'Markdown',
  python: 'Python',
  json: 'JSON',
  raw: 'Raw',
  rule: 'Rule',
  text: 'Text',
  binary: 'Binary',
};
