import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from service import ApiError, ExportService, MAX_BYTES, export_arguments, job_manifest, owner_key


class FakeKube:
    def __init__(self):
        self.objects = {}
        self.posts = 0
        self.lose_ack = False

    def request(self, method, resource, name="", value=None, missing_ok=False):
        if method == "GET":
            return copy.deepcopy(self.objects.get((resource, name)))
        if method == "DELETE":
            self.objects.pop((resource, name), None)
            return {}
        key = (resource, value["metadata"]["name"])
        self.objects[key] = copy.deepcopy(value)
        self.objects[key]["metadata"]["resourceVersion"] = "1"
        if resource == "jobs":
            self.posts += 1
            if self.lose_ack:
                raise ApiError(503, "unavailable")
        return self.objects[key]


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.kube = FakeKube()
        self.service = ExportService(":memory:", self.kube)
        self.owner = owner_key("viewer-a")
        self.service.put_connection(self.owner, "fake-bot-credential")
        self.args = {"requestId": "00000000-0000-4000-8000-000000000001",
                     "channelId": "123", "after": "2026-01-01", "before": "2026-01-16"}

    def batches(self):
        return self.service.report(self.owner, self.args["requestId"])["batches"]

    def token(self, batch_id):
        job = self.kube.objects[("jobs", "export-" + batch_id)]
        return job["spec"]["template"]["spec"]["containers"][0]["env"][1]["value"]

    def body(self, message_id="1"):
        return json.dumps({"channel": {"id": "123"}, "messages": [{"id": message_id}]}).encode()

    def deliver(self, batch_id, body=None):
        self.service.deliver(batch_id, self.token(batch_id), body or self.body())

    def test_batches_are_sequential_and_completed_results_survive_failure_and_resume(self):
        report = self.service.start(self.owner, self.args)
        self.assertEqual([(b["after"], b["before"]) for b in report["batches"]],
                         [("2026-01-01", "2026-01-08"), ("2026-01-08", "2026-01-15"),
                          ("2026-01-15", "2026-01-16")])
        first = report["batches"][0]["id"]
        self.assertEqual(self.kube.posts, 1)
        self.deliver(first)
        second = self.batches()[1]["id"]
        self.assertEqual(self.kube.posts, 2)
        job = self.kube.objects[("jobs", "export-" + second)]
        job["status"] = {"conditions": [{"type": "Failed", "status": "True", "reason": "Other"}]}
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "failed")
        self.assertEqual(self.service.result(self.owner, self.args["requestId"], first)["archive"],
                         self.body().decode())
        self.assertEqual(self.kube.posts, 2)
        resumed = self.service.resume(self.owner, self.args["requestId"])
        self.assertEqual(resumed["batches"][0]["id"], first)
        retry = resumed["batches"][1]["id"]
        self.assertNotEqual(retry, second)
        self.deliver(retry, self.body("2"))
        self.deliver(self.batches()[2]["id"], self.body("3"))
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "completed")
        self.assertEqual(self.service.result(self.owner, self.args["requestId"], first)["archive"], self.body().decode())

    def test_oversized_week_splits_and_one_day_stops_without_losing_prior_results(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        self.service.deliver(first, self.token(first), b"", too_large=True)
        intervals = [(b["after"], b["before"]) for b in self.batches()]
        self.assertEqual(intervals[:2], [("2026-01-01", "2026-01-04"), ("2026-01-04", "2026-01-08")])
        while True:
            current = self.batches()[0]
            if current["before"] == "2026-01-02":
                break
            self.service.deliver(current["id"], self.token(current["id"]), b"", too_large=True)
        self.service.deliver(current["id"], self.token(current["id"]), b"", too_large=True)
        report = self.service.report(self.owner, self.args["requestId"])
        self.assertEqual(report["state"], "failed")
        self.assertEqual(report["error"], "single_day_limit")

    def test_timeout_splits_range(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        job = self.kube.objects[("jobs", "export-" + first)]
        job["status"] = {"conditions": [{"type": "Failed", "status": "True", "reason": "DeadlineExceeded"}]}
        self.service.report(self.owner, self.args["requestId"])
        self.assertEqual(self.batches()[0]["before"], "2026-01-04")

    def test_background_cleanup_advances_split_without_a_browser_poll(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        self.kube.objects[("jobs", "export-" + first)]["status"] = {
            "conditions": [{"type": "Failed", "status": "True", "reason": "DeadlineExceeded"}]
        }
        self.service.cleanup()
        self.assertEqual(self.kube.posts, 1)
        self.service.cleanup()
        self.assertEqual(self.kube.posts, 2)
        self.assertEqual(self.batches()[0]["before"], "2026-01-04")

    def test_idempotent_start_and_delivery_and_private_results(self):
        self.kube.lose_ack = True
        self.service.start(self.owner, self.args)
        self.service.start(self.owner, self.args)
        self.assertEqual(self.kube.posts, 1)
        first = self.batches()[0]["id"]
        token = self.token(first)
        self.deliver(first)
        self.service.deliver(first, token, self.body())
        with self.assertRaises(ApiError):
            self.service.deliver(first, token, self.body("different"))
        for action in [self.service.report, self.service.cancel]:
            with self.assertRaises(ApiError) as error:
                action(owner_key("viewer-b"), self.args["requestId"])
            self.assertEqual(error.exception.status, 404)
        with self.assertRaises(ApiError):
            self.service.result(owner_key("viewer-b"), self.args["requestId"], first)

    def test_restart_keeps_batches_and_progresses_without_browser_polling(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "exports.sqlite")
            service = ExportService(path, self.kube)
            service.put_connection(self.owner, "fake-bot-credential")
            service.start(self.owner, self.args)
            first = service.latest(self.owner)["job"]["batches"][0]["id"]
            service.deliver(first, self.token(first), self.body())
            service.db.close()
            restarted = ExportService(path, self.kube)
            self.assertEqual(restarted.latest(self.owner)["job"]["batches"][0]["state"], "ready")
            self.assertEqual(self.kube.posts, 2)

    def test_disconnect_cancels_active_batch_but_keeps_completed_result(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        self.deliver(first)
        second = self.batches()[1]["id"]
        token = self.token(second)
        self.service.disconnect(self.owner)
        self.assertEqual(self.service.result(self.owner, self.args["requestId"], first)["archive"], self.body().decode())
        with self.assertRaises(ApiError):
            self.service.deliver(second, token, self.body())

    def test_expiry_removes_batches_and_jobs(self):
        self.service.start(self.owner, self.args)
        with patch("service.time.time", return_value=10 ** 12):
            self.service.cleanup()
        self.assertIsNone(self.service.latest(self.owner)["job"])

    def test_releasing_saved_batch_frees_capacity_and_is_owner_scoped(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        self.deliver(first)
        with self.assertRaises(ApiError):
            self.service.release(owner_key("viewer-b"), self.args["requestId"], first)
        self.assertEqual(self.service.release(self.owner, self.args["requestId"], first)["batches"][0]["state"], "released")
        self.service.release(self.owner, self.args["requestId"], first)
        with self.assertRaises(ApiError):
            self.service.result(self.owner, self.args["requestId"], first)
        self.assertEqual(self.service.db.execute(
            "SELECT coalesce(sum(length(archive)),0) FROM batches"
        ).fetchone()[0], 0)

    def test_completed_batch_renews_active_run_retention(self):
        with patch("service.time.time", return_value=1000):
            self.service.start(self.owner, self.args)
            first = self.batches()[0]["id"]
        with patch("service.time.time", return_value=1000 + 29 * 86400):
            self.deliver(first)
        expires = self.service.db.execute(
            "SELECT expires FROM runs WHERE id=?", (self.args["requestId"],)
        ).fetchone()[0]
        self.assertGreater(expires, 1000 + 30 * 86400)

    def test_legacy_ready_export_is_readable_after_upgrade(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "exports.sqlite")
            legacy = ExportService(path, self.kube)
            legacy.db.execute(
                "INSERT INTO exports VALUES (?,?,?,?,?,?,?,?)",
                (self.args["requestId"], self.owner, json.dumps({
                    "channelId": "123", "after": "2026-01-01", "before": "2026-01-08"
                }, sort_keys=True), "ready", "hash", 10 ** 12, self.body(), None)
            )
            legacy.db.commit()
            legacy.db.close()
            upgraded = ExportService(path, self.kube)
            report = upgraded.report(self.owner, self.args["requestId"])
            self.assertEqual(report["state"], "completed")
            self.assertEqual(report["batches"][0]["state"], "ready")
            self.assertEqual(upgraded.result(self.owner, self.args["requestId"])["archive"], self.body().decode())
            self.assertEqual(upgraded.db.execute("SELECT count(*) FROM exports").fetchone()[0], 0)
            upgraded.db.close()
            reopened = ExportService(path, self.kube)
            self.assertEqual(reopened.db.execute("SELECT count(*) FROM runs").fetchone()[0], 1)

    def test_missing_later_batch_submission_waits_before_failing(self):
        self.service.start(self.owner, self.args)
        first = self.batches()[0]["id"]
        self.deliver(first)
        second = self.batches()[1]["id"]
        self.kube.objects.pop(("jobs", "export-" + second))
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "running")
        with patch("service.time.time", return_value=self.service.db.execute(
            "SELECT started FROM batches WHERE id=?", (second,)
        ).fetchone()[0] + 31):
            self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "failed")

    def test_job_is_isolated_and_dates_are_bounded(self):
        job = job_manifest("00000000-0000-4000-8000-000000000002", self.owner, self.args, "capability")
        pod = job["spec"]["template"]["spec"]
        self.assertFalse(pod["automountServiceAccountToken"])
        self.assertNotIn("secretKeyRef", json.dumps(pod["containers"]))
        self.assertEqual(job["spec"]["activeDeadlineSeconds"], 1200)
        for changes in [{"channelId": "1; echo bad"}, {"before": "2025-01-01"}, {"before": "2040-01-01"}]:
            with self.assertRaises(ApiError):
                export_arguments({**self.args, **changes})


if __name__ == "__main__":
    unittest.main()
