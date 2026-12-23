"""WSGI status service. Run behind a trusted HTTPS ingress."""

import hashlib
import hmac
import os
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timezone
from http import HTTPStatus

from protocol import (AGENT_ID, TOKEN, MAX_BODY, InvalidData, decode_json,
                      encode_json, validate_snapshot)


def digest(token):
    return hashlib.sha256(token.encode("ascii")).digest()


class StatusService:
    def __init__(self, db_path, read_token, agent_tokens, freshness_seconds=180):
        if (not isinstance(read_token, str) or not TOKEN.fullmatch(read_token)
                or not isinstance(agent_tokens, dict) or not agent_tokens
                or len(agent_tokens) > 100
                or not isinstance(freshness_seconds, int) or not 1 <= freshness_seconds <= 86400
                or not db_path or db_path == ":memory:"):
            raise ValueError("invalid server configuration")
        used = {read_token}
        for agent_id, token in agent_tokens.items():
            if (not isinstance(agent_id, str) or not AGENT_ID.fullmatch(agent_id)
                    or not isinstance(token, str) or not TOKEN.fullmatch(token)
                    or token in used):
                raise ValueError("invalid agent credential configuration")
            used.add(token)
        self.read_digest = digest(read_token)
        self.agent_digests = {agent: digest(token) for agent, token in agent_tokens.items()}
        self.db_path = db_path
        self.freshness_seconds = freshness_seconds
        with closing(self.connect()) as db, db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS snapshots (
                agent_id TEXT PRIMARY KEY,
                last_seen REAL NOT NULL,
                snapshot TEXT NOT NULL
            )""")

    def connect(self):
        return sqlite3.connect(self.db_path, timeout=5)

    def authorized(self, environ, expected):
        header = environ.get("HTTP_AUTHORIZATION", "")
        scheme, _, token = header.partition(" ")
        return (expected is not None and scheme.lower() == "bearer"
                and TOKEN.fullmatch(token) is not None
                and hmac.compare_digest(digest(token), expected))

    def save(self, agent_id, snapshot):
        with closing(self.connect()) as db, db:
            # Acquire the write lock before assigning the server receipt timestamp.
            db.execute("BEGIN IMMEDIATE")
            db.execute("""INSERT INTO snapshots VALUES (?, ?, ?)
                ON CONFLICT(agent_id) DO UPDATE SET
                    last_seen=excluded.last_seen, snapshot=excluded.snapshot""",
                       (agent_id, time.time(), encode_json(snapshot).decode("ascii")))

    def status(self):
        result = {"agents": [], "devices": [], "edges": []}
        with closing(self.connect()) as db:
            rows = db.execute("SELECT agent_id, last_seen, snapshot FROM snapshots ORDER BY agent_id").fetchall()
        now = time.time()
        for agent_id, last_seen, raw in rows:
            # Removing credentials revokes access and hides that agent's inventory.
            if agent_id not in self.agent_digests:
                continue
            snapshot = decode_json(raw.encode("utf-8"))
            result["agents"].append({
                "id": agent_id,
                "last_seen_at": datetime.fromtimestamp(last_seen, timezone.utc).isoformat(),
                "online": 0 <= now - last_seen <= self.freshness_seconds,
                "device_count": len(snapshot["devices"]),
                "edge_count": len(snapshot["edges"]),
            })
            for key in ("devices", "edges"):
                result[key].extend({"agent_id": agent_id, **item} for item in snapshot[key])
        return result

    def dispatch(self, environ):
        path = environ.get("PATH_INFO", "")
        method = environ.get("REQUEST_METHOD")
        if path in ("/healthz", "/readyz"):
            if method != "GET":
                return 405, {"error": "method not allowed"}
            if path == "/readyz":
                try:
                    with closing(self.connect()) as db:
                        db.execute("SELECT 1 FROM snapshots LIMIT 1").fetchone()
                except sqlite3.Error:
                    return 503, {"status": "unavailable"}
            return 200, {"status": "ok"}
        if path == "/network/status":
            if method != "GET":
                return 405, {"error": "method not allowed"}
            if not self.authorized(environ, self.read_digest):
                return 401, {"error": "unauthorized"}
            return 200, self.status()
        prefix = "/network/agents/"
        suffix = "/snapshot"
        if path.startswith(prefix) and path.endswith(suffix):
            agent_id = path[len(prefix):-len(suffix)]
            if method != "POST":
                return 405, {"error": "method not allowed"}
            if not self.authorized(environ, self.agent_digests.get(agent_id)):
                return 401, {"error": "unauthorized"}
            if environ.get("CONTENT_TYPE", "").split(";")[0].strip().lower() != "application/json":
                return 415, {"error": "expected application/json"}
            if environ.get("HTTP_TRANSFER_ENCODING") or environ.get("HTTP_CONTENT_ENCODING"):
                return 400, {"error": "unsupported body encoding"}
            length = environ.get("CONTENT_LENGTH", "")
            if not length:
                return 411, {"error": "content length required"}
            if not length.isascii() or not length.isdecimal():
                return 400, {"error": "invalid content length"}
            if len(length) > 10 or int(length) > MAX_BODY:
                return 413, {"error": "body too large"}
            raw = environ["wsgi.input"].read(int(length))
            if len(raw) != int(length):
                return 400, {"error": "incomplete body"}
            snapshot = validate_snapshot(decode_json(raw))
            self.save(agent_id, snapshot)
            return 200, {"status": "accepted"}
        return 404, {"error": "not found"}

    def __call__(self, environ, start_response):
        try:
            code, result = self.dispatch(environ)
        except InvalidData:
            code, result = 400, {"error": "invalid snapshot"}
        except Exception:
            # Never emit request data, credentials, or exception details to clients/logs.
            code, result = 500, {"error": "internal service error"}
        body = encode_json(result)
        headers = [("Content-Type", "application/json"), ("Content-Length", str(len(body))),
                   ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")]
        if code == 401:
            headers.append(("WWW-Authenticate", "Bearer"))
        start_response(f"{code} {HTTPStatus(code).phrase}", headers)
        return [body]


def create_app():
    try:
        return StatusService(
            os.environ.get("NETWORK_DB_PATH", "/data/network.sqlite3"),
            os.environ["NETWORK_READ_TOKEN"],
            decode_json(os.environ["NETWORK_AGENT_TOKENS"].encode("utf-8")),
            int(os.environ.get("NETWORK_FRESHNESS_SECONDS", "180")),
        )
    except (KeyError, ValueError, sqlite3.Error, OSError):
        raise RuntimeError("invalid network service configuration or unavailable database") from None
