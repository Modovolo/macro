import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from server import Handler, read_json
from service import ExportService, owner_key
from test_service import FakeKube


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.service = ExportService(":memory:", FakeKube())
        Handler.service = self.service
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever)
        self.thread.start()
        self.base = "http://127.0.0.1:" + str(self.server.server_port)

    def tearDown(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def request(self, path, headers=None, body=None, method="GET"):
        request = urllib.request.Request(self.base + path, headers=headers or {}, data=body, method=method)
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def test_discord_validation_uses_a_supported_user_agent(self):
        class Response:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass
            def read(self, _limit):
                return b'{"bot": true}'

        with patch("server.HTTP.open", return_value=Response()) as opened:
            self.assertTrue(read_json("https://discord.com/api/v10/users/@me", "Bot fixture")["bot"])
        request = opened.call_args.args[0]
        self.assertTrue(request.get_header("User-agent").startswith("DiscordBot "))

    def test_cookies_never_authorize_a_saved_connection(self):
        status, _ = self.request("/connection", {"Cookie": "gateway-session=fixture"})
        self.assertEqual(status, 401)

    def test_owner_is_derived_from_macro_auth_not_request_body(self):
        def identity(url, token, **kwargs):
            if "discord.com" in url:
                return {"bot": True}
            self.assertEqual(token, "Bearer fixture-macro-token")
            return {"user_id": "viewer-a"}
        with patch("server.read_json", side_effect=identity):
            status, data = self.request("/connection",
                {"Authorization": "Bearer fixture-macro-token"},
                json.dumps({"token": "fixture-bot-credential-value", "owner": "viewer-b"}).encode(), "PUT")
        self.assertEqual(status, 200)
        self.assertEqual(data, {"connected": True})
        self.assertTrue(self.service.connection(owner_key("viewer-a"))["connected"])
        self.assertFalse(self.service.connection(owner_key("viewer-b"))["connected"])

    def test_batch_result_route_rejects_other_owner(self):
        owner = owner_key("viewer-a")
        self.service.put_connection(owner, "fixture-bot-credential-value")
        run = self.service.start(owner, {
            "requestId": "00000000-0000-4000-8000-000000000001",
            "channelId": "123", "after": "2026-01-01", "before": "2026-01-08",
        })
        batch = run["batches"][0]["id"]
        with patch("server.read_json", return_value={"user_id": "viewer-b"}):
            status, _ = self.request(f"/jobs/{run['id']}/batches/{batch}/result",
                                     {"Authorization": "Bearer fixture-macro-token"})
        self.assertEqual(status, 404)

    def test_invalid_delivery_is_rejected_before_reading_a_body(self):
        with patch.object(Handler, "body", side_effect=AssertionError("must not read")):
            status, _ = self.request("/internal/results/00000000-0000-4000-8000-000000000001",
                {"Authorization": "Bearer invalid-delivery-capability"}, b"invalid", "PUT")
        self.assertEqual(status, 403)


if __name__ == "__main__":
    unittest.main()
