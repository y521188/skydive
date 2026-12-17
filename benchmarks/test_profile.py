import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import paired


class ProfileTests(unittest.TestCase):
    def test_edge_variants_keep_model_and_prompt_settings_identical(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(paired, "ROOT", Path(tmp)), \
                patch.object(paired, "HOME", Path(tmp)), patch.object(paired.subprocess, "Popen") as start, \
                patch.object(paired, "collect", return_value={"status": "mock"}):
            exe = Path("test.exe")
            start.return_value.poll.return_value = 0
            for variant in ("cold", "warm"):
                paired.run(exe, "visible", "batch", 1, edge=variant)
                config = json.loads(Path(start.call_args.args[0][5]).read_text(encoding="utf8"))
                self.assertEqual(config[3]["config"]["reasoningEffort"], "low")
                self.assertEqual(config[4]["insert"][0]["config"]["prewarm"], variant == "warm")
                with self.assertRaises(FileExistsError):
                    paired.run(exe, "visible", "batch", 1, edge=variant)
            self.assertEqual(start.call_count, 2)
            paired.run(exe, "visible", "batch", 1)
            self.assertNotIn("reasoningEffort", Path(start.call_args.args[0][5]).read_text(encoding="utf8"))
