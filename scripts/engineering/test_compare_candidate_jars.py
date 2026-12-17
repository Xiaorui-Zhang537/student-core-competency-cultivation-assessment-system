from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import unittest
import struct
from compare_candidate_jars import compare

def make(path, records, when, extra=b""):
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as z:
        for key, value in records:
            zi = ZipInfo(key, (2026, 12, 16, 14, 0, when))
            zi.extra = extra
            z.writestr(zi, value, compress_type=ZIP_DEFLATED)

class TestComparator(unittest.TestCase):
    def pair(self, right_records, right_date=6, extra=b"", left_extra=b""):
        with TemporaryDirectory() as directory:
            a, b = (Path(directory) / name for name in ("a.jar", "b.jar"))
            make(a, [("X.class", b"1"), ("r.txt", b"2")], 2, left_extra)
            make(b, right_records, right_date, extra)
            return compare(a, b)
    def test_timestamps_only_masked(self):
        r = self.pair([("X.class", b"1"), ("r.txt", b"2")])
        self.assertNotEqual(r["left"]["sha256"], r["right"]["sha256"])
        self.assertEqual(r["left"]["dos_time_only_masked_sha256"], r["right"]["dos_time_only_masked_sha256"])
        self.assertEqual(r["changed_count"]["dos_datetime"], 2)
    def test_payload_preserved(self):
        r = self.pair([("X.class", b"x"), ("r.txt", b"2")])
        self.assertEqual(r["changed_payloads"], ["X.class"])
        self.assertNotEqual(r["left"]["dos_time_only_masked_sha256"], r["right"]["dos_time_only_masked_sha256"])
        self.assertNotEqual(r["left"]["known_mtimes_masked_sha256"], r["right"]["known_mtimes_masked_sha256"])
    def test_order_preserved(self):
        r = self.pair([("r.txt", b"2"), ("X.class", b"1")])
        self.assertFalse(r["entry_order_equal"])
        self.assertNotEqual(r["left"]["dos_time_only_masked_sha256"], r["right"]["dos_time_only_masked_sha256"])
        self.assertNotEqual(r["left"]["known_mtimes_masked_sha256"], r["right"]["known_mtimes_masked_sha256"])
    def test_extra_preserved(self):
        r = self.pair([("X.class", b"1"), ("r.txt", b"2")], extra=b"\xef\xbe\x01\x00x")
        self.assertEqual(r["changed_count"]["central_extra"], 2)
        self.assertNotEqual(r["left"]["dos_time_only_masked_sha256"], r["right"]["dos_time_only_masked_sha256"])

    def test_only_recognised_extended_mtimes_masked(self):
        def extras(mtime, atime):
            ut = struct.pack("<HHBI", 0x5455, 5, 1, mtime)
            ntfs = struct.pack("<HHIHHQQQ", 0x000A, 32, 0, 1, 24, mtime, atime, 655)
            return ut + ntfs
        records = [("X.class", b"1"), ("r.txt", b"2")]
        for right_atime, equal in [(53, True), (54, False)]:
            r = self.pair(records, extra=extras(10, right_atime), left_extra=extras(7,53))
            self.assertNotEqual(r["left"]["dos_time_only_masked_sha256"], r["right"]["dos_time_only_masked_sha256"])
            self.assertEqual(r["left"]["known_mtimes_masked_sha256"] == r["right"]["known_mtimes_masked_sha256"], equal)

if __name__ == "__main__": unittest.main()
