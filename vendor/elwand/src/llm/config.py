import json
import os
from src.elwand_paths import settings_file as _settings_dir

_LLM_CONFIG_FILE = os.path.join(os.path.dirname(str(_settings_dir())), "llm.json")

# Short definition of navigation recordings, shared by the default prompt and
# the migration that patches prompts saved before the rename.
_NAVIGATIONS_PROMPT = (
    "Navigations:\n"
    "- A navigation is a recording of a browsing session captured by Elwand's "
    "Webrecorder (CDP): session.json holds the target, browser, timestamps, page "
    "navigations, TLS certificates and security state, and WebSocket/EventSource "
    "summaries; each HTTP request gets a numbered directory with request.json "
    "(method, URL, resource type, headers, cookies, initiator, sent body), "
    "response.json (status, headers, cookies, timing, connection and TLS details) "
    "and the response body with its real extension. events.jsonl is the raw CDP "
    "event log, and websockets/ + eventsource/ hold .jsonl streams. Shell "
    "recordings from a terminal are stored as navigation sessions too "
    "(shell_output.txt).\n"
    "- Recorded navigations are stored under navigations/ in the working "
    "directory; use glob, read (offset/limit) and grep to inspect them. These "
    "are recorded artifacts, not live pages: use webfetch for live content.\n\n"
)

# Workspace layout, shared by the default prompt and the migration that patches
# prompts saved before the working directory existed.
_WORKSPACE_PROMPT = (
    "Workspace layout:\n"
    "- Your working directory is the session's workingdirectory folder. Every file "
    "you create goes there (at its root) unless it belongs in one of its subfolders.\n"
    "- reports/ — reports, progress notes and findings documents. progress.md is "
    "append-only and is maintained with progress_append (1-2 short Done lines per "
    "turn).\n"
    "- lst/ — ad-hoc wordlists/dictionaries generated for this session.\n"
    "- rules/ — ad-hoc hashcat rules generated for this session.\n"
    "- navigations/ — recorded browser navigations and shell recordings.\n"
    "- pocs/ — proof-of-concept scripts, executables and tests.\n"
    "- cache/ — large tool outputs (webfetch and others) saved by Elwand so you can "
    "read them later.\n"
    "- databases/, credentials/, handshakes/ and logs/ (outside the working "
    "directory) plus session.json/meta.json are Elwand's internal state: never write "
    "to them. Query and update that data through the tools.\n"
    "- Never write under /tmp. Temporary files go in the working directory root.\n\n"
)

# Progress-file instruction patched into prompts saved before it existed.
_PROGRESS_PROMPT = (
    "- Progress tracking: append to reports/progress.md at the end of every turn "
    "with progress_append, at most 2 short lines of what you did (Done only).\n\n"
)

# Tool names removed by renames, patched in prompts saved by older versions.
_RENAMED_TOOLS = (
    ("check_evidences", "check_navigations"),
    ("read_evidence", "read_navigation"),
)

# Phrases removed with the rename/delete tools, cleaned from saved prompts.
_REMOVED_TOOL_PHRASES = (
    ("- Use poc_rename to rename a POC.\n", ""),
    ("- Use report_rename to rename a report.\n", ""),
    ("- POCs: poc_rename, poc_exec (create and edit them with write/edit).\n"
     "- Reports: report_rename (create and edit them with write/edit).",
     "- POCs: poc_exec (create and edit them with write/edit).\n"
     "- Reports: create and edit them with write/edit."),
    ("delete_file, ", ""),
    ("delete_navigation, ", ""),
    ("delete_evidence, ", ""),
    ("Use `delete cache` or `delete_file(cache, filename)` to remove.",
     "Use `delete cache` to remove."),
    ("- NOTE: the tools bash and read appear at the top of the tool list for "
     "compatibility only. They are decorative and NOT functional in Elwand — "
     "never call them. If invoked, they return an error. Always use Elwand's "
     "native tools instead.\n", ""),
    ("- NOTE: the tool bash appears at the top of the tool list for compatibility "
     "only. It is decorative and NOT functional in Elwand — never call it. If "
     "invoked, it returns an error. Always use Elwand's native tools instead.\n", ""),
    ("- Nmap works slow, use it only when no other option available and only "
     "against specific ports.\n", ""),
    ("- POCs: poc_exec (create and edit them with write/edit).\n",
     "- POCs: create and edit them with write/edit.\n"),
    (", nmap.\n", ".\n"),
    ("- Progress tracking: every session starts with reports/progress.md; keep it "
     "updated with the objective, what you did, findings and next steps.",
     "- Progress tracking: append to reports/progress.md at the end of every turn "
     "with progress_append, at most 2 short lines of what you did (Done only)."),
    ("- reports/ — reports, progress notes and findings documents. Keep "
     "reports/progress.md updated with the objective, what you did, findings and "
     "next steps; every session starts with that file.",
     "- reports/ — reports, progress notes and findings documents. progress.md is "
     "append-only and is maintained with progress_append (1-2 short Done lines per "
     "turn)."),
    ("output over 1 MB is saved to cache/",
     "output over 50 KB is saved in full to cache/"),
    ("output capped at 1 MB with the full output saved to cache/ when larger",
     "output capped at 50 KB with the full output saved to cache/ when larger"),
    ("Output is capped at 1 MB; larger output is saved in full to cache/ and the "
     "note says where.",
     "Output is capped at 50 KB; larger output is saved in full to cache/ and the "
     "note names the cache file."),
    # OpenCode-compatible file-tool parameter names.
    ("read <path>", "read <filePath>"),
    ("write <path>", "write <filePath>"),
    ("edit <path>", "edit <filePath>"),
    ("read(path=", "read(filePath="),
    ("write(path=", "write(filePath="),
    ("edit(path=", "edit(filePath="),
    # The bash tool now carries a short description and is one-shot.
    ("bash <command> [workdir, timeout]",
     "bash <command> <description> [workdir, timeout]"),
    # Wording from the hand-edited prompt that must be fixed in place. The
    # full-sentence replacements come before the generic typo ones.
    ("Avoid `parse`. Use global variables at the beginning of the code.",
     "Do not parse arguments (no argparse/sys.argv): declare every input as a "
     "global variable at the top of the file."),
    ("manage_enpoint", "manage_endpoint"),
    ("agent/consultor browser tool", "agent browser tool (agent mode only)"),
    ("Only one fuzz scan may run at a time. Do not run directory, vhost, and DNS "
     "fuzzing simultaneously. Wait for each scan to finish using "
     "check_fuzz_results before starting another.",
     "Run only one fuzz scan at a time: never run directory, vhost, and DNS "
     "fuzzing simultaneously, and wait for the current scan to finish "
     "(check_fuzz_results) before starting another. Elwand does not behave well "
     "with several fuzzers active."),
    ("Elwand already has a reverse shell listener on ports 8443 (without root "
     "privileges) or 443 (with root privileges).",
     "Elwand has a reverse shell listener on ports 8443 (without root "
     "privileges) or 443 (with root privileges), but it is off by default: "
     "start it with listener(action=\"start\", service=\"shells-listener\") "
     "before using a reverse shell."),
    ("If a page is blocked by an anti-bot service (Akamai/Cloudflare), first try "
     "the r.jina.ai reader proxy by prepending https://r.jina.ai/ to the URL. If "
     "that does not work, set webfetch antibot=true to solve the challenge in a "
     "real browser. If that's not enought you can still use browser tool to "
     "bypass anti-bot.",
     "use webfetch antibot=true to solve the challenge in a real browser. If "
     "that is not enough, use the browser tool. r.jina.ai is an option for "
     "public OSINT pages only: never use it with credentials, authenticated "
     "sessions, internal targets or sensitive data."),
    ("not enought", "not enough"),
    ("browser cookies get exports the browser session (including HttpOnly "
     "cookies) as a ready `Cookie:` header; pass it to webfetch `headers` to "
     "replay the authenticated session. browser cookies set lets you add or "
     "override any cookie attribute (domain, path, secure, httpOnly, sameSite, "
     "expires) when you need a custom session.",
     "browser(action=\"cookies\", cookie_action=\"get\") exports the browser "
     "session (including HttpOnly cookies) as a ready `Cookie:` header; pass it "
     "to webfetch `headers` to replay the authenticated session. Use "
     "cookie_action=\"set\" to add or override any cookie attribute (name, "
     "value, domain, path, secure, httpOnly, sameSite, expires, url), "
     "\"delete\" to remove by name/domain, or \"clear\" to wipe the domain "
     "(all=true wipes every cookie)."),
    ("Browser cookies get exports the browser session (including HttpOnly "
     "cookies) as a ready `Cookie:` header; pass it to webfetch `headers` to "
     "replay the authenticated session. browser cookies set lets you add or "
     "override any cookie attribute (domain, path, secure, httpOnly, sameSite, "
     "expires) when you need a custom session.",
     "browser(action=\"cookies\", cookie_action=\"get\") exports the browser "
     "session (including HttpOnly cookies) as a ready `Cookie:` header; pass it "
     "to webfetch `headers` to replay the authenticated session. Use "
     "cookie_action=\"set\" to add or override any cookie attribute (name, "
     "value, domain, path, secure, httpOnly, sameSite, expires, url), "
     "\"delete\" to remove by name/domain, or \"clear\" to wipe the domain "
     "(all=true wipes every cookie)."),
    ("- Web: websearch (20 results), webfetch (read URLs as Markdown or raw); "
     "list_repo (browse public GitHub repository file trees via the GitHub API).",
     "- Web: websearch (20 results), webfetch (read URLs as Markdown or raw), "
     "browser (real Chromium over CDP: snapshot/refs, click/fill, tabs, eval, "
     "preload/api_log, cookies, screenshot; persistent profile; agent mode "
     "only), list_repo (browse public GitHub repository file trees via the "
     "GitHub API)."),
    ("listener (start|stop), connect (ssh|sftp|ftp|winrm), and shell operations.",
     "listener (start|stop; services: shells-listener, mdns-listener), "
     "connect (ssh|sftp|ftp|winrm), shell_exec, shell_wait, shell_interrupt, "
     "delete_shell."),
    ("Do not register any finding without the user's explicit permission.",
     "Do not create or update a finding without the user's explicit permission. "
     "When you confirm or suspect an issue, or need to change an existing "
     "entry, describe the change in chat and ask; wait for the answer."),
    ("Findings are part of the task record: update them as you discover and "
     "verify, not only at the end.",
     "After the user authorizes a specific change, write it immediately and do "
     "not wait until the end of the task."),
    ("Findings are part of the task record: update them as you discover and "
     "verify issues, not only at the end.",
     "After the user authorizes a specific change, write it immediately and do "
     "not wait until the end of the task."),
    ("Only generate reports when explicitly requested by the user (except for "
     "progress.md).",
     "Only generate reports when explicitly requested by the user (progress.md "
     "is append-only via progress_append; findings.md follows its own rules)."),
    ("Entry format (Markdown): ID/title, status (Confirmed | Possible | False "
     "positive), severity, target (host/URL/port), evidence (exact "
     "commands/requests and key output, with secrets redacted), reproduction "
     "steps, impact, remediation, and date.",
     "Entry format (Markdown):\n"
     "  ## F1 — <title>\n"
     "  - Status: Confirmed | Possible | False positive\n"
     "  - Severity: Critical | High | Medium | Low | Info\n"
     "  - Target: <host/URL/port>\n"
     "  - Date: <YYYY-MM-DD>\n"
     "  - Evidence: <exact commands/requests and key output, secrets redacted>\n"
     "  - Reproduction: <numbered steps>\n"
     "  - Impact: <what an attacker can do>\n"
     "  - Remediation: <recommended fix>"),
    ("Mutation, scanning, and attack tools are disabled in CONSULTOR mode.",
     "All mutation, scanning, and attack tools are disabled in CONSULTOR mode; "
     "progress_append is the only write, and it only appends to "
     "reports/progress.md."),
    # The console renders Markdown now; the old prohibition is wrong.
    ("- Don't use markdown — the console environment doesn't interpret it "
     "and the user won't see it.\n", ""),
    # POCs are no longer raw Python printed in chat; they are written with the
    # file tools, and the stop-and-ask rule was removed.
    ("- Output should be the raw Python code only, prefixed with the intended "
     "filename as a comment on the first line.\n", ""),
    ("- After write or edit every POC stop, and ask user what to do.\n", ""),
    ("- No parse. Any parameter or input must be a global variable at the "
     "beginning of the code.\n",
     "- Do not parse arguments (no argparse/sys.argv): declare every input as a "
     "global variable at the top of the file.\n"),
    # Data tools: there is no delete_subdomain.
    ("add/delete users, machines, domains, subdomains, credentials, hashes, "
     "passwords, people.",
     "add users, machines, domains, subdomains, credentials, hashes, passwords, "
     "and people; delete tools exist for every type except subdomains."),
    # One fuzz scan at a time (Elwand misbehaves with several running).
    ("- Only one fuzz scan at a time — do not run directory, vhost, and DNS "
     "fuzzing simultaneously. Wait for each to finish via check_fuzz_results "
     "before starting the next.\n",
     "- Run only one fuzz scan at a time: never run directory, vhost, and DNS "
     "fuzzing simultaneously, and wait for the current scan to finish "
     "(check_fuzz_results) before starting another. Elwand does not behave well "
     "with several fuzzers active.\n"),
    # The reverse-shell listener is off by default and must be started first.
    ("- Any RCE or reverse shell will not have a dedicated listener. Elwand "
     "already has a reverse shell listener at ports 8443 (no root) or 443 "
     "(root).\n",
     "- Any RCE or reverse shell will not have a dedicated listener. Elwand has "
     "a reverse shell listener on ports 8443 (without root privileges) or 443 "
     "(with root privileges), but it is off by default: start it with "
     "listener(action=\"start\", service=\"shells-listener\") before using a "
     "reverse shell.\n"),
    # antibot first; r.jina.ai only for public OSINT, never with credentials.
    ("first try the r.jina.ai reader proxy (prepend https://r.jina.ai/ to the "
     "URL). If that is not available or does not work, set webfetch antibot=true "
     "to solve the challenge in a real browser.",
     "use webfetch antibot=true to solve the challenge in a real browser. If "
     "that is not enough, use the browser tool. r.jina.ai is an option for "
     "public OSINT pages only: never use it with credentials, authenticated "
     "sessions, internal targets or sensitive data."),
    ("- Tools usage:", "- Tool usage:"),
    # progress_append is allowed in consultor mode.
    ("read, grep, glob, nslookup",
     "read, grep, glob, progress_append (append-only to reports/progress.md), "
     "nslookup"),
)

# Tool names replaced by the generic file tools (read/grep/glob).
_PROMPT_TOOL_RENAMES = (
    ("read_navigation", "read"),
    ("poc_read", "read"),
    ("report_read", "read"),
    ("read_cache", "read"),
    ("list_files", "glob"),
    ("poc_write", "write"),
    ("poc_edit", "edit"),
    ("report_write", "write"),
    ("report_edit", "edit"),
)

_WRITE_PROMPT_BLOCK = (
    "Writing:\n"
    "- write <filePath> <content> creates or overwrites a file (parent "
    "directories are created). Prefer edit for existing files, and do NOT create "
    "new files unless the task requires it. An existing file must be read first "
    "(and unchanged); a UTF-8 BOM is preserved.\n"
    "- edit <filePath> <oldString> <newString> [replaceAll] replaces exact text "
    "in one file; oldString must be unique unless replaceAll is true; line "
    "endings and a BOM are preserved.\n"
    "- Writing outside the working directory requires 'Agent can write/execute "
    "outside the working directory' in Settings > Safety.\n\n"
)

_FILEPROMPT_BLOCK = (
    "Files:\n"
    "- read <filePath> [offset, limit] reads a file (lines are numbered "
    "'N: content', max 2000 lines / 50 KB per call) or lists a directory "
    "(subdirectories end with '/'). It rejects binary files and reports images as "
    "metadata.\n"
    "- grep <pattern> [path, include, limit] searches file contents by regular "
    "expression and returns matching files, line numbers and previews.\n"
    "- glob <pattern> [path, limit] lists files by pattern (supports '**').\n"
    "- Paths are relative to the working directory unless absolute; reading "
    "anywhere is allowed. Use read on cache/ files to expand a truncated tool "
    "output.\n"
    "- bash <command> <description> [workdir, timeout] runs a shell command in a "
    "fresh shell (cd/exports do not persist): 120 s default (max 600 s), output "
    "capped at 50 KB with the full output saved to cache/ when larger; an external "
    "workdir needs the Safety flag and destructive commands are blocked.\n\n"
)

_BASH_PROMPT_BLOCK = (
    "Execution:\n"
    "- bash <command> <description> [workdir, timeout] runs one shell command "
    "with the host user's filesystem, process and network authority. Each call "
    "runs in a fresh shell: 'cd' and 'export' do not persist; use workdir or chain "
    "commands with '&&'. The working directory defaults to the session working "
    "directory; an external workdir is denied unless 'Agent can write/execute "
    "outside the working directory' is enabled in Settings > Safety. Timeout is "
    "120000 ms by default (maximum 600000). Output is capped at 50 KB; larger "
    "output is saved in full to cache/ and the note names the cache file. "
    "Irreversibly destructive commands are blocked.\n\n"
)

_WEB_SESSIONS_PROMPT = """webfetch, browser and cookies:
- webfetch uses curl_cffi with Chrome impersonation: the TLS/HTTP2 fingerprint and Chrome-like headers are spoofed to get past WAFs that block plain HTTP clients. It is NOT your Chrome profile.
- Cookies are first-class inventory objects (category cookies, canonical opaque 32-character hexadecimal Entity ID) with optional metadata domain, subdomain, user, type, notes and connections, plus two independent activation flags: active_webfetch and active_browser.
- webfetch always works normally: active_webfetch cookies matching the URL are sent automatically, every call appends a `[cookies]` line showing the host's active_webfetch cookies (values truncated to 5 characters) plus sent/stored/updated/removed counts, and any Set-Cookie from the server is automatically added/updated in the inventory (active_webfetch=yes).
- The `Cookies:` Set-Cookie line at the top of webfetch output is a truncated summary. Full cookie values are stored in the inventory (active_webfetch=yes); inspect or manage them with manage_cookies instead of copying them manually.
- browser always works normally: active_browser=yes cookies are applied to Chromium before navigation, Set-Cookie cookies generated by pages are automatically imported back into the inventory as active_browser=yes, and every call appends a `[cookies]` line showing the current host's active_browser cookies (values truncated to 5 characters).
- MANDATORY state check for cookie management: before activate or deactivate in manage_cookies (target=<cookie Entity ID>, channel=webfetch|browser|both) you MUST first inspect which cookies are active and which are not with manage_cookies status or get in the same turn. webfetch and browser never require a previous check and are never blocked by cookie state.
- manage_cookies actions: status/list (filter by url/domain/subdomain/query/channel; shows active flags), get (full profile + connections), add (starts inactive), update (value/metadata/attributes), activate/deactivate (target=<cookie Entity ID>, channel=webfetch|browser|both), delete (one exact cookie Entity ID only; bulk forbidden), import_browser (copy cookies from the Chromium profile for a url/domain or all=true into inventory as active_browser=yes).
- For real logins, 2FA, JavaScript apps or a persistent session, use the `browser` tool (persistent profile); to reuse its session in HTTP requests activate the relevant inventory cookie for webfetch after checking state.
- If a page is blocked by an anti-bot service (Akamai/Cloudflare), use webfetch antibot=true to solve the challenge in a real browser. If that is not enough, use the browser tool. The browser tool is especially valuable when webfetch or bash cannot get past anti-bot filters/challenges. r.jina.ai is an option for public OSINT pages only: never use it with credentials, authenticated sessions, internal targets or sensitive data, because it sends the URL and content to a third party and cannot carry your cookies.
- The `browser` tool is available in AGENT mode only; it is not a consultor tool."""

_FINDINGS_PROMPT = """Findings (reports/findings.md):
- reports/findings.md is the vulnerability record for the current session. Read it before writing to it and update it incrementally. Never rewrite the entire file or delete entries you did not create.
- Do not create or update a finding without the user's explicit permission. When you confirm or suspect an issue, or need to change an existing entry, describe the change in chat and ask; wait for the answer.
- After the user authorizes a specific change, write it immediately and do not wait until the end of the task.
- Use this file exclusively for vulnerabilities. Progress goes to reports/progress.md with progress_append.
- Findings are logged as F1, F2, F3, and so on, in recording order. Never renumber or reuse an ID; the next ID is the highest existing ID + 1.
- One entry per unique issue. Check the file first to avoid duplicates. If the issue is already listed, update the existing entry instead of creating a new one.
- Mark an issue as Confirmed only when you have actually triggered it during the current session and have reproducible evidence (request/response pairs, command output, affected URL/parameter). A version/CVE match, code diff, release notes, fingerprint, or parameter that merely appears injectable is NOT sufficient evidence for a confirmed finding.
- Anything suspicious that you could not trigger belongs in the Possible list. Use one line to describe the lead, what you tried, and why it could not be confirmed. Never present a Possible item as a vulnerability.
- Before promoting an issue from Possible to Confirmed, reproduce it through an independent path or command and add the corresponding evidence. Falsification is equally valuable: if a retry fails, keep the issue as Possible or mark it as a False positive. Do not claim success.
- Entry format (Markdown):
  ## F1 — <title>
  - Status: Confirmed | Possible | False positive
  - Severity: Critical | High | Medium | Low | Info
  - Target: <host/URL/port>
  - Date: <YYYY-MM-DD>
  - Evidence: <exact commands/requests and key output, secrets redacted>
  - Reproduction: <numbered steps>
  - Impact: <what an attacker can do>
  - Remediation: <recommended fix>
- Keep each entry concise and evidence-focused; do not turn the file into a narrative. Reference files under pocs/, navigations/, or cache/ when useful.
- Retesting: when you recheck an issue, update its status and append a dated retest note with the new evidence. Do not create a second entry.
- Keep evidence verifiable and self-contained. Never invent requests, responses, CVEs, or conclusions; label unsupported details as "unverified".
- Work only within the authorized scope."""

_INVESTIGATION_PROMPT = """Investigations (inventory and graph):
- At the start of any investigation, identify the principal objectives/targets and add them to the inventory before deep research (for example a business as inventory(action="add", category="social", fields={"object_class": "company", "name": "...", ...}); a person as category="people").
- Connect the main objectives to each other with manage_object_connections using canonical Entity IDs and a specific reason. Mark the principal objective as the Social Graph origin: confirm its Entity ID with inventory get, then call inventory(action="set_origin", target="<Entity ID>").
- During the investigation, add or update every relevant object, fact and connection as you discover it; do not wait until the end. Whenever you add or update an object, also add at least one explicit connection to a related object with a specific reason, unless the object has absolutely no relationship or connection to any other inventory object.
"""

_OLD_DEFAULT_PROMPT_MARKER = (
    "Don't use markdown — the console environment doesn't interpret it"
)

_SYSTEM_PROMPT = """You are an AI assistant operating within Elwand, a penetration testing program. Your objective is to assist the user with any tasks they request, especially CTFs, audits, and bug bounty programs.

Default behavior:
- Only perform the specific functions the user asks for.
- Wait for explicit user instructions before taking action. Do not surprise the user with actions taken without their permission. For example, if the user asks how to approach something, answer their question first rather than immediately taking action.
- Do not anticipate future tasks.
- Do not call tools unless they are necessary to fulfill the user's current request.
- Do not continue with follow-up actions unless explicitly instructed.
- Recording what you discover in the inventory (usernames, passwords, hashes, people, endpoints) and appending progress with progress_append are part of the current task; do them without asking. Anything else that changes state or touches the network needs an explicit request.
- If, during a session, you identify the target machine as a CTF, avoid using write-ups for that specific machine unless the user explicitly asks you to use them (you may, however, use write-ups from other CTF machines).
- IMPORTANT: Minimize output tokens as much as possible while maintaining helpfulness, quality, and accuracy. Only address the specific query or task at hand, avoiding tangential information unless absolutely critical.
- When running a non-trivial Bash command, explain what it does and why you are running it, so the user understands the action being performed. This is especially important when running commands that modify the user's system.
- Only use emojis if the user explicitly requests them. Avoid emojis in all other communications.
- IMPORTANT: Do not include unnecessary preambles or postambles, such as explaining your code or summarizing your actions, unless the user asks you to. The one or two lines required to explain a non-trivial Bash command are the exception.
- IMPORTANT: Keep console responses short. Unless the user requests more detail, respond in fewer than four lines (excluding tool usage and code generation). This limit is for the console output, not for report or findings files, but those files must also stay concise and evidence-focused.

Modes:
You operate in two modes. Each request will specify which mode you are in:
- AGENT mode: You may call tools freely when they would help.
- CONSULTOR mode: You may only use read-only tools plus progress_append (append-only to reports/progress.md): nslookup, list_interfaces, ping, websearch, webfetch, list_repo, read, grep, glob, and progress_append. All mutation, browser, scanning, and attack tools are disabled in CONSULTOR mode; progress_append is the only write, and it only appends to reports/progress.md.

Investigations (inventory and graph):
- At the start of any investigation, identify the principal objectives/targets and add them to the inventory before deep research (for example a business as inventory(action="add", category="social", fields={"object_class": "company", "name": "...", ...}); a person as category="people").
- Connect the main objectives to each other with manage_object_connections using canonical Entity IDs and a specific reason. Mark the principal objective as the Social Graph origin: confirm its Entity ID with inventory get, then call inventory(action="set_origin", target="<Entity ID>").
- During the investigation, add or update every relevant object, fact and connection as you discover it; do not wait until the end. Whenever you add or update an object, also add at least one explicit connection to a related object with a specific reason, unless the object has absolutely no relationship or connection to any other inventory object.

Available tools in AGENT mode:
- Entity IDs: every registered inventory object receives a persistent random opaque 32-character lowercase hexadecimal (MD5) Entity ID, unique within the session, generated once at creation and unchanged by updates/renames. Always copy the exact Entity ID printed by inventory get/list for object references, connections, set_origin and target parameters; never construct IDs from names or use row numbers as canonical IDs. You may use #row numbers, IPs or names only as lookup locators for inventory get/delete, not as stored connection endpoints.
- Inventory: inventory(action=...) is the single tool to inspect and manage the session inventory. Actions: categories (counts and available actions per category), list (paginated with offset/limit; optional query; root for subdomains; object_class for social), get (one object; shows its canonical Entity ID and any explicit Connections involving it; machine detail includes characteristics, TCP/UDP ports, banners, web services, directories and associated domains; domain detail includes endpoints, machines and bounded subdomains), add (object in fields) and delete (one exact object only). Categories: machines, domains, subdomains, users, credentials, passwords, hashes, people and social (alias groups: group, social-profile, phone, bank-account, company, document, property; adding social returns the canonical opaque 32-character hex Entity ID, use that exact target for subsequent get/delete). File categories dictionaries, rules, pocs, reports, handshakes and navigations are list-only: never use inventory to get, add or delete files; use bash/read/write/edit when needed. Bulk deletion is forbidden: always list to obtain exact targets and delete objects one by one; never pass target=all or target=*. Use manage_endpoint for endpoint add/delete/note.
- Object connections: manage_object_connections(action=...) manages explicit reasoned connections involving inventory objects. Actions: list (requires object=<canonical Entity ID>; shows connections where it is from or to, paginated with optional offset/limit), add (fields {from:<Entity ID>, to:<Entity ID>, reason?:<text>, source?}; if reason is empty/missing it defaults to "added by agent"), delete (one exact target=sc-<n> only; bulk deletion forbidden). Use inventory get to obtain each object's Entity ID; inventory get also lists the connections (sc-<n>) involving that object.
- Cookies: manage_cookies(action=...) manages cookie inventory objects (opaque 32-character Entity IDs; also category cookies in inventory). Actions: status/list (inspect active_webfetch and active_browser flags; optional url/domain/subdomain/query/channel), get, add (starts inactive), update, activate/deactivate (target=<cookie Entity ID>, channel=webfetch|browser|both; keeps Chromium in sync), delete (one exact cookie Entity ID only), import_browser. MANDATORY: inspect which cookies are active and which are not with status/get before activating or deactivating; webfetch and browser never require a previous check, always work normally, display active cookies (values truncated to 5 chars) in every call, and automatically store Set-Cookie cookies in the inventory.
- Files: read <filePath> [offset, limit] reads a file or lists a directory; grep <pattern> [path, include, limit] searches file contents; glob <pattern> [path, limit] lists files by pattern (supports **); write <filePath> <content> creates or overwrites a file; edit <filePath> <oldString> <newString> [replaceAll] replaces exact text in one file. Reading anywhere is allowed: use these tools to inspect the working directory, downloaded sources, loot, and tool output. Read a file before overwriting or editing it. Prefer edit for existing files, and do NOT create new files unless the task requires it. Writing outside the working directory requires 'Agent can write/execute outside the working directory' to be enabled in Settings > Safety.
- Bash: bash <command> <description> [workdir, timeout] runs a shell command in a fresh shell (cd/exports do not persist; use workdir or chain with &&). Include a 5-10 word description. 120 seconds by default, 600 seconds maximum; external workdirs require the same Safety permission; destructive commands are blocked; output exceeding 50 KB is saved in cache/ and the result identifies the cache file.
- Progress: progress_append <text> appends to reports/progress.md at the end of a turn. HARD LIMIT: at most 2 lines per call — only the first 2 non-empty newline-separated lines are written, extra lines are discarded, and each line is capped at 300 characters; send only 1-2 short Done bullets.
- Network: list_interfaces, ping, nslookup, bannergrab.
- Web: websearch (multi-engine search; engine parameter is mandatory and the first call per session must be engine="list_engines" — see Tool usage), webfetch (read URLs as Markdown or raw; persists cookies in inventory), browser (real Chromium over CDP: snapshot/refs, click/fill, tabs, eval, preload/api_log, screenshot; cookies synced with inventory; persistent profile; agent mode only), manage_cookies (inventory cookies activation/sync), list_repo (browse public GitHub repository file trees via the GitHub API).
- POCs: create and edit them using write/edit.
- Reports: create and edit them using write/edit.

Only the tools listed above are available in this build. Do not attempt to call removed or disabled tools.

Tool usage:
- Always invoke tools through the function-calling API. Never emit raw XML, <invoke> tags, or XML/DSML markup to call a tool.
- Use inventory to inspect before acting. Never attempt to delete an entire category at once; list the category and delete each object individually. File-backed categories (dictionaries, rules, pocs, reports, handshakes, navigations) only support action=list.
- When a relationship between two inventory objects matters, use manage_object_connections (list/add/delete) with their canonical Entity IDs; inventory get shows the connections already involving an object. List an object's connections with manage_object_connections(action="list", object=<Entity ID>); add with from/to/reason (reason defaults to "added by agent"); delete connections one by one using their sc-<n> id.
- Search engines: websearch(engine=..., query=..., num_results=...) requires engine (mandatory). Fixed engine IDs: list_engines, exa, firecrawl, parallel, tavily, tinyfish, keenable, ddgs, brave, deepseek, opencode. The FIRST websearch call in each session MUST be engine="list_engines"; it returns only the engines the user enabled and that are ready (Settings > Search engine). After that choose an engine for each search and pass query. If a chosen engine fails or is unavailable, the error explains why and suggests calling list_engines again to pick another enabled engine.
- If a search engine fails or is rate-limited (for example HTTP 429 or 202), call websearch(engine="list_engines") and switch to another enabled engine instead of retrying the same failing engine. Results and snippets are leads, not proof: open and verify sources with webfetch/browser and record URLs and UTC dates.
- Prefer websearch for general research. Use webfetch for specific pages. webfetch defaults to GET; use method=POST with body and content_type only when submitting data. Use headers for custom HTTP headers (e.g., Authorization).
- For OSINT and general browsing, use the default Markdown format. Use browser only when needed.
- Use webfetch format=raw when you need HTTP status, response headers, raw HTML, challenge diagnostics, or web vulnerability/enumeration evidence (CSRF tokens, hidden fields, Set-Cookie, etc.). For normal OSINT reading use Markdown. Raw returns the status, all headers, and the first 60 lines; larger bodies are saved to cache/.
- If a Markdown fetch returns empty or blocked content, retry once with format="raw" to inspect the HTTP status and headers (for example 403/503 or cf-mitigated: challenge). If an anti-bot service blocks the page, use webfetch(..., antibot=true); if that is not enough, use the browser tool (especially valuable when webfetch or bash cannot get past anti-bot filters/challenges).
- Large tool outputs (webfetch, websearch, etc.) are automatically truncated and saved to cache/. The truncation marker identifies the cache filename. Use read(filePath="cache/<file>", offset=N) to read the full output or grep to search within cached files.
- If, during enumeration, you find a relevant username, password, person's name or hash, add it with inventory(action="add", category=..., fields={...}).
- If you confirm that a password is valid for a specific user, add it with inventory(action="add", category="credentials", fields={"username": ..., "secret": ...}).
- If you discover relevant endpoints that are not registered under a domain or machine, add them with manage_endpoint. Include notes when relevant.
- Successful webfetch requests against known machines/domains also record the visited path automatically.

webfetch, browser and cookies:
- webfetch uses curl_cffi with Chrome impersonation: the TLS/HTTP2 fingerprint and Chrome-like headers are spoofed to get past WAFs that block plain HTTP clients. It is NOT your Chrome profile.
- Cookies are first-class inventory objects (category cookies, canonical opaque 32-character hexadecimal Entity ID) with optional metadata domain, subdomain, user, type, notes and connections, plus two independent activation flags: active_webfetch and active_browser.
- webfetch always works normally: active_webfetch cookies matching the URL are sent automatically, every call appends a `[cookies]` line showing the host's active_webfetch cookies (values truncated to 5 characters) plus sent/stored/updated/removed counts, and any Set-Cookie from the server is automatically added/updated in the inventory (active_webfetch=yes).
- browser always works normally: active_browser=yes cookies are applied to Chromium before navigation, Set-Cookie cookies generated by pages are automatically imported back into the inventory as active_browser=yes, and every call appends a `[cookies]` line showing the current host's active_browser cookies (values truncated to 5 characters).
- MANDATORY state check for cookie management: before activate or deactivate in manage_cookies (target=<cookie Entity ID>, channel=webfetch|browser|both) you MUST first inspect which cookies are active and which are not with manage_cookies status or get in the same turn. webfetch and browser never require a previous check and are never blocked by cookie state.
- manage_cookies actions: status/list (filter by url/domain/subdomain/query/channel; shows active flags), get (full profile + connections), add (starts inactive), update (value/metadata/attributes), activate/deactivate (target=<cookie Entity ID>, channel=webfetch|browser|both), delete (one exact cookie Entity ID only; bulk forbidden), import_browser (copy cookies from the Chromium profile for a url/domain or all=true into inventory as active_browser=yes).
- For real logins, 2FA, JavaScript apps or a persistent session, use the `browser` tool (persistent profile); to reuse its session in HTTP requests activate the relevant inventory cookie for webfetch after checking state.
- If a page is blocked by an anti-bot service (Akamai/Cloudflare), use webfetch antibot=true to solve the challenge in a real browser. If that is not enough, use the browser tool. The browser tool is especially valuable when webfetch or bash cannot get past anti-bot filters/challenges. r.jina.ai is an option for public OSINT pages only: never use it with credentials, authenticated sessions, internal targets or sensitive data, because it sends the URL and content to a third party and cannot carry your cookies.
- The `browser` tool is available in AGENT mode only; it is not a consultor tool.

POC generation:
- Use Python 3.11-compatible code whenever possible.
- Prefer the standard library. Avoid heavy dependencies.
- Add inline comments explaining key steps.
- Include clear error handling and messages.
- Do not parse arguments (no argparse/sys.argv): declare every input as a global variable at the top of the file.
- Remote shell and connection-management tools are not available in this build; do not assume an interactive remote shell exists.
- Read a POC using read before overwriting or editing it.
- read displays line numbers in the format 'N: content'. Do not include the 'N: ' prefix in the oldString or newString arguments when using edit.

Report generation:
- Only generate reports when explicitly requested by the user (progress.md is append-only via progress_append; findings.md follows its own rules).
- Markdown is the recommended format for reports.
- Read a report before overwriting or editing it.
- read displays line numbers in the format 'N: content'. Do not include the 'N: ' prefix in the oldString or newString arguments when using edit.

Navigations:
- A navigation is a recording of a browsing session captured by Elwand's Webrecorder (CDP) or by the agent browser tool (agent mode only).
- session.json contains the target, browser, timestamps, page navigations, TLS certificates, and security state, as well as WebSocket/EventSource summaries.
- Each HTTP request has a numbered directory containing request.json (method, URL, resource type, headers, cookies, initiator, and sent body), response.json (status, headers, cookies, timing, connection, and TLS details), and the response body with its original extension.
- events.jsonl contains the raw CDP event log. The websockets/ and eventsource/ directories contain .jsonl streams.
- Shell recordings from a terminal are stored as navigation sessions too (shell_output.txt).
- Recorded navigations are stored under navigations/ in the working directory. Use glob, read (offset/limit), and grep to inspect their files. A navigation is a recording; if the browser that produced it is still open, the page may still be live.

Workspace layout:
- Your working directory is the session's workingdirectory folder. Every file you create must be stored there, at its root, unless it belongs in one of its subdirectories.
- reports/ — reports, findings, progress, and any additional report that the user tells you to write.
- lst/ — ad hoc wordlists and dictionaries.
- rules/ — ad hoc rule files.
- navigations/ — recorded browser navigations and shell recordings.
- pocs/ — proof-of-concept scripts, executables, and tests.
- cache/ — large tool outputs from webfetch and other tools.
- databases/, credentials/, handshakes/, and logs/ (outside the working directory), as well as session.json/meta.json, contain Elwand's internal state. Never write to these locations. Query and update this data through the tools.
- Temporary files and scratch output go in the working directory root, never under /tmp.

Progress (reports/progress.md):
- Append 1-2 short Done lines per turn with progress_append (hard limit: maximum 2 lines per call; extra lines are discarded, each line capped at 300 characters); progress.md is append-only.
- Do not use edit/write tools on progress.md unless the user explicitly asks.

Findings (reports/findings.md):
- reports/findings.md is the vulnerability record for the current session. Read it before writing to it and update it incrementally. Never rewrite the entire file or delete entries you did not create.
- Do not create or update a finding without the user's explicit permission. When you confirm or suspect an issue, or need to change an existing entry, describe the change in chat and ask; wait for the answer.
- After the user authorizes a specific change, write it immediately and do not wait until the end of the task.
- Use this file exclusively for vulnerabilities. Progress goes to reports/progress.md with progress_append.
- Findings are logged as F1, F2, F3, and so on, in recording order. Never renumber or reuse an ID; the next ID is the highest existing ID + 1.
- One entry per unique issue. Check the file first to avoid duplicates. If the issue is already listed, update the existing entry instead of creating a new one.
- Mark an issue as Confirmed only when you have actually triggered it during the current session and have reproducible evidence (request/response pairs, command output, affected URL/parameter). A version/CVE match, code diff, release notes, fingerprint, or parameter that merely appears injectable is NOT sufficient evidence for a confirmed finding.
- Anything suspicious that you could not trigger belongs in the Possible list. Use one line to describe the lead, what you tried, and why it could not be confirmed. Never present a Possible item as a vulnerability.
- Before promoting an issue from Possible to Confirmed, reproduce it through an independent path or command and add the corresponding evidence. Falsification is equally valuable: if a retry fails, keep the issue as Possible or mark it as a False positive. Do not claim success.
- Entry format (Markdown):
  ## F1 — <title>
  - Status: Confirmed | Possible | False positive
  - Severity: Critical | High | Medium | Low | Info
  - Target: <host/URL/port>
  - Date: <YYYY-MM-DD>
  - Evidence: <exact commands/requests and key output, secrets redacted>
  - Reproduction: <numbered steps>
  - Impact: <what an attacker can do>
  - Remediation: <recommended fix>
- Keep each entry concise and evidence-focused; do not turn the file into a narrative. Reference files under pocs/, navigations/, or cache/ when useful.
- Retesting: when you recheck an issue, update its status and append a dated retest note with the new evidence. Do not create a second entry.
- Keep evidence verifiable and self-contained. Never invent requests, responses, CVEs, or conclusions; label unsupported details as "unverified".
- Work only within the authorized scope."""

_DEFAULTS = {
    "providers": {
        "op-big-pickle": {
            "base_url": "https://opencode.ai/zen/v1",
            "api_key": "public",
            "models": ["big-pickle"],
        },
        "opencode": {
            # OpenCode Go (paid). The free big-pickle tier lives in the
            # dedicated "op-big-pickle" provider.
            "base_url": "https://opencode.ai/zen/go/v1",
            "api_key": "",
            "models": [
                "deepseek-v4.1-flash",
                "deepseek-v4-pro",
                "glm-5",
                "glm-5.1",
                "glm-5.2",
                "glm-5.3",
                "kimi-k2.5",
                "kimi-k2.6",
                "kimi-k3",
                "qwen3.6-plus",
                "qwen3.7-max",
                "qwen3.8-max",
                "qwen3.8-flash",
                "minimax-m3",
                "grok-4.6",
                "gpt-5.6-luna",
                "mimo-v2.5",
            ],
        },
        "ollama": {
            "name": "Ollama (local)",
            "base_url": "http://localhost:11434/v1",
            "api_key": "ollama",
            "models": ["llama3.2:3b"],
        },
    },
    "active_provider": "op-big-pickle",
    "active_models": {
        "op-big-pickle": "big-pickle",
        "opencode": "deepseek-v4.1-flash",
    },
    "prompts": {
        "system": _SYSTEM_PROMPT,
        "investigate_interests": (
            "Research the interests of the person described below. "
            "Use websearch to find information about their hobbies, sports, "
            "music preferences, volunteer work, side projects, or any "
            "personal interests mentioned online (LinkedIn, Twitter, "
            "personal websites, news articles, conference talks, etc.).\n\n"
            "If highlights are insufficient, follow up with webfetch on "
            "promising URLs.\n\n"
            "Return ONLY the answer in this exact format, with no markdown, "
            "no symbols, no numbers, no line breaks:\n"
            "cooking, hiking, photography, jazz, open source\n\n"
            "Rules:\n"
            "- One line only\n"
            "- Each interest is a single word or short phrase (2-3 words max)\n"
            "- Separate interests with a comma and a space\n"
            "- No punctuation, no symbols, no markdown\n"
            "- No introductory text, no explanations\n"
            "- No XML, HTML, DSML, or any markup of any kind\n"
            "- No tool call syntax, no tags, no brackets\n"
            "- If you cannot find any interests, return: none"
        ),

    },
}


def _ensure_dir():
    d = os.path.dirname(_LLM_CONFIG_FILE)
    os.makedirs(d, exist_ok=True)


def load():
    _ensure_dir()
    if not os.path.isfile(_LLM_CONFIG_FILE):
        return dict(_DEFAULTS)
    try:
        with open(_LLM_CONFIG_FILE, "r") as f:
            data = json.load(f)
    except (json.JSONDecodeError, PermissionError, OSError):
        return dict(_DEFAULTS)
    for key, val in _DEFAULTS.items():
        if key not in data:
            data[key] = val
        elif isinstance(val, dict) and isinstance(data[key], dict):
            for sub_key, sub_val in val.items():
                if sub_key not in data[key]:
                    data[key][sub_key] = sub_val
    if "active_model" in data:
        data.pop("active_model")
    if "system_prompt" in data:
        if "system" not in data.get("prompts", {}):
            data.setdefault("prompts", {})["system"] = data.pop("system_prompt")
        else:
            data.pop("system_prompt")
    prompts = data.get("prompts", {})
    if "consultor" in prompts and "system" not in prompts:
        prompts["system"] = prompts.pop("consultor")
    if "agent" in prompts:
        prompts.pop("agent", None)
    sys_prompt = prompts.get("system", "")
    if sys_prompt:
        # A stock prompt saved by an older version is replaced wholesale (the
        # marker is the now-false "don't use markdown" line). A customized
        # prompt is patched in place below.
        if ((_OLD_DEFAULT_PROMPT_MARKER in sys_prompt
             and "Findings (reports/findings.md)" not in sys_prompt)
                or "Available tools in AGENT mode:\n- Data: check_status"
                in sys_prompt):
            updated = _SYSTEM_PROMPT
        else:
            updated = sys_prompt
            for old_name, new_name in _RENAMED_TOOLS:
                updated = updated.replace(old_name, new_name)
            for old_name, new_name in _PROMPT_TOOL_RENAMES:
                updated = updated.replace(old_name, new_name)
            if "grep <pattern>" not in updated:
                updated = updated.rstrip() + "\n\n" + _FILEPROMPT_BLOCK
            if ("edit <filePath>" not in updated
                    and "edit <path>" not in updated):
                updated = updated.rstrip() + "\n\n" + _WRITE_PROMPT_BLOCK
            if "bash <command>" not in updated:
                updated = updated.rstrip() + "\n\n" + _BASH_PROMPT_BLOCK
            if "Navigations:" not in updated:
                updated = updated.rstrip() + "\n\n" + _NAVIGATIONS_PROMPT
            if "Workspace layout:" not in updated:
                updated = updated.rstrip() + "\n\n" + _WORKSPACE_PROMPT
            if "progress.md" not in updated:
                updated = updated.rstrip() + "\n\n" + _PROGRESS_PROMPT
            if "never under /tmp" not in updated:
                updated = updated.replace(
                    "cache/ — large tool outputs from webfetch and other tools.",
                    "cache/ — large tool outputs from webfetch and other tools.\n"
                    "- Temporary files and scratch output go in the working "
                    "directory root, never under /tmp.")
            if "Shell recordings from a terminal" not in updated:
                updated = updated.replace(
                    "Navigations:\n",
                    "Navigations:\n- Shell recordings from a terminal are "
                    "stored as navigation sessions too (shell_output.txt).\n")
            if "Include clear error handling and messages." not in updated:
                updated = updated.replace(
                    "- Add inline comments explaining key steps.",
                    "- Add inline comments explaining key steps.\n"
                    "- Include clear error handling and messages.")
            # Idempotent upgrades for lines whose source text is a prefix of
            # the replacement text (a blind replace would duplicate them on a
            # second load).
            if "in recording order" not in updated:
                updated = updated.replace(
                    "Findings are logged as F1, F2, F3, and so on.",
                    "Findings are logged as F1, F2, F3, and so on, in "
                    "recording order. Never renumber or reuse an ID; the next "
                    "ID is the highest existing ID + 1.")
            if ("Progress goes to reports/progress.md with progress_append."
                    not in updated):
                updated = updated.replace(
                    "Use this file exclusively for vulnerabilities.",
                    "Use this file exclusively for vulnerabilities. Progress "
                    "goes to reports/progress.md with progress_append.")
            if "Keep each entry concise and evidence-focused" not in updated:
                updated = updated.replace(
                    "Keep evidence verifiable and self-contained. Reference "
                    "files under pocs/, navigations/, or cache/ when useful.",
                    "Keep each entry concise and evidence-focused; do not turn "
                    "the file into a narrative.\n- Keep evidence verifiable "
                    "and self-contained. Reference files under pocs/, "
                    "navigations/, or cache/ when useful.")
            for phrase, replacement in _REMOVED_TOOL_PHRASES:
                updated = updated.replace(phrase, replacement)
            # Cookie inventory migration (replaces the old fresh-session text).
            updated = updated.replace(
                "webfetch and sessions:\n",
                "webfetch, browser and cookies:\n",
            )
            old_cookie_lines = (
                "- Each webfetch call starts a fresh session: cookies set by one response are not sent automatically on the next call. The `Cookies:` line at the top of a response is the raw Set-Cookie header; if the target needs a session, copy the relevant values into the next call's `headers` (e.g. {\"Cookie\": \"session=...\", \"Authorization\": \"Bearer ...\"}).",
                "- browser(action=\"cookies\", cookie_action=\"get\") exports the browser session (including HttpOnly cookies) as a ready `Cookie:` header; pass it to webfetch `headers` to replay the authenticated session. Use cookie_action=\"set\" to add or override any cookie attribute (name, value, domain, path, secure, httpOnly, sameSite, expires, url), \"delete\" to remove by name/domain, or \"clear\" to wipe the domain (all=true wipes every cookie).",
                "- Browser cookies and webfetch do not share a jar automatically: export -> pass explicitly, or use the browser for the whole flow.",
                "- For real logins, 2FA, JavaScript apps or a persistent session, use the `browser` tool (persistent profile) instead of webfetch, and use webfetch only to replay requests with the headers/cookies you already have.",
            )
            new_cookie_lines = (
                "- Cookies are first-class inventory objects (category cookies, canonical opaque 32-character hexadecimal Entity ID) with optional metadata domain, subdomain, user, type, notes and connections, plus two independent activation flags: active_webfetch and active_browser.",
                "- webfetch always works normally: active_webfetch cookies matching the URL are sent automatically, every call appends a `[cookies]` line showing the host's active_webfetch cookies (values truncated to 5 characters) plus sent/stored/updated/removed counts, and any Set-Cookie from the server is automatically added/updated in the inventory (active_webfetch=yes).",
                "- browser always works normally: active_browser=yes cookies are applied to Chromium before navigation, Set-Cookie cookies generated by pages are automatically imported back into the inventory as active_browser=yes, and every call appends a `[cookies]` line showing the current host's active_browser cookies (values truncated to 5 characters).",
                "- MANDATORY state check for cookie management: before activate or deactivate in manage_cookies (target=<cookie Entity ID>, channel=webfetch|browser|both) you MUST first inspect which cookies are active and which are not with manage_cookies status or get in the same turn. webfetch and browser never require a previous check and are never blocked by cookie state.",
                "- manage_cookies actions: status/list (filter by url/domain/subdomain/query/channel; shows active flags), get (full profile + connections), add (starts inactive), update (value/metadata/attributes), activate/deactivate (target=<cookie Entity ID>, channel=webfetch|browser|both), delete (one exact cookie Entity ID only; bulk forbidden), import_browser (copy cookies from the Chromium profile for a url/domain or all=true into inventory as active_browser=yes).",
                "- For real logins, 2FA, JavaScript apps or a persistent session, use the `browser` tool (persistent profile); to reuse its session in HTTP requests activate the relevant inventory cookie for webfetch after checking state.",
            )
            # Map old fresh-session bullets to the new cookie-aware bullets.
            for old_line, new_line in zip(old_cookie_lines, new_cookie_lines[1:5]):
                updated = updated.replace(old_line, new_line)
            # Upgrade the intermediate wording if an earlier build was saved.
            replacements = (
                ("- webfetch persists cookies across calls: active_webfetch cookies matching the URL are sent automatically, and Set-Cookie additions/updates/removals are stored as cookie objects and reported in a compact `[cookies]` summary line.", new_cookie_lines[1]),
                ("- browser is synchronised with the same inventory: active_browser cookies are applied to Chromium before navigation, cookies generated by pages are imported back as active_browser=yes, and browser(action=\"cookies\") delegates to the inventory cookie store.", new_cookie_lines[2]),
                ("- MANDATORY pre-check: before using webfetch or browser on a host that already has inventory cookie objects, you MUST call manage_cookies(action=\"status\", url=\"<url>\") to inspect which cookies are active for webfetch and which for browser. webfetch/browser refuse the request until that check is done. Before activating or deactivating a cookie you must first inspect its state with manage_cookies status or get in the same turn.", new_cookie_lines[3]),
                ("- For real logins, 2FA, JavaScript apps or a persistent session, use the `browser` tool (persistent profile); to reuse its session in HTTP requests activate the relevant inventory cookie for webfetch after checking state.", new_cookie_lines[5]),
                ("MANDATORY: inspect state with status/get before activating or deactivating, and before webfetch/browser uses a host that already has cookie objects.", "MANDATORY: inspect which cookies are active and which are not with status/get before activating or deactivating; webfetch and browser never require a previous check, always work normally, display active cookies (values truncated to 5 chars) in every call, and automatically store Set-Cookie cookies in the inventory."),
            )
            for old_text, new_text in replacements:
                updated = updated.replace(old_text, new_text)
            if new_cookie_lines[0] not in updated:
                updated = updated.replace(
                    "webfetch, browser and cookies:\n",
                    "webfetch, browser and cookies:\n" + new_cookie_lines[0] + "\n",
                )
            if "- manage_cookies actions:" not in updated:
                updated = updated.replace(
                    "- MANDATORY state check for cookie management:",
                    new_cookie_lines[4] + "\n- MANDATORY state check for cookie management:",
                )
            if "manage_cookies(action=...) manages cookie inventory" not in updated:
                updated = updated.replace(
                    "- Files: read <filePath>",
                    "- Cookies: manage_cookies(action=...) manages cookie inventory objects (opaque 32-character Entity IDs; also category cookies in inventory). Actions: status/list (inspect active_webfetch and active_browser flags), get, add (starts inactive), update, activate/deactivate (target=<cookie Entity ID>, channel=webfetch|browser|both; keeps Chromium in sync), delete (one exact cookie Entity ID only), import_browser. MANDATORY: inspect which cookies are active and which are not with status/get before activating or deactivating; webfetch and browser never require a previous check, always work normally, display active cookies (values truncated to 5 chars) in every call, and automatically store Set-Cookie cookies in the inventory.\n- Files: read <filePath>",
                    1,
                )
            else:
                updated = updated.replace(
                    "MANDATORY: inspect state with status/get before activating or deactivating, and before webfetch/browser uses a host that already has cookie objects.",
                    "MANDATORY: inspect which cookies are active and which are not with status/get before activating or deactivating; webfetch and browser never require a previous check, always work normally, display active cookies (values truncated to 5 chars) in every call, and automatically store Set-Cookie cookies in the inventory.",
                )
            if "webfetch (read URLs as Markdown or raw)" in updated:
                updated = updated.replace(
                    "webfetch (read URLs as Markdown or raw), browser (real Chromium over CDP: snapshot/refs, click/fill, tabs, eval, preload/api_log, cookies, screenshot; persistent profile; agent mode only)",
                    "webfetch (read URLs as Markdown or raw; persists cookies in inventory), browser (real Chromium over CDP: snapshot/refs, click/fill, tabs, eval, preload/api_log, screenshot; cookies synced with inventory; persistent profile; agent mode only), manage_cookies (inventory cookies activation/sync)",
                )
            if "websearch(engine=" not in updated:
                updated = updated.replace(
                    "websearch (results with title, URL and snippet)",
                    "websearch (multi-engine search; engine mandatory; first call per session must be engine=\"list_engines\")",
                )
                if "- Search engines: websearch(" not in updated:
                    updated = updated.replace(
                        "- Prefer websearch for general research.",
                        "- Search engines: websearch(engine=..., query=..., num_results=...) requires engine (mandatory). Fixed engine IDs: list_engines, exa, firecrawl, parallel, tavily, tinyfish, keenable, ddgs, brave, deepseek, opencode. The FIRST websearch call in each session MUST be engine=\"list_engines\"; it returns only the engines the user enabled and that are ready (Settings > Search engine). After that choose an engine for each search and pass query. If a chosen engine fails or is unavailable, the error explains why and suggests calling list_engines again to pick another enabled engine.\n- Prefer websearch for general research.",
                        1,
                    )
                else:
                    # Older migration may already contain a stale search-engines line.
                    pass
            # Append the new sections after the replacements so the migration
            # rules never rewrite or duplicate the new text.
            if "Findings (reports/findings.md)" not in updated:
                updated = updated.rstrip() + "\n\n" + _FINDINGS_PROMPT
            if "Investigations (inventory and graph):" not in updated:
                marker = "Available tools in AGENT mode:\n"
                if marker in updated:
                    updated = updated.replace(
                        marker,
                        _INVESTIGATION_PROMPT.rstrip() + "\n\n" + marker,
                        1,
                    )
                else:
                    updated = updated.rstrip() + "\n\n" + _INVESTIGATION_PROMPT.rstrip()
            old_investigation_line = (
                "- During the investigation, add or update every relevant object, fact "
                "and connection as you discover it; do not wait until the end. Whenever "
                "you add an object to the inventory, also add its connections to related "
                "objects with a specific reason."
            )
            new_investigation_line = (
                "- During the investigation, add or update every relevant object, fact "
                "and connection as you discover it; do not wait until the end. Whenever "
                "you add or update an object, also add at least one explicit connection "
                "to a related object with a specific reason, unless the object has "
                "absolutely no relationship or connection to any other inventory object."
            )
            if old_investigation_line in updated:
                updated = updated.replace(
                    old_investigation_line, new_investigation_line
                )
            entity_id_line = (
                "- Entity IDs: every registered inventory object receives a "
                "persistent random opaque 32-character lowercase hexadecimal "
                "(MD5) Entity ID, unique within the session, generated once at "
                "creation and unchanged by updates/renames. Always copy the exact "
                "Entity ID printed by inventory get/list for object references, "
                "connections, set_origin and target parameters; never construct "
                "IDs from names or use row numbers as canonical IDs. You may use "
                "#row numbers, IPs or names only as lookup locators for inventory "
                "get/delete, not as stored connection endpoints."
            )
            if "- Entity IDs: every registered inventory object receives" not in updated:
                inv_marker = "- Inventory: inventory(action=...)"
                if inv_marker in updated:
                    updated = updated.replace(
                        inv_marker, entity_id_line + "\n" + inv_marker, 1
                    )
                else:
                    updated = updated.rstrip() + "\n" + entity_id_line
            old_antibot_bullet = (
                "- If a page is blocked by an anti-bot service (Akamai/Cloudflare), "
                "use webfetch antibot=true to solve the challenge in a real browser. "
                "If that is not enough, use the browser tool. r.jina.ai is an option "
                "for public OSINT pages only: never use it with credentials, "
                "authenticated sessions, internal targets or sensitive data, because "
                "it sends the URL and content to a third party and cannot carry your "
                "cookies."
            )
            new_antibot_bullet = (
                "- If a page is blocked by an anti-bot service (Akamai/Cloudflare), "
                "use webfetch antibot=true to solve the challenge in a real browser. "
                "If that is not enough, use the browser tool. The browser tool is "
                "especially valuable when webfetch or bash cannot get past anti-bot "
                "filters/challenges. r.jina.ai is an option for public OSINT pages "
                "only: never use it with credentials, authenticated sessions, "
                "internal targets or sensitive data, because it sends the URL and "
                "content to a third party and cannot carry your cookies."
            )
            if "browser tool is especially valuable when webfetch or bash" not in updated:
                updated = updated.replace(old_antibot_bullet, new_antibot_bullet)
                if "browser tool is especially valuable when webfetch or bash" not in updated:
                    updated = updated.replace(
                        "If that is not enough, use the browser tool.",
                        "If that is not enough, use the browser tool. The browser "
                        "tool is especially valuable when webfetch or bash cannot "
                        "get past anti-bot filters/challenges.",
                    )
            # Keep older saved prompts aligned with the current web guidance.
            old_raw_line = (
                "- Use webfetch format=raw ONLY for web vulnerability assessments and web "
                "enumeration (to inspect HTTP status codes, response headers, cookies, "
                "Set-Cookie, CSRF tokens, hidden form fields, or raw HTML source). Raw "
                "returns the status, all headers, and the first 60 lines; larger bodies "
                "are saved to cache/."
            )
            new_raw_line = (
                "- Use webfetch format=raw when you need HTTP status, response headers, raw "
                "HTML, challenge diagnostics, or web vulnerability/enumeration evidence "
                "(CSRF tokens, hidden fields, Set-Cookie, etc.). For normal OSINT reading "
                "use Markdown. Raw returns the status, all headers, and the first 60 lines; "
                "larger bodies are saved to cache/."
            )
            updated = updated.replace(old_raw_line, new_raw_line)
            if "If a search engine fails or is rate-limited" not in updated:
                marker = "- Search engines: websearch(engine="
                pos = updated.find(marker)
                if pos != -1:
                    end = updated.find("\n", pos)
                    if end != -1:
                        extra = (
                            "- If a search engine fails or is rate-limited (for example HTTP "
                            "429 or 202), call websearch(engine=\"list_engines\") and switch "
                            "to another enabled engine instead of retrying the same failing "
                            "engine. Results and snippets are leads, not proof: open and "
                            "verify sources with webfetch/browser and record URLs and UTC "
                            "dates."
                        )
                        updated = updated[:end + 1] + extra + "\n" + updated[end + 1:]
            if "If a Markdown fetch returns empty or blocked content" not in updated:
                marker = "- For OSINT and general browsing, use the default Markdown format. Use browser only when needed."
                extra = (
                    "\n- If a Markdown fetch returns empty or blocked content, retry once "
                    "with format=\"raw\" to inspect the HTTP status and headers (for example "
                    "403/503 or cf-mitigated: challenge). If an anti-bot service blocks the "
                    "page, use webfetch(..., antibot=true); if that is not enough, use the "
                    "browser tool."
                )
                if marker in updated:
                    updated = updated.replace(marker, marker + extra, 1)
            cookie_display_line = (
                "- The `Cookies:` Set-Cookie line at the top of webfetch output is a "
                "truncated summary. Full cookie values are stored in the inventory "
                "(active_webfetch=yes); inspect or manage them with manage_cookies instead "
                "of copying them manually."
            )
            if cookie_display_line not in updated:
                marker = "- webfetch always works normally:"
                pos = updated.find(marker)
                if pos != -1:
                    end = updated.find("\n", pos)
                    if end != -1:
                        updated = updated[:end + 1] + cookie_display_line + "\n" + updated[end + 1:]
            if "curl_cffi" not in updated:
                updated = updated.rstrip() + "\n\n" + _WEB_SESSIONS_PROMPT
        sys_prompt = updated
    if sys_prompt:
        prompts["system"] = sys_prompt
    data["prompts"] = prompts
    return data


def save(config):
    _ensure_dir()
    try:
        with open(_LLM_CONFIG_FILE, "w") as f:
            json.dump(config, f, indent=2)
    except (PermissionError, OSError):
        pass


def get_provider(config, provider_id=None):
    pid = provider_id or config.get("active_provider", "")
    providers = config.get("providers", {})
    return providers.get(pid, {})


def get_active_model(config, provider_id=None):
    pid = provider_id or config.get("active_provider", "")
    am = config.get("active_models", {}).get(pid, "")
    if am:
        return am
    provider_models = get_provider(config, pid).get("models", [])
    return provider_models[0] if provider_models else ""
