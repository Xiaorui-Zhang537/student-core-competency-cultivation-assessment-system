"""固定合成夹具、独立收据和本地取回演练；绝不执行演练产物。"""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

VERIFIER = Path(__file__).resolve().with_name("verify_tested_artifacts.py")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def produce(root, receipts, run):
    jar = b"inert fixture (not a Java archive)\0\r\n"
    files = {"index.html": b"synthetic\r\n", "assets/sample.bin": run.encode("ascii") + b"\0\xff"}
    root.mkdir()
    (root / "app.jar").write_bytes(jar)
    for name, data in files.items():
        path = root / "dist" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    # Independent fixture writer for these two plain ASCII paths, not the verifier's code.
    manifest = b"".join(f"{sha(files[n])}  ./{n}\n".encode("ascii") for n in sorted(files))
    (root / "frontend.sha256").write_bytes(manifest)
    (root / "unrelated-build-note.txt").write_text("synthetic; do not retain", encoding="utf-8")
    (receipts / (run + ".json")).write_text(json.dumps({
        "run": run, "jar": sha(jar), "manifest": sha(manifest), "count": len(files)
    }), encoding="ascii")


def copy_payload(source, dest):
    dest.mkdir()
    for name in ("app.jar", "frontend.sha256"):
        shutil.copyfile(source / name, dest / name)
    shutil.copytree(source / "dist", dest / "dist", copy_function=shutil.copyfile)


def verify(retrieved, receipt):
    r = json.loads(receipt.read_text(encoding="ascii"))
    return subprocess.run([
        sys.executable, "-B", str(VERIFIER), "--jar", "app.jar", "--dist", "dist",
        "--manifest", "frontend.sha256", "--jar-sha256", r["jar"],
        "--frontend-manifest-sha256", r["manifest"], "--frontend-files", str(r["count"]),
    ], cwd=retrieved, capture_output=True, text=True, check=False)


class OfflineHandoff(unittest.TestCase):
    def test_retrieve_then_verify_against_separate_receipt(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            receipts, retained = root / "receipts", root / "retained"
            receipts.mkdir()
            retained.mkdir()
            with tempfile.TemporaryDirectory(dir=root) as build:
                for run in ("synthetic-A", "synthetic-B"):
                    source = Path(build) / run
                    produce(source, receipts, run)
                    copy_payload(source, retained / run)
            # Producer directory is gone. Expectation comes only from run A's separate receipt.
            receipt = receipts / "synthetic-A.json"
            retrieved = root / "retrieved-A"
            copy_payload(retained / "synthetic-A", retrieved)
            expected = {"app.jar", "frontend.sha256", "dist/index.html", "dist/assets/sample.bin"}
            for stage in (retained / "synthetic-A", retrieved):
                self.assertEqual({p.relative_to(stage).as_posix() for p in stage.rglob("*")
                                  if p.is_file()}, expected)
            good = verify(retrieved, receipt)
            self.assertEqual(good.returncode, 0, good.stdout + good.stderr)
            # Same layout/count and JAR, but run B's dist AND matching saved manifest.
            wrong = root / "retrieved-B"
            copy_payload(retained / "synthetic-B", wrong)
            mixed = verify(wrong, receipt)
            self.assertEqual(mixed.returncode, 1, mixed.stdout + mixed.stderr)
            for label in ("frontend_manifest_sha256", "saved_manifest_sha256"):
                self.assertIn(label + ": MISMATCH", mixed.stdout)
            for label in ("jar_sha256", "frontend_files"):
                self.assertIn(label + ": OK", mixed.stdout)


if __name__ == "__main__":
    unittest.main()
