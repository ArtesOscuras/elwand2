"""Frozen entry point for the mitmdump traffic recorder."""

from __future__ import annotations

import sys

from mitmproxy.tools.main import mitmdump


if __name__ == "__main__":
    sys.argv[0] = "mitmdump"
    mitmdump()
