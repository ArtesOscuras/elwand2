"""Pretty-printing for the code viewer."""

from __future__ import annotations

import json
import re
from xml.dom import minidom

import cssbeautifier
import jsbeautifier

try:  # Optional: only used to reformat SQL.
    import sqlparse
except Exception:  # pragma: no cover - optional dependency
    sqlparse = None

JS_EXTENSIONS = (
    ".js",
    ".mjs",
    ".cjs",
    ".jsx",
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
)
CSS_EXTENSIONS = (".css", ".scss", ".sass", ".less")
JSON_EXTENSIONS = (".json", ".jsonc", ".json5", ".map", ".webmanifest", ".geojson", ".jsonld")
HTML_EXTENSIONS = (".html", ".htm", ".xhtml", ".vue", ".svelte")
XML_EXTENSIONS = (
    ".xml",
    ".svg",
    ".xsl",
    ".xslt",
    ".rss",
    ".atom",
    ".plist",
    ".wsdl",
    ".xsd",
    ".kml",
    ".gpx",
    ".pom",
)
YAML_EXTENSIONS = (".yml", ".yaml")
MARKDOWN_EXTENSIONS = (".md", ".markdown", ".mdx")
SQL_EXTENSIONS = (".sql",)
PYTHON_EXTENSIONS = (".py", ".pyw", ".pyi")
SHELL_EXTENSIONS = (".sh", ".bash", ".zsh", ".ksh")
TOML_EXTENSIONS = (".toml",)
INI_EXTENSIONS = (".ini", ".cfg", ".conf", ".properties", ".env")

# Languages that have a real formatter. The rest are highlight-only.
FORMATTABLE = {"js", "css", "json", "html", "xml", "yaml", "sql"}


def _js(text: str) -> str:
    return jsbeautifier.beautify(
        text,
        {
            "indent_size": 2,
            "preserve_newlines": True,
            "max_preserve_newlines": 1,
        },
    )


def _css(text: str) -> str:
    return cssbeautifier.beautify(text, {"indent_size": 2})


def _json(text: str) -> str:
    try:
        return json.dumps(json.loads(text), indent=2, ensure_ascii=False)
    except (ValueError, TypeError):
        return _js(text)


_BLOCK_OPEN = re.compile(r"^(\s*)<(style|script)\b[^>]*>\s*$")
_BLOCK_CLOSE = re.compile(r"^\s*</(?:style|script)>\s*$")


def _reindent_blocks(text: str) -> str:
    """Normalise the inner indentation of <style> and <script> blocks."""
    lines = text.splitlines()
    output: list[str] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        output.append(line)
        index += 1
        match = _BLOCK_OPEN.match(line)
        if not match:
            continue
        indent = len(match.group(1)) + 1
        block: list[str] = []
        while index < len(lines) and not _BLOCK_CLOSE.match(lines[index]):
            block.append(lines[index])
            index += 1
        non_empty = [item for item in block if item.strip()]
        leads: list[int] = []
        for position, item in enumerate(non_empty):
            lead = len(item) - len(item.lstrip())
            if position == 0:
                lead = max(lead - indent, 0)
            leads.append(lead)
        base = min(leads) if leads else 0
        first_seen = False
        for item in block:
            if not item.strip():
                output.append("")
                continue
            lead = len(item) - len(item.lstrip())
            if not first_seen:
                lead = max(lead - indent, 0)
                first_seen = True
            output.append(" " * (indent + max(lead - base, 0)) + item.strip())
        if index < len(lines):
            output.append(lines[index])
            index += 1
    return "\n".join(output)


def _html(text: str) -> str:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(text, "html.parser")
    for style in soup.find_all("style"):
        if style.string:
            style.string.replace_with("\n" + _css(style.string) + "\n")
    for script in soup.find_all("script"):
        if script.string and not script.get("src"):
            script.string.replace_with("\n" + _js(script.string) + "\n")
    return _reindent_blocks(soup.prettify())


def _xml(text: str) -> str:
    document = minidom.parseString(text.encode("utf-8"))
    for node in document.getElementsByTagName("style"):
        child = node.firstChild
        if child is not None and child.nodeType == child.TEXT_NODE:
            css = _css(child.data)
            child.data = "\n" + "\n".join("  " + line for line in css.splitlines()) + "\n"
    for node in document.getElementsByTagName("script"):
        child = node.firstChild
        if child is not None and child.nodeType == child.TEXT_NODE:
            js = _js(child.data)
            child.data = "\n" + "\n".join("  " + line for line in js.splitlines()) + "\n"
    pretty = document.toprettyxml(indent="  ")
    return "\n".join(line for line in pretty.splitlines() if line.strip())


def _sql(text: str) -> str:
    if sqlparse is None:
        return text
    return sqlparse.format(text, reindent=True, keyword_case="upper", strip_comments=False)


def _yaml(text: str) -> str:
    # Comments carry meaning in YAML, so only normalise trailing whitespace.
    return "\n".join(line.rstrip() for line in text.splitlines())


def format_text(language: str, text: str) -> dict:
    language = str(language or "").strip().lower()
    text = str(text or "")
    if len(text.encode("utf-8", "ignore")) > 2 * 1024 * 1024:
        return {
            "ok": False,
            "error": "Content is too large to format automatically.",
            "text": text,
        }
    try:
        if language in ("js", "ts"):
            formatted = _js(text)
        elif language == "css":
            formatted = _css(text)
        elif language == "json":
            formatted = _json(text)
        elif language == "html":
            formatted = _html(text)
        elif language == "xml":
            formatted = _xml(text)
        elif language == "sql":
            formatted = _sql(text)
        elif language == "yaml":
            formatted = _yaml(text)
        elif language:
            return {"ok": True, "language": language, "text": text}
        else:
            return {
                "ok": False,
                "error": "Unsupported language: unknown",
                "text": text,
            }
    except Exception as exc:  # noqa: BLE001 - formatting is best effort
        return {
            "ok": False,
            "error": str(exc),
            "text": text,
        }
    return {"ok": True, "language": language, "text": formatted}


def language_for(path: str, content_type: str = "") -> str:
    path = str(path or "").lower().split("?", 1)[0].split("#", 1)[0]
    content_type = str(content_type or "").lower()

    if path.endswith(JSON_EXTENSIONS) or "json" in content_type:
        return "json"
    if path.endswith(CSS_EXTENSIONS) or "text/css" in content_type:
        return "css"
    if path.endswith(JS_EXTENSIONS) or any(
        token in content_type
        for token in ("javascript", "ecmascript", "typescript")
    ):
        return "js"
    if path.endswith(XML_EXTENSIONS) or any(
        token in content_type for token in ("+xml", "application/xml", "text/xml")
    ):
        return "xml"
    if path.endswith(HTML_EXTENSIONS) or "text/html" in content_type:
        return "html"
    if path.endswith(YAML_EXTENSIONS) or any(
        token in content_type for token in ("yaml", "x-yaml")
    ):
        return "yaml"
    if path.endswith(MARKDOWN_EXTENSIONS) or "markdown" in content_type:
        return "markdown"
    if path.endswith(SQL_EXTENSIONS) or "sql" in content_type:
        return "sql"
    if path.endswith(PYTHON_EXTENSIONS) or "python" in content_type:
        return "python"
    if path.endswith(SHELL_EXTENSIONS) or any(
        token in content_type for token in ("shellscript", "x-sh", "x-shellscript")
    ):
        return "shell"
    if path.endswith(TOML_EXTENSIONS) or "toml" in content_type:
        return "toml"
    if path.endswith(INI_EXTENSIONS):
        return "ini"
    if re.search(r"(?:^|/)dockerfile$", path) or path.endswith("makefile"):
        return "shell"
    return ""
