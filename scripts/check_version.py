"""Version must agree everywhere, changelogs must be identical."""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def grab(path, pattern):
    match = re.search(pattern, (ROOT / path).read_text(), re.MULTILINE)
    return match.group(1) if match else None


versions = {
    "casa/config.yaml": grab("casa/config.yaml", r'^version:\s*"?([^"\n]+)"?'),
    "casa/pyproject.toml": grab("casa/pyproject.toml", r'^version = "([^"]+)"'),
    "casa/Dockerfile": grab("casa/Dockerfile", r'io\.hass\.version="([^"]+)"'),
    "casa/frontend/package.json": grab(
        "casa/frontend/package.json", r'"version": "([^"]+)"'
    ),
    "CHANGELOG.md": grab("CHANGELOG.md", r"^## ([0-9.]+)"),
    "casa/CHANGELOG.md": grab("casa/CHANGELOG.md", r"^## ([0-9.]+)"),
}
unique = set(versions.values())
ok = len(unique) == 1 and None not in unique
if (ROOT / "CHANGELOG.md").read_text() != (ROOT / "casa/CHANGELOG.md").read_text():
    print("CHANGELOG.md and casa/CHANGELOG.md differ")
    ok = False
for path, version in versions.items():
    print(f"{path}: {version}")
sys.exit(0 if ok else 1)
