#!/usr/bin/env sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PY="${ELWAND_PYTHON:-}"
if [ -z "$PY" ]; then
  PIPX_PY="$HOME/.local/share/pipx/venvs/elwand/bin/python"
  if [ ! -x "$PIPX_PY" ] && [ -n "${SUDO_USER:-}" ]; then
    SUDO_HOME=$(getent passwd "$SUDO_USER" | cut -d: -f6 2>/dev/null || true)
    if [ -n "$SUDO_HOME" ]; then
      PIPX_PY="$SUDO_HOME/.local/share/pipx/venvs/elwand/bin/python"
    fi
  fi
  if [ -x "$PIPX_PY" ]; then
    PY="$PIPX_PY"
  fi
fi
if [ -z "$PY" ]; then
  PY=python3
fi
exec "$PY" "$DIR/session_server.py" "$@"
