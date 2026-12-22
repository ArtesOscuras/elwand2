"""Accessibility-style snapshots for the agent browser.

The snapshot is a compact, line-oriented map of the visible page with stable
references (``e1``, ``e2`` …) that the model can use to click/fill. It follows
the same idea as Artex/Playwright MCP: the LLM gets text plus refs, never raw
HTML or pixels.
"""

import json


# Shared deep-DOM helpers. They let snapshots and target lookups reach open
# shadow roots and same-origin iframes (very common in cookie/CMP overlays),
# and translate an element's center to top-level viewport coordinates so real
# CDP mouse events work for elements inside those frames.
DEEP_JS = r"""
const __ewDeep = (() => {
  const docView = (el) => {
    try {
      const d = el && el.nodeType === 9 ? el : (el && el.ownerDocument);
      return (d && d.defaultView) || window;
    } catch (e) { return window; }
  };
  const composedParent = (node) => {
    if (!node) return null;
    if (node.parentNode) return node.parentNode;
    if (node.host) return node.host;
    if (node.nodeType === 9 && node.defaultView) {
      try { return node.defaultView.frameElement || null; } catch (e) { return null; }
    }
    return null;
  };
  const isAriaHidden = (el) => {
    let n = el;
    let guard = 0;
    while (n && guard++ < 200) {
      if (n.nodeType === 1) {
        if (n.hidden) return true;
        if (n.getAttribute && n.getAttribute("aria-hidden") === "true") return true;
      }
      n = composedParent(n);
    }
    return false;
  };
  const isVisible = (el) => {
    try {
      if (!el || el.nodeType !== 1) return false;
      if (isAriaHidden(el)) return false;
      const view = docView(el);
      const cs = view.getComputedStyle(el);
      if (!cs || cs.display === "none" || cs.visibility === "hidden" ||
          parseFloat(cs.opacity || "1") === 0) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      let win = view;
      let guard = 0;
      while (win && win !== window && guard++ < 10) {
        let fe = null;
        try { fe = win.frameElement; } catch (e) { fe = null; }
        if (!fe) break;
        const fr = fe.getBoundingClientRect();
        if (!fr.width || !fr.height) return false;
        win = fe.ownerDocument && fe.ownerDocument.defaultView || window;
      }
      return true;
    } catch (e) { return false; }
  };
  const rootsFrom = (root) => {
    const out = [];
    const stack = [root || document];
    const seen = new Set();
    while (stack.length) {
      const r = stack.pop();
      if (!r || seen.has(r)) continue;
      seen.add(r);
      out.push(r);
      let all = [];
      try {
        if (r.querySelectorAll) all = Array.from(r.querySelectorAll("*"));
      } catch (e) { all = []; }
      for (const el of all) {
        try {
          if (el.shadowRoot) stack.push(el.shadowRoot);
          if (el.tagName === "IFRAME") {
            try {
              const d = el.contentDocument;
              if (d) stack.push(d);
            } catch (e) {}
          }
        } catch (e) {}
      }
    }
    return out;
  };
  const allElements = (root) => {
    const out = [];
    for (const r of rootsFrom(root)) {
      try {
        if (r.querySelectorAll) out.push(...r.querySelectorAll("*"));
      } catch (e) {}
    }
    return out;
  };
  const queryAll = (selector, root) => {
    const out = [];
    for (const r of rootsFrom(root)) {
      try { out.push(...r.querySelectorAll(selector)); } catch (e) {}
    }
    return out;
  };
  const queryFirst = (selector, root) => {
    for (const r of rootsFrom(root)) {
      try {
        const el = r.querySelector(selector);
        if (el) return el;
      } catch (e) {}
    }
    return null;
  };
  const viewportPoint = (el) => {
    try {
      el.scrollIntoView({block: "center", inline: "center"});
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      let x = r.left + r.width / 2;
      let y = r.top + r.height / 2;
      let win = docView(el);
      let guard = 0;
      while (win && win !== window && guard++ < 10) {
        let fe = null;
        try { fe = win.frameElement; } catch (e) { fe = null; }
        if (!fe) break;
        const fr = fe.getBoundingClientRect();
        const parentView = (fe.ownerDocument && fe.ownerDocument.defaultView) || window;
        const cs = parentView.getComputedStyle(fe);
        x += fr.left + (parseFloat(cs.borderLeftWidth) || 0) +
             (parseFloat(cs.paddingLeft) || 0);
        y += fr.top + (parseFloat(cs.borderTopWidth) || 0) +
             (parseFloat(cs.paddingTop) || 0);
        win = parentView;
      }
      return {x, y};
    } catch (e) { return null; }
  };
  return {allElements, queryAll, queryFirst, viewportPoint, isVisible};
})();
"""


_SNAPSHOT_JS = r"""
(() => {
  __DEEP__
  const MAX_DEPTH = __MAX_DEPTH__;
  const MAX_NODES = __MAX_NODES__;
  const MAX_TEXT = 120;
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD",
    "META", "LINK", "SVG", "PATH", "DEFS", "G", "CIRCLE", "RECT", "LINE",
    "POLYGON", "POLYLINE", "ELLIPSE", "BR", "HR"]);
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => __ewDeep.isVisible(el);

  const roleOf = (el) => {
    const explicit = (el.getAttribute("role") || "").toLowerCase().trim();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "input") {
      const ty = (el.type || "text").toLowerCase();
      if (ty === "checkbox" || ty === "radio") return ty;
      if (ty === "submit" || ty === "button" || ty === "reset") return "button";
      if (ty === "search") return "searchbox";
      if (ty === "file") return "button";
      if (ty === "hidden") return "";
      return "textbox";
    }
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "img") return "img";
    if (tag === "nav") return "navigation";
    if (tag === "main") return "main";
    if (tag === "form") return "form";
    if (tag === "table") return "table";
    if (tag === "ul" || tag === "ol") return "list";
    if (tag === "li") return "listitem";
    if (tag === "iframe") return "iframe";
    if (el.isContentEditable && !el.closest("[contenteditable='false']"))
      return "textbox";
    return "";
  };

  const nameOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    const labelled = el.getAttribute("aria-labelledby");
    if (labelled) {
      const doc = el.ownerDocument || document;
      const parts = labelled.split(/\s+/).map((id) => {
        const n = doc.getElementById(id);
        return n ? n.innerText : "";
      }).filter(Boolean);
      if (parts.length) return parts.join(" ");
    }
    if (el.labels && el.labels.length) return el.labels[0].innerText;
    const ph = el.getAttribute("placeholder");
    if (ph) return ph;
    const title = el.getAttribute("title");
    if (title) return title;
    if (el.tagName === "INPUT" &&
        ["submit", "button", "reset"].includes((el.type || "").toLowerCase()))
      return el.value;
    if (el.tagName === "IMG") return el.alt || "";
    if (el.tagName === "IFRAME") return el.getAttribute("name") || el.src || "";
    return el.innerText || el.value || "";
  };

  const stateOf = (el) => {
    const st = [];
    if (el.disabled) st.push("disabled");
    if (el.checked) st.push("checked");
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") {
      const v = clean(el.value || "");
      st.push(v ? 'value="' + v.slice(0, 60) + '"' : "empty");
    }
    if (tag === "SELECT") {
      const opt = el.options && el.options[el.selectedIndex];
      if (opt) st.push("selected=" + clean(opt.textContent).slice(0, 60));
    }
    const expanded = el.getAttribute("aria-expanded");
    if (expanded) st.push("expanded=" + expanded);
    const required = el.getAttribute("aria-required") === "true" || el.required;
    if (required) st.push("required");
    return st.join(" ");
  };

  const nodes = [];
  let seq = 0;
  let truncated = false;
  const walk = (el, depth, domDepth) => {
    if (!el || nodes.length >= MAX_NODES) {
      if (nodes.length >= MAX_NODES) truncated = true;
      return;
    }
    if (domDepth > 160) return;
    if (el.nodeType !== 1) return;
    if (SKIP.has(el.tagName)) return;
    // <slot> is layout-less: traverse its assigned light-DOM nodes directly.
    if (el.tagName === "SLOT") {
      let assigned = [];
      try { assigned = el.assignedElements({flatten: true}); } catch (e) {}
      for (const child of assigned) walk(child, depth, domDepth + 1);
      return;
    }
    if (!visible(el)) return;
    const role = roleOf(el);
    let childDepth = depth;
    if (role) {
      const ref = "e" + (++seq);
      try { el.setAttribute("data-elwand-ref", ref); } catch (e) {}
      const item = {ref: ref, role: role, name: clean(nameOf(el)).slice(0, MAX_TEXT),
                    depth: depth};
      const st = stateOf(el);
      if (st) item.state = st;
      nodes.push(item);
      childDepth = depth + 1;
    } else {
      const direct = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent).join(" ");
      const text = clean(direct);
      if (text) {
        nodes.push({text: text.slice(0, MAX_TEXT), depth: depth});
        childDepth = depth + 1;
      }
    }
    let children = [];
    if (el.shadowRoot) {
      try { children = Array.from(el.shadowRoot.children); } catch (e) {}
    } else {
      try { children = Array.from(el.children || []); } catch (e) {}
    }
    if (el.tagName === "IFRAME") {
      try {
        const d = el.contentDocument;
        if (d && d.body) children.push(d.body);
      } catch (e) {}
    }
    for (const child of children) walk(child, childDepth, domDepth + 1);
  };

  if (document.body) walk(document.body, 0, 1);
  else if (document.documentElement) walk(document.documentElement, 0, 1);
  return {
    url: location.href,
    title: document.title || "",
    nodes: nodes,
    truncated: truncated,
  };
})()
"""


def snapshot_js(depth=6, max_nodes=400):
    script = _SNAPSHOT_JS.replace("__MAX_DEPTH__", str(int(depth)))
    script = script.replace("__MAX_NODES__", str(int(max_nodes)))
    return script.replace("__DEEP__", DEEP_JS)


def format_snapshot(data, header=True):
    """Render the snapshot result as compact indented text."""
    if not isinstance(data, dict):
        return "No snapshot available."
    lines = []
    if header:
        title = (data.get("title") or "").strip()
        url = data.get("url") or ""
        lines.append(f"Page: {url}" + (f"  ({title})" if title else ""))
    for node in data.get("nodes", []):
        indent = "  " * min(int(node.get("depth", 0)), 8)
        if "text" in node:
            lines.append(f"{indent}{node['text']}")
            continue
        line = f"{indent}{node.get('ref', '?')} {node.get('role', '?')}"
        name = node.get("name") or ""
        if name:
            line += f' "{name}"'
        state = node.get("state") or ""
        if state:
            line += f" [{state}]"
        lines.append(line)
    if data.get("truncated"):
        lines.append("[snapshot truncated]")
    return "\n".join(lines)


def find_in_snapshot(data, needle, limit=20, context=2):
    """Return matching snapshot lines with surrounding context."""
    if not isinstance(data, dict):
        return ""
    rendered = format_snapshot(data, header=False).splitlines()
    needle = (needle or "").strip().lower()
    if not needle:
        return ""
    hits = [i for i, line in enumerate(rendered) if needle in line.lower()]
    if not hits:
        return f'No matches for "{needle}".'
    out = []
    shown = 0
    for i in hits:
        if shown >= limit:
            out.append(f"... ({len(hits) - shown} more matches)")
            break
        start = max(0, i - context)
        end = min(len(rendered), i + context + 1)
        for line in rendered[start:end]:
            out.append(line)
        out.append("--")
        shown += 1
    return "\n".join(out)


def json_target(ref=None, selector=None, text=None):
    return json.dumps({"ref": ref or "", "selector": selector or "",
                       "text": text or ""})
