import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

import profile_attachment_overlap as profile


def export(body, uid=31001):
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w") as archive:
        archive.writestr("meta.json", json.dumps({"studentId": uid, "assignmentId": 2411, "submissionId": 81}))
        archive.writestr("submission.txt", profile.mixed.CONTENT)
        archive.writestr("files/answer.txt", body)
    return result.getvalue()


class AttachmentOverlapTest(unittest.TestCase):
    def test_distinct_payloads_even_with_same_filename(self):
        for kib in (256, 1024):
            body = profile.specimen(2411, 31001, kib)
            self.assertEqual(len(body), 1024 * kib)
            self.assertEqual(body, profile.specimen(2411, 31001, kib))
            self.assertNotEqual(body, profile.specimen(2411, 31002, kib))
            self.assertNotEqual(body, profile.specimen(2421, 31001, kib))

    def test_http_path_and_zip(self):
        body = b"synthetic"
        form = profile.multipart(2411, body)
        upload = {"id": 17, "relatedId": 2411}
        submission = {"id": 81, "studentId": 31001, "assignmentId": 2411, "status": "submitted",
                      "submissionCount": 1, "content": profile.mixed.CONTENT}
        replies = [json.dumps({"code": 200, "data": data}).encode() for data in (upload, submission)]
        with patch.object(profile.journey, "call", side_effect=[(200, x) for x in (*replies, body, export(body))]) as call:
            key, intervals = profile.exercise(31001, 2411, "student", "teacher", body, form)
        self.assertEqual(key, (31001, 81, 17))
        self.assertEqual(tuple(intervals), profile.STAGES)
        self.assertEqual([row.args[:2] for row in call.call_args_list], [
            ("/files/upload", "student"), ("/assignments/2411/submit", "student"),
            ("/files/17/download", "teacher"), ("/submissions/81/export", "teacher")])
        self.assertIn(b'filename="answer.txt"', form)
        self.assertEqual(call.call_args_list[1].args[2]["fileIds"], [17])
        for wrong in (export(body, uid=31002), export(b"other")):
            with self.assertRaises(profile.check.CheckError):
                profile.verify_zip(wrong, 31001, 2411, 81, body)

    def test_rejected_upload_does_not_submit(self):
        with patch.object(profile.journey, "call", return_value=(200, b'{"code":400}')) as call:
            with self.assertRaises(profile.check.CheckError):
                profile.exercise(31001, 2411, "student", "teacher", b"sample", b"form")
        self.assertEqual(call.call_count, 1)

    def test_disk_and_associations(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            body = b"fixture"
            path = root / "stored.txt"
            path.write_bytes(body)
            expected = {(31001, 81, 17): (2411, len(body), hashlib.sha256(body).hexdigest())}
            row = f"31001\t81\t17\t{path}\t7\t2411"
            db = Mock()
            db.sql.side_effect = [row, "1"]
            profile.verify_storage(db, root, expected)
            for wrong in (row.replace("31001", "31002"), row.replace("2411", "2421"), ""):
                db.sql.side_effect = [wrong, "1"]
                with self.assertRaises(profile.check.CheckError):
                    profile.verify_storage(db, root, expected)
            path.write_bytes(b"changed")
            db.sql.side_effect = [row, "1"]
            with self.assertRaises(profile.check.CheckError):
                profile.verify_storage(db, root, expected)

    def test_only_actual_overlap_is_counted(self):
        def spans(first):
            return {name: ((first+i)*1000000, (first+i+1)*1000000)
                    for i, name in enumerate(profile.STAGES)}
        separated = profile.timing([spans(0), spans(4)])
        self.assertEqual(separated["teacher_calls_overlapping_student_calls"], 0)
        self.assertEqual(separated["peak_client_inflight"], 1)
        self.assertEqual(separated["phase_ms_p50_p95_p99"]["upload"], [1, 1, 1])
        concurrent = profile.timing([spans(0), spans(2), spans(2)])
        self.assertEqual(concurrent["teacher_calls_overlapping_student_calls"], 2)
        self.assertEqual(concurrent["peak_client_inflight"], 3)
