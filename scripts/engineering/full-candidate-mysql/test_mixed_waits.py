import unittest

from mixed_waits import classified_park, mysql_locks


class WaitAggregationTests(unittest.TestCase):
    def test_select_only_http_thread_waiting_inside_hikari_borrow(self):
        event = {
            "type": "jdk.ThreadPark",
            "values": {
                "eventThread": {"javaName": "http-nio-127.0.0.1-auto-1-exec-2"},
                "duration": "PT0.0034S",
                "startTime": "2026-12-14T08:00:00.0Z",
                "stackTrace": {"frames": [{"method": {"name": "borrow",
                    "type": {"name": "com/zaxxer/hikari/util/ConcurrentBag"}}}]},
            },
        }
        self.assertAlmostEqual(classified_park(event)[1], 3.4)
        event["values"]["eventThread"]["javaName"] = "pool-background"
        self.assertIsNone(classified_park(event))
        event["values"]["eventThread"]["javaName"] = "http-nio-1"
        event["values"]["stackTrace"] = None
        self.assertIsNone(classified_park(event))

    def test_innodb_counters_keep_semantic_order(self):
        class Synthetic:
            def sql(self, _statement):
                return "Innodb_row_lock_time\t278\nInnodb_row_lock_waits\t21"

        self.assertEqual(mysql_locks(Synthetic()), (21, 278))
