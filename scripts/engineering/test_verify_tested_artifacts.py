import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("verify_tested_artifacts.py")
# 固定 GNU sha256sum 输出；不是从被测脚本计算的期望值。
JAR = "8a05fcaf397aee5fac78716ecb3bdab29db5bf0229a1dad2e47477dfb9bf1a4f"
FRONT = "62edb1e7eae6a155f6ceac21235bb48ee4137231ae5d41848c1309767c0aeb26"
MANIFEST = (
    "f44e64e75f3948e9f73f8dfa94721c4ce8cbb4f265c4790c702b2d41cfbf2753  ./a-1\n"
    "b6a98d9ce9a2d9149288fa3df42d377c3e42737afdcdaf714e33c0a100b51060  ./a/b.txt\n"
    "26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092  ./图.png\n"
).encode("utf-8")


class VerificationCLI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.jar = self.base / "fixture.jar"
        self.jar.write_bytes(b"synthetic jar bytes\n")  # 非可执行 JAR
        self.dist = self.base / "dist"
        (self.dist / "a").mkdir(parents=True)
        (self.dist / "a/b.txt").write_bytes(b"alpha\n")
        (self.dist / "a-1").write_bytes(b"beta")
        (self.dist / "图.png").write_bytes(bytes([0, 1, 255]))

    def cli(self, expected_code, *extra):
        r = subprocess.run([sys.executable, str(SCRIPT), "--jar", str(self.jar),
                            "--dist", str(self.dist), "--jar-sha256", JAR,
                            "--frontend-manifest-sha256", FRONT, "--frontend-files", "3",
                            *extra], capture_output=True, text=True)
        self.assertEqual(r.returncode, expected_code, r.stderr + r.stdout)
        return r.stdout

    def test_match(self):
        self.assertIn("frontend_files: OK (3)", self.cli(0))

    def test_retained_manifest(self):
        m = self.base / "frontend.sha256"
        m.write_bytes(MANIFEST)
        self.assertIn("saved_manifest_sha256: OK", self.cli(0, "--manifest", str(m)))
        m.write_bytes(MANIFEST + b"\n")
        self.assertIn("saved_manifest_sha256: MISMATCH", self.cli(1, "--manifest", str(m)))

    @unittest.skipUnless(os.name == "posix", "GNU/Linux 文件名")
    def test_gnu_escaped_names(self):
        for name, data in [("line\nbreak", b"LF"), ("back\\slash", b"BS"), ("carriage\rreturn", b"CR")]:
            (self.dist / name).write_bytes(data)
        self.cli(0, "--frontend-files", "6", "--frontend-manifest-sha256",
                 "b7c03fb7683e073bbb0de2fc9aff10f21b643d1fd40cf9edf071aa295150c259")

    def test_different_jar(self):
        self.jar.write_bytes(b"other")
        self.assertIn("jar_sha256: MISMATCH", self.cli(1))

    def test_changed_file(self):
        (self.dist / "a-1").write_bytes(b"other")
        self.assertIn("frontend_manifest_sha256: MISMATCH", self.cli(1))

    def test_renamed_file(self):
        (self.dist / "a-1").rename(self.dist / "another")
        self.assertIn("frontend_manifest_sha256: MISMATCH", self.cli(1))

    def test_missing_file(self):
        (self.dist / "a-1").unlink()
        self.assertIn("frontend_files: MISMATCH (2)", self.cli(1))

    def test_extra_file(self):
        (self.dist / ".extra").touch()
        self.assertIn("frontend_files: MISMATCH (4)", self.cli(1))

    def test_missing_input(self):
        self.jar.unlink()
        self.cli(2)

    def test_nonregular_inputs(self):
        (self.dist / "linked-directory").symlink_to(self.dist / "a", target_is_directory=True)
        self.cli(2)

    def test_bad_expectations(self):
        self.cli(2, "--jar-sha256", "not-a-digest")
        self.cli(2, "--frontend-files", "0")


if __name__ == "__main__":
    unittest.main()
