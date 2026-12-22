"""Resolve bundled application resources in dev and frozen builds."""

from __future__ import annotations

import os
import sys
from pathlib import Path


def resource_root() -> Path:
    override = os.environ.get("ELWAND_RESOURCE_ROOT", "").strip()
    if override:
        return Path(override).resolve()
    if getattr(sys, "frozen", False):
        bundle_dir = getattr(sys, "_MEIPASS", "")
        if bundle_dir:
            return Path(bundle_dir).resolve()
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent
