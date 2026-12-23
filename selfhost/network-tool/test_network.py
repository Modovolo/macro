import io
import json
import os
import tempfile
import threading
import unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch
from wsgiref.simple_server import WSGIRequestHandler, make_server

from collector import Collector, base_url
from protocol import MAX_BODY, InvalidData, normalize_topology
from server import StatusService, create_app

READ = "r" * 32
ALPHA = "a" * 32
BETA = "b" * 32
TOKENS = {"alpha": ALPHA, "beta": BETA}
TOPOLOGY = {
    "nodes": [
        {"id": "1", "position": {"x": 1, "y": 2}, "data": {
            "label": "router", "ip": "192.168.0.1", "device_type": "router", "mac": None}},
        {"id": "2", "data": {"label": "host", "ip": None, "device_type": None, "mac": None}},
    ],
    "edges": [{"id": "e1-2", "source": "1", "target": "2", "label": None}],
}


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = os.path.join(self.tmp.name, "test.sqlite")
        self.app = StatusService(self.db, READ, TOKENS, 60)

    def request(self, path, token=None, method="GET", body=b"", **overrides):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        env = {"PATH_INFO": path, "REQUEST_METHOD": method, "CONTENT_TYPE": "application/json",
               "CONTENT_LENGTH": str(len(body)), "wsgi.input": io.BytesIO(body)}
        if token is not None:
            env["HTTP_AUTHORIZATION"] = "Bearer " + token
        env.update(overrides)
        response = []
        raw = b"".join(self.app(env, lambda status, headers: response.append((status, headers))))
        self.assertIn(("Cache-Control", "no-store"), response[0][1])
        return int(response[0][0].split()[0]), json.loads(raw)

    def post(self, token=ALPHA, agent="alpha", body=None, **overrides):
        return self.request(f"/network/agents/{agent}/snapshot", token, "POST",
                            normalize_topology(TOPOLOGY) if body is None else body, **overrides)

    def status(self):
        code, data = self.request("/network/status", READ)
        self.assertEqual(code, 200)
        return data

    def test_authentication_and_scope(self):
        for token in (None, ALPHA, BETA, "wrong"):
            self.assertEqual(self.request("/network/status", token)[0], 401)
        for token in (None, READ, BETA, "wrong"):
            self.assertEqual(self.post(token)[0], 401)
        self.assertEqual(self.post(agent="unknown")[0], 401)
        self.assertEqual(self.status(), {"agents": [], "devices": [], "edges": []})
        self.assertEqual(self.post()[0], 200)
        self.assertEqual(self.post(BETA, "beta")[0], 200)
        self.assertEqual(len(self.status()["devices"]), 4)
        self.assertEqual(self.request("/mcp", READ)[0], 404)

    def test_probes_do_not_expose_inventory(self):
        self.post()
        for path in ("/healthz", "/readyz"):
            self.assertEqual(self.request(path), (200, {"status": "ok"}))
            self.assertEqual(self.request(path, method="POST")[0], 405)
        import sqlite3
        with patch.object(self.app, "connect", side_effect=sqlite3.OperationalError):
            self.assertEqual(self.request("/readyz"), (503, {"status": "unavailable"}))
            self.assertEqual(self.request("/healthz"), (200, {"status": "ok"}))

    def test_persistence_replacement_and_freshness(self):
        with patch("server.time.time", return_value=1000):
            self.assertEqual(self.post()[0], 200)
            self.assertEqual(self.post(BETA, "beta")[0], 200)
        self.app = StatusService(self.db, READ, TOKENS, 60)
        with patch("server.time.time", return_value=1060):
            data = self.status()
            self.assertEqual(data["agents"][0], {"id": "alpha", "last_seen_at": "1970-01-01T00:16:40+00:00",
                                                 "online": True, "device_count": 2, "edge_count": 1})
            self.assertEqual(data["devices"][1], {"agent_id": "alpha", "id": "2", "label": "host",
                                                   "ip": None, "device_type": "unknown", "mac": None})
            self.assertEqual(data["edges"][0], {"agent_id": "alpha", "source": "1", "target": "2", "label": ""})
        with patch("server.time.time", return_value=1061):
            self.assertFalse(self.status()["agents"][0]["online"])
            self.assertEqual(self.post(body={"devices": [], "edges": []})[0], 200)
            data = self.status()
            self.assertTrue(data["agents"][0]["online"])
            self.assertFalse(data["agents"][1]["online"])
            self.assertEqual(data["agents"][0]["device_count"], 0)
            self.assertEqual({d["agent_id"] for d in data["devices"]}, {"beta"})
        self.app = StatusService(self.db, READ, {"alpha": ALPHA}, 60)
        self.assertEqual(len(self.status()["agents"]), 1)

    def test_invalid_snapshot_does_not_refresh(self):
        self.post()
        before = self.status()
        invalid = [b"not json", b'{"devices":[],"devices":[],"edges":[]}',
                   {"devices": [], "edges": [], "agent_id": "beta"},
                   {"devices": [], "edges": [], "last_seen_at": "future"},
                   {"devices": [], "edges": [{"source": "1", "target": "2", "label": ""}]},
                   {"devices": [normalize_topology(TOPOLOGY)["devices"][0]] * 2, "edges": []}]
        for key, value in (("ip", "invalid"), ("label", 2), ("device_type", None), ("mac", {}),
                           ("id", ""), ("label", "x" * 513)):
            snapshot = normalize_topology(TOPOLOGY)
            snapshot["devices"][0][key] = value
            invalid.append(snapshot)
        for body in invalid:
            with self.subTest(body=body):
                self.assertEqual(self.post(body=body)[0], 400)
        self.assertEqual(self.status(), before)

    def test_body_bounds(self):
        for overrides, code in [({"CONTENT_LENGTH": str(MAX_BODY + 1)}, 413),
                                ({"CONTENT_LENGTH": ""}, 411),
                                ({"CONTENT_LENGTH": "-1"}, 400),
                                ({"CONTENT_LENGTH": "99999"}, 400),
                                ({"CONTENT_TYPE": "text/plain"}, 415),
                                ({"HTTP_TRANSFER_ENCODING": "chunked"}, 400),
                                ({"HTTP_CONTENT_ENCODING": "gzip"}, 400)]:
            self.assertEqual(self.post(**overrides)[0], code)
        self.assertFalse(self.status()["agents"])

    def test_fail_closed_configuration(self):
        for read, agents in [("", TOKENS), (READ, {}), (READ, {"alpha": READ}),
                             (READ, {"alpha": ALPHA, "beta": ALPHA}), (READ, {"bad/id": ALPHA})]:
            with self.assertRaises(ValueError):
                StatusService(self.db, read, agents)
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(RuntimeError):
            create_app()


class QuietWSGI(WSGIRequestHandler):
    def log_message(self, *args):
        pass


class CollectorTests(unittest.TestCase):
    def serve(self, server):
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def stop():
            server.shutdown()
            thread.join()
            server.server_close()
        self.addCleanup(stop)
        return f"http://127.0.0.1:{server.server_port}"

    def test_poll_publish_and_no_redirect(self):
        requests = []
        class Local(BaseHTTPRequestHandler):
            body = json.dumps(TOPOLOGY).encode()
            redirect = False
            def log_message(self, *args):
                pass
            def do_GET(self):
                requests.append((self.path, self.headers.get("Authorization")))
                if self.redirect:
                    self.send_response(302)
                    self.send_header("Location", "/other")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(self.body)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        app = StatusService(os.path.join(tmp.name, "db"), READ, TOKENS)
        central = self.serve(make_server("127.0.0.1", 0, app, handler_class=QuietWSGI))
        local = self.serve(HTTPServer(("127.0.0.1", 0), Local))
        collector = Collector(local, central, "alpha", ALPHA)
        collector.run_once()
        self.assertEqual(requests, [("/api/topology", None)])
        before = app.status()
        self.assertEqual(before["agents"][0]["device_count"], 2)
        datetime.fromisoformat(before["agents"][0]["last_seen_at"])
        Local.body = b"bad data"
        with self.assertRaises(InvalidData):
            collector.run_once()
        self.assertEqual(app.status(), before)
        Local.redirect = True
        from urllib.error import HTTPError
        with self.assertRaises(HTTPError) as error:
            collector.run_once()
        error.exception.close()
        self.assertEqual(requests, [("/api/topology", None)] * 3)
        self.assertEqual(app.status(), before)

    def test_publish_does_not_follow_redirect(self):
        requests = []
        class Redirect(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_POST(self):
                requests.append((self.path, self.headers.get("Authorization")))
                self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(307)
                self.send_header("Location", "/other")
                self.end_headers()
        central = self.serve(HTTPServer(("127.0.0.1", 0), Redirect))
        collector = Collector("http://127.0.0.1", central, "alpha", ALPHA)
        from urllib.error import HTTPError
        with self.assertRaises(HTTPError) as error:
            collector.publish(normalize_topology(TOPOLOGY))
        error.exception.close()
        self.assertEqual(requests, [("/network/agents/alpha/snapshot", "Bearer " + ALPHA)])

    def test_transport_config(self):
        for url in ("http://example.com", "http://localhost", "http://192.168.1.2",
                    "https://user:password@example.com", "https://example.com/path"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                base_url(url, central=True)
        for url in ("https://example.com", "http://127.0.0.1:8080", "http://[::1]:8080"):
            self.assertEqual(base_url(url, central=True), url)
        collector = Collector("http://127.0.0.1", "https://example.com", "alpha", ALPHA)
        https = next(h for h in collector.opener.handlers if hasattr(h, "https_open"))
        self.assertTrue(https._context.check_hostname)
        import ssl
        self.assertEqual(https._context.verify_mode, ssl.CERT_REQUIRED)


if __name__ == "__main__":
    unittest.main()
