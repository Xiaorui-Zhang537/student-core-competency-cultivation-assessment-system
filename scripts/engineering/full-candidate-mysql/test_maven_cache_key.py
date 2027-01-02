"""The cache is optional, but a partial or machine-local identity is never usable."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).with_name("maven-cache-key.sh").resolve()


class CacheIdentity(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.maven = self.root / 'dist'
        for p in ('bin/mvn', 'bin/m2.conf', 'boot/plexus-classworlds-a.jar',
                  'lib/maven-core-a.jar', 'lib/ext/extra.jar'):
            self.put(self.maven / p)
        (self.maven / 'bin/mvn').chmod(0o755)
        for p in ('app/backend/pom.xml', 'old/backend/pom.xml', 'app/backend/.mvn/maven.config',
                  'old/backend/.mvn/extensions.xml', 'jdk/release'):
            self.put(self.root / p)
        self.env = dict(os.environ, PATH=f"{self.maven}/bin:/usr/bin:/bin",
                        JAVA_HOME=str(self.root / 'jdk'), ImageOS='ubuntu24',
                        ImageVersion='image-a', RUNNER_ARCH='X64', RUNNER_OS='Linux')

    @staticmethod
    def put(p):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b'fixture')

    def run_key(self, **overrides):
        return subprocess.run(['bash', SCRIPT], cwd=self.root, env=self.env | overrides,
                              capture_output=True, text=True, check=False)

    def key(self, **overrides):
        result = self.run_key(**overrides)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout, r'^stucore-road-maven-v2-[a-f0-9]{64}-exact\n$')
        self.assertRegex(result.stderr, r'^runner=[a-f0-9]{64} jdk=[a-f0-9]{64} maven=[a-f0-9]{64} sources=[a-f0-9]{64}\n$')
        return result.stdout

    def test_volatile_host_details_not_inputs(self):
        initial = self.key()
        moved = self.maven.rename(self.root / 'different-install')
        alias = self.root / 'alternatives'
        alias.mkdir()
        (alias / 'mvn').symlink_to(moved / 'bin/mvn')
        self.put(self.root / 'app/backend/target/build.log')
        self.assertEqual(initial, self.key(PATH=f"{alias}:/usr/bin:/bin",
                                           LANG='C', HOME=str(self.root / 'new-home')))

    def test_each_stable_input_invalidates(self):
        initial = self.key()
        for p in ('app/backend/pom.xml', 'old/backend/pom.xml', 'jdk/release',
                  'app/backend/.mvn/maven.config', 'old/backend/.mvn/extensions.xml',
                  'dist/bin/m2.conf', 'dist/bin/mvn', 'dist/boot/plexus-classworlds-a.jar',
                  'dist/lib/maven-core-a.jar', 'dist/lib/ext/extra.jar'):
            with self.subTest(path=p):
                f = self.root / p
                before = f.read_bytes()
                f.write_bytes(before + b'changed')
                self.assertNotEqual(initial, self.key())
                f.write_bytes(before)
        for k in ('RUNNER_ARCH', 'ImageVersion', 'ImageOS', 'RUNNER_OS'):
            with self.subTest(field=k):
                self.assertNotEqual(initial, self.key(**{k: 'different'}))

    def test_unknown_identity_emits_no_key(self):
        missing_image = self.run_key(ImageVersion='')
        self.assertNotEqual(0, missing_image.returncode)
        self.assertFalse(missing_image.stdout)
        (self.maven / 'lib/maven-core-a.jar').unlink()
        missing_core = self.run_key()
        self.assertNotEqual(0, missing_core.returncode)
        self.assertFalse(missing_core.stdout)


if __name__ == '__main__':
    unittest.main()
