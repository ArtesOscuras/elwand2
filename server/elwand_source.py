"""Resolve the Elwand engine source tree used by the bridge.

The UI runs against a vendored snapshot in ``vendor/elwand``. Keeping the
engine next to the UI lets us extract headless services from the copy without
touching the upstream checkout, which stays read-only as the source of truth.
Set ``ELWAND_SOURCE`` to override the snapshot.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from runtime_paths import resource_root

ROOT = resource_root()
VENDOR = ROOT / "vendor" / "elwand"
UPSTREAM = ROOT.parent / "elwand"

SOURCE = Path(
    os.environ.get("ELWAND_SOURCE")
    or (VENDOR if (VENDOR / "src").is_dir() else UPSTREAM)
).resolve()

if str(SOURCE) not in sys.path:
    sys.path.insert(0, str(SOURCE))
