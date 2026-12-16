from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from check_docs import problems, REQUIRED, REVIEWER, ROOT, ROOT_DOCS


class DocumentTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name in REQUIRED | ROOT_DOCS | {REVIEWER, "LICENSE"}:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((ROOT / name).read_bytes())

    def test_valid_map(self):
        self.assertEqual(list(problems(self.root)), [])

    def test_extra_document(self):
        (self.root / "PLAN.MD").touch()
        self.assertIn("Unexpected root document: PLAN.MD", problems(self.root))

    def test_broken_and_external_links(self):
        (self.root / "README.md").write_text(
            "[bad](missing.md) [external](https://example.org) [escape](../a.md)",
            encoding="utf-8",
        )
        self.assertEqual(len(list(problems(self.root))), 2)

    def test_missing_reviewer(self):
        (self.root / REVIEWER).unlink()
        self.assertIn(f"Missing: {REVIEWER}", problems(self.root))
