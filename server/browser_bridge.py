"""Shared browser bridge used by the user Browser tool and the Agent browser tool.

Both entry points resolve the same BrowserEngine singleton, which owns one
persistent Chromium process/profile and CDP session. The user can attach to the
page the Agent is driving, navigate it manually, and the Agent can continue on
the same live session.
"""
from __future__ import annotations


def normalize_browser_url(target: str) -> str:
    raw = str(target or "").strip()
    if not raw:
        return ""
    if raw.startswith(("http://", "https://", "file://")):
        return raw
    return f"https://{raw}"


def run_shared_browser_session(state, target: str, emit) -> None:
    """Open/attach the shared browser and keep the tool job attached while alive."""
    from src.llm import cookies_tool
    from src.tools.browser import get_engine

    engine = get_engine()

    def listener(action, detail="", url=None):
        parts = [str(action or "").strip()]
        if detail:
            parts.append(str(detail).strip())
        if url and str(url) not in parts:
            parts.append(str(url).strip())
        text = " · ".join(part for part in parts if part)
        if text:
            emit(text)

    engine.add_activity_listener(listener)
    try:
        engine._ensure()
        url = normalize_browser_url(target)
        if url:
            try:
                cookies_tool.browser_sync_before_navigation(
                    cookies_tool._session_dir(), url, engine
                )
            except Exception:
                pass
            result = engine.goto(url)
            try:
                cookies_tool.browser_import_after_navigation(
                    cookies_tool._session_dir(), url, engine
                )
            except Exception:
                pass
        else:
            result = engine.status()
        if result:
            emit(str(result))
        emit(
            "Shared browser open. Navigate manually in the window; the Agent "
            "uses this same browser, profile, cookies and live session."
        )
        while engine._alive() and not state.stop_event.wait(0.5):
            pass
        if state.stop_event.is_set():
            emit("Browser tool detached. The shared browser remains open for the Agent.")
        else:
            emit("Shared browser closed.")
    finally:
        engine.remove_activity_listener(listener)
