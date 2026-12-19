"""Deterministic guards; mocked Docker here is not a MySQL acceptance run."""
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from contextlib import redirect_stdout
import zipfile

import check


class VersionGuards(unittest.TestCase):
    def test_requires_difference_in_packaged_assignment_implementation(self):
        entry = check.PREFIX + "com/noncore/assessment/service/impl/AssignmentServiceImpl.class"
        with tempfile.TemporaryDirectory() as tmp:
            current, earlier = (Path(tmp) / name for name in ("current.jar", "earlier.jar"))
            with zipfile.ZipFile(current, "w") as jar:
                jar.writestr(entry, b"current")
            with zipfile.ZipFile(earlier, "w") as jar:
                jar.writestr(entry, b"current")
                jar.writestr(check.PREFIX + "schema.sql", b"different ddl")
            with self.assertRaisesRegex(check.CheckError, "implementation bytecode"):
                check.distinct_implementation(current, earlier)
            with zipfile.ZipFile(earlier, "w") as jar:
                jar.writestr(entry, b"earlier")
            check.distinct_implementation(current, earlier)


class Preflight(unittest.TestCase):
    def artifact(self, root, *, omit=None, unsafe=False):
        jar = root / "candidate.jar"
        with zipfile.ZipFile(jar, "w") as z:
            for entry in check.REQUIRED_CLASSES:
                if entry != omit:
                    z.writestr(check.PREFIX + entry, "stand-in")
            z.writestr("BOOT-INF/lib/mysql-connector-j-8.jar", "stand-in")
            ddl = "\n".join(f"create table {check.DB}.{name} (id bigint);" for name in check.REQUIRED_TABLES)
            if unsafe:
                ddl += "\ndrop table users;"
            z.writestr(check.PREFIX + "schema.sql", ddl)
        return jar

    def test_pinned_artifact_and_missing_or_unsafe_contents(self):
        with tempfile.TemporaryDirectory() as t, redirect_stdout(io.StringIO()):
            root = Path(t)
            valid = self.artifact(root)
            self.assertEqual(check.preflight(valid, check.digest(valid))[1], len(check.REQUIRED_TABLES))
            with self.assertRaisesRegex(check.CheckError, "SHA-256 mismatch"):
                check.preflight(valid, "0" * 64)
            partial = self.artifact(root, omit=check.REQUIRED_CLASSES[1])
            with self.assertRaisesRegex(check.CheckError, "Not a complete candidate"):
                check.preflight(partial, check.digest(partial))
            unsafe = self.artifact(root, unsafe=True)
            with self.assertRaisesRegex(check.CheckError, "Unexpected statement"):
                check.preflight(unsafe, check.digest(unsafe))


class DockerGuards(unittest.TestCase):
    def scoped(self, root):
        with patch.object(check.shutil, "which", return_value="/usr/bin/docker"):
            return check.DisposableMySql(root, "sha256:" + "a" * 64)

    def test_create_checks_label_and_binds_loopback_without_pull(self):
        with tempfile.TemporaryDirectory() as t:
            m = self.scoped(Path(t))
            cid = "d" * 64
            with patch.object(m, "docker", side_effect=[m.image, cid, m.tag, cid, "127.0.0.1:34060"]) as call:
                self.assertEqual(m.create(), 34060)
            self.assertEqual(m.cli[1:], ["--host", "unix:///var/run/docker.sock"])
            creation = call.call_args_list[1].args
            self.assertIn("--pull=never", creation)
            self.assertIn("127.0.0.1::3306", creation)
            self.assertNotIn(m.app_pass, creation)
            self.assertEqual(call.call_args_list[3].args, ("start", cid))

    def test_no_start_sql_or_cleanup_without_matching_owner(self):
        with tempfile.TemporaryDirectory() as t:
            cid = "d" * 64
            m = self.scoped(Path(t))
            with patch.object(m, "docker", side_effect=[m.image, cid, "wrong-owner"]) as call:
                with self.assertRaisesRegex(check.CheckError, "ownership"):
                    m.create()
                self.assertEqual([c.args[0] for c in call.call_args_list], ["image", "create", "inspect"])
            with patch.object(m, "docker", return_value="wrong-owner") as call:
                with self.assertRaisesRegex(check.CheckError, "ownership"):
                    m.sql(b"SELECT 1")
                self.assertEqual([c.args[0] for c in call.call_args_list], ["inspect"])
            with patch.object(m, "docker", return_value="wrong-owner") as call:
                with self.assertRaisesRegex(check.CheckError, "ownership"):
                    m.close()
                self.assertEqual([c.args[0] for c in call.call_args_list], ["inspect"])

    def test_refuses_external_listener_and_nonempty_or_wrong_version(self):
        with tempfile.TemporaryDirectory() as t:
            m = self.scoped(Path(t))
            cid = "d" * 64
            with patch.object(m, "docker", side_effect=[m.image, cid, m.tag, cid, "0.0.0.0:34060"]):
                with self.assertRaisesRegex(check.CheckError, "exclusive loopback"):
                    m.create()
            for meta in ("8.4.13\tMySQL Community Server\tstudent_assessment_system\t1",
                         "11.3\tMariaDB Server\tstudent_assessment_system\t0"):
                with patch.object(m, "sql", return_value=meta) as call:
                    with self.assertRaisesRegex(check.CheckError, "fresh MySQL 8.4"):
                        check.initialize(m, b"never executed", 45)
                    self.assertEqual(call.call_count, 1)

    def test_sql_errors_report_location_without_echoing_literals(self):
        e = check.command_error("exec", 1, b"ERROR 1064 (42000) at line 73: synthetic-private-value")
        self.assertEqual(str(e), "MySQL SQL error 1064 (SQLSTATE 42000, input line 73).")
        self.assertNotIn("private-value", str(e))
        other = check.command_error("exec", 1, b"daemon error with synthetic-private-value")
        self.assertEqual(str(other), "Local Docker exec failed (exit 1).")

    def test_does_not_inherit_provider_or_database_environment(self):
        with patch.dict(check.os.environ, {"DOCKER_HOST": "tcp://nonlocal.invalid", "SPRING_PROFILES_ACTIVE": "prod",
                                        "VOLCENGINE_ARK_API_KEY": "not-a-real-key"}, clear=False):
            env = check.clean_environment(Path("/tmp"))
        self.assertEqual(set(env), {"HOME", "PATH", "LANG", "TZ"})


class RestoreGuards(unittest.TestCase):
    def test_attachment_manifest_detects_changes_and_does_not_follow_links(self):
        with tempfile.TemporaryDirectory() as p:
            root = Path(p)
            with self.assertRaisesRegex(check.CheckError, "No synthetic attachment"):
                check.attachment_manifest(root)
            (root / "one.txt").write_text("fixture")
            first = check.attachment_manifest(root)
            (root / "one.txt").write_text("changed")
            self.assertNotEqual(first, check.attachment_manifest(root))
            (root / "link.txt").symlink_to("one.txt")
            with self.assertRaisesRegex(check.CheckError, "Unexpected file type"):
                check.attachment_manifest(root)

    def test_restore_requires_distinct_server_before_import(self):
        with tempfile.TemporaryDirectory() as t, redirect_stdout(io.StringIO()):
            root = Path(t)
            (root / "uploads").mkdir()
            (root / "uploads" / "one.txt").write_text("fixture")
            uuid = "b" * 36
            source = Mock()
            source.sql.return_value = uuid
            source.dump.return_value = b"fixture database snapshot"
            target = Mock()
            target.sql.return_value = uuid
            with patch.object(check, "DisposableMySql", return_value=target), patch.object(check, "wait_empty"):
                with self.assertRaisesRegex(check.CheckError, "not an independent MySQL server"):
                    check.after_restore("java", root, {}, [], "unused", source, {}, 45)
            source.close.assert_called_once_with()
            target.sql.assert_called_once_with(b"SELECT @@server_uuid;")
            target.close.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
