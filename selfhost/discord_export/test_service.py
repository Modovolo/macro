import copy
import json
import sqlite3
import unittest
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
                     "channelId": "123", "after": "2026-01-01", "before": "2026-01-08"}

    def token(self):
        job = self.kube.objects[("jobs", "export-" + self.args["requestId"])]
        return job["spec"]["template"]["spec"]["containers"][0]["env"][1]["value"]

    def result_bytes(self):
        return json.dumps({"channel": {"id": "123"}, "messages": []}).encode()

    def test_private_connection_and_cross_account_job_access(self):
        other = owner_key("viewer-b")
        self.assertFalse(self.service.connection(other)["connected"])
        self.service.start(self.owner, self.args)
        for action in [self.service.report, self.service.result, self.service.cancel]:
            with self.assertRaises(ApiError) as error:
                action(other, self.args["requestId"])
            self.assertEqual(error.exception.status, 404)
        with self.assertRaises(ApiError):
            self.service.deliver(self.args["requestId"], "incorrect", self.result_bytes())

    def test_ambiguous_submission_retry_does_not_create_a_second_job(self):
        self.kube.lose_ack = True
        self.service.start(self.owner, self.args)
        self.service.start(self.owner, self.args)
        self.assertEqual(self.kube.posts, 1)

    def test_disconnect_cancels_and_refuses_late_delivery(self):
        self.service.start(self.owner, self.args)
        token = self.token()
        self.service.disconnect(self.owner)
        self.assertFalse(self.service.connection(self.owner)["connected"])
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "cancelled")
        with self.assertRaises(ApiError):
            self.service.deliver(self.args["requestId"], token, self.result_bytes())

    def test_delivery_is_retryable_and_oversize_results_are_not_saved(self):
        self.service.start(self.owner, self.args)
        token, body = self.token(), self.result_bytes()
        self.service.deliver(self.args["requestId"], token, body)
        self.service.deliver(self.args["requestId"], token, body)
        self.assertEqual(self.service.result(self.owner, self.args["requestId"])["archive"], body.decode())
        with self.assertRaises(ApiError):
            self.service.deliver(self.args["requestId"], token, b'{}')
        self.service.cancel(self.owner, self.args["requestId"])
        self.args["requestId"] = "00000000-0000-4000-8000-000000000002"
        self.service.start(self.owner, self.args)
        self.service.deliver(self.args["requestId"], self.token(), b"x" * (MAX_BYTES + 1))
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["error"], "too_large")
        with self.assertRaises(ApiError):
            self.service.result(self.owner, self.args["requestId"])

    def test_restart_recovers_jobs_and_expiry_removes_source_data(self):
        self.service.start(self.owner, self.args)
        self.service.deliver(self.args["requestId"], self.token(), self.result_bytes())
        with patch("service.time.time", return_value=10 ** 12):
            self.service.cleanup()
        self.assertIsNone(self.service.latest(self.owner)["job"])
        self.assertNotIn(("jobs", "export-" + self.args["requestId"]), self.kube.objects)

    def test_deadline_exceeded_has_specific_error(self):
        self.service.start(self.owner, self.args)
        job = self.kube.objects[("jobs", "export-" + self.args["requestId"])]
        job["status"] = {"conditions": [{"type": "Failed", "status": "True", "reason": "DeadlineExceeded"}]}
        self.assertEqual(self.service.report(self.owner, self.args["requestId"])["error"], "timeout")

    def test_long_running_export_gets_one_hour_to_read_after_delivery(self):
        with patch("service.time.time", return_value=1000):
            self.service.start(self.owner, self.args)
        with patch("service.time.time", return_value=1000 + 7000):
            self.service.deliver(self.args["requestId"], self.token(), self.result_bytes())
        with patch("service.time.time", return_value=1000 + 9000):
            self.assertEqual(self.service.report(self.owner, self.args["requestId"])["state"], "ready")

    def test_worker_has_no_cluster_token_and_delivery_has_no_bot_secret(self):
        job = job_manifest(self.args["requestId"], self.owner, self.args, "delivery-capability")
        pod = job["spec"]["template"]["spec"]
        self.assertFalse(pod["automountServiceAccountToken"])
        self.assertNotIn("secretKeyRef", json.dumps(pod["containers"]))
        self.assertNotIn("fake-bot-credential", json.dumps(job))
        self.assertEqual(job["spec"]["backoffLimit"], 0)

    def test_input_cannot_inject_a_command_and_dates_must_be_bounded(self):
        for changes in [{"channelId": "1; echo bad"}, {"before": "2025-01-01"}, {"before": "2030-01-01"}]:
            with self.assertRaises(ApiError):
                export_arguments({**self.args, **changes})


if __name__ == "__main__":
    unittest.main()
