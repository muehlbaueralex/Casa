"""Shared pytest setup: mock mode, isolated state file."""

import os
import sys
import tempfile
from pathlib import Path

os.environ.setdefault(
    "STATE_FILE", str(Path(tempfile.mkdtemp()) / "state.json"))
os.environ.setdefault("MOCK_MODE", "1")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
