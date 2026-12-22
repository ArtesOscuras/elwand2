#!/usr/bin/env sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PY="${PYTHON:-python3}"
"$PY" -m venv "$DIR/.venv-proxy"
"$DIR/.venv-proxy/bin/pip" install --upgrade pip
"$DIR/.venv-proxy/bin/pip" install -r "$DIR/proxy/requirements.txt"
