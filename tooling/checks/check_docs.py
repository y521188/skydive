"""Validate the project map using Python 3.11+ and only the standard library."""

from pathlib import Path
import re
import sys
import tomllib
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[2]
ROOT_DOCS = {"README.md", "AGENTS.md"}
REQUIRED = {
    "docs/architecture/overview.md",
    "docs/development/workflow.md",
    "docs/development/coding.md",
    "docs/development/testing.md",
    "docs/roadmap/roadmap.md",
    ".github/pull_request_template.md",
}
REVIEWER = ".codex/agents/acceptance_reviewer.toml"


def problems(root: Path):
    """Check navigation and simple inline Markdown links, without network access."""
    root = root.resolve()
    for path in root.iterdir():
        if path.is_file() and path.suffix.lower() in {".md", ".markdown", ".mdx"}:
            if path.name not in ROOT_DOCS:
                yield f"Unexpected root document: {path.name}"

    for name in sorted(ROOT_DOCS | REQUIRED):
        if not (root / name).is_file():
            yield f"Missing: {name}"

    config = root / REVIEWER
    if not config.is_file():
        yield f"Missing: {REVIEWER}"
    else:
        with config.open("rb") as stream:
            role = tomllib.load(stream)
        if role.get("name") != "acceptance_reviewer":
            yield "Unexpected reviewer name"
        for field in ("description", "developer_instructions"):
            if not role.get(field):
                yield f"Reviewer missing {field}"
        for field in ("model", "model_reasoning_effort"):
            if field in role and (not isinstance(role[field], str) or not role[field].strip()):
                yield f"Invalid reviewer option: {field}"

    pages = [root / name for name in ROOT_DOCS]
    pages.extend((root / "docs").rglob("*.md"))
    pages.append(root / ".github/pull_request_template.md")
    for page in sorted(pages):
        if not page.is_file():
            continue
        for number, line in enumerate(page.read_text(encoding="utf-8").splitlines(), 1):
            for destination in re.findall(r"\]\(([^()\s]+)\)", line):
                url = urlsplit(destination)
                if url.scheme or url.netloc or not url.path:
                    continue
                target = (page.parent / unquote(url.path)).resolve()
                if not target.is_relative_to(root) or not target.is_file():
                    yield f"{page.relative_to(root)}:{number}: bad link {destination}"


if __name__ == "__main__":
    errors = list(problems(ROOT))
    if errors:
        print(*errors, sep="\n", file=sys.stderr)
        sys.exit(1)
    print("OK: project documents, local file links and reviewer configuration")
