import importlib.util
import os
import pathlib
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("check_start_size", os.path.join(HERE, "check-start-size.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

HTML = '<script type="module" crossorigin src="./assets/index-a.js"></script><link rel="stylesheet" href="./assets/index-a.css">'


class CheckStartSize(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="start-size-")
        self.addCleanup(folder.cleanup)
        self.dist = pathlib.Path(folder.name)
        self.write("index.html", HTML)
        self.write("assets/index-a.css", "c" * 1024)

    def write(self, name, text):
        path = self.dist / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_the_main_chunk_its_static_imports_and_the_style_count(self):
        self.write("assets/index-a.js", 'import"./one-b.js";import{x}from"./two-c.js";' + "m" * 1024)
        self.write("assets/one-b.js", 'import"./two-c.js";' + "o" * 1024)
        self.write("assets/two-c.js", "t" * 1024)
        self.assertEqual(
            [p.name for p in mod.start_files(self.dist)], ["index-a.js", "one-b.js", "two-c.js", "index-a.css"]
        )
        self.assertTrue(mod.check(self.dist, 5)[0])
        ok, message = mod.check(self.dist, 4)
        self.assertFalse(ok)
        self.assertIn("over budget", message)

    def test_a_chunk_that_comes_on_demand_does_not_count(self):
        self.write("assets/index-a.js", 'const load=()=>import("./later-d.js");')
        self.write("assets/later-d.js", "smartquotes" + "l" * 50 * 1024)
        ok, message = mod.check(self.dist, 2)
        self.assertTrue(ok, message)

    def test_the_markdown_reader_in_the_start_is_refused_whatever_the_room(self):
        self.write("assets/index-a.js", 'import"./kit-e.js";')
        self.write("assets/kit-e.js", 'const rules=["smartquotes"];')
        ok, message = mod.check(self.dist, 1000)
        self.assertFalse(ok)
        self.assertIn("kit-e.js", message)

    def test_nothing_to_measure_is_an_error_not_a_small_start(self):
        self.assertFalse(mod.check(self.dist / "missing", 100)[0])
        self.write("index.html", "<p>no script</p>")
        self.assertFalse(mod.check(self.dist, 100)[0])
        self.write("index.html", HTML)  # names a script that is not there
        self.assertFalse(mod.check(self.dist, 100)[0])


if __name__ == "__main__":
    unittest.main()
