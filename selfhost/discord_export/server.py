"""Selfhost-only API. Macro's existing auth service remains the identity authority."""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from kube import Kubernetes
from service import ApiError, ExportService, MAX_BYTES, owner_key


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect())


def read_json(url, token, limit=65536, traceparent=None):
    headers = {
        "Authorization": token,
        "User-Agent": "DiscordBot (https://github.com/Tyrrrz/DiscordChatExporter, 2.48)",
    }
    if traceparent:
        headers["traceparent"] = traceparent
    request = urllib.request.Request(url, headers=headers)
    try:
        with HTTP.open(request, timeout=10) as response:
            body = response.read(limit + 1)
            if len(body) > limit:
                raise ApiError(502, "upstream")
            return json.loads(body)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise ApiError(error.code, "unauthorized") from None
        if error.code == 429:
            raise ApiError(429, "rate_limited") from None
        raise ApiError(502, "upstream") from None
    except (OSError, ValueError):
        raise ApiError(502, "upstream") from None


class Handler(BaseHTTPRequestHandler):
    service = None
    # Do not include tokens, account ids, channel ids, payloads or URLs in access logs.
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def body(self, limit=4096):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "invalid") from None
        if length < 0 or length > limit:
            raise ApiError(413, "too_large")
        body = self.rfile.read(length)
        if len(body) != length:
            raise ApiError(400, "invalid")
        return body

    def identity(self):
        token = self.headers.get("Authorization", "")
        if not token.startswith("Bearer ") or len(token) > 16384:
            raise ApiError(401, "unauthorized")
        auth_url = os.environ.get("AUTH_URL", "http://authentication-service.macro.svc:8080")
        info = read_json(auth_url + "/user/me", token, traceparent=self.traceparent)
        if not isinstance(info.get("user_id"), str) or not info["user_id"]:
            raise ApiError(401, "unauthorized")
        return owner_key(info["user_id"])

    def dispatch(self):
        if self.path == "/health" and self.command == "GET":
            return {"ok": True}
        # Delivery credentials can publish exactly one result, never read it or manage a connection.
        delivery = re.fullmatch(r"/internal/results/([0-9a-f-]{36})", self.path)
        if delivery and self.command == "PUT":
            token = self.headers.get("Authorization", "").removeprefix("Bearer ")
            self.service.validate_delivery(delivery[1], token)
            if self.headers.get("X-Export-Too-Large") == "1":
                self.service.deliver(delivery[1], token, b"", too_large=True)
            else:
                self.service.deliver(delivery[1], token, self.body(MAX_BYTES))
            return {"ok": True}

        owner = self.identity()
        if self.path == "/connection":
            if self.command == "GET":
                return self.service.connection(owner)
            if self.command == "PUT":
                value = json.loads(self.body())
                token = value.get("token") if isinstance(value, dict) else None
                if not isinstance(token, str) or not 20 <= len(token) <= 512 or any(c.isspace() for c in token):
                    raise ApiError(400, "invalid")
                bot = read_json("https://discord.com/api/v10/users/@me", "Bot " + token)
                if bot.get("bot") is not True:
                    raise ApiError(400, "invalid_bot")
                return self.service.put_connection(owner, token)
            if self.command == "DELETE":
                return self.service.disconnect(owner)
        if self.path == "/jobs":
            if self.command == "GET":
                return self.service.latest(owner)
            if self.command == "POST":
                return self.service.start(owner, json.loads(self.body()))
        batch = re.fullmatch(r"/jobs/([0-9a-f-]{36})/batches/([0-9a-f-]{36})/result", self.path)
        if batch and self.command == "GET":
            return self.service.result(owner, batch[1], batch[2])
        release = re.fullmatch(r"/jobs/([0-9a-f-]{36})/batches/([0-9a-f-]{36})/release", self.path)
        if release and self.command == "POST":
            return self.service.release(owner, release[1], release[2])
        job = re.fullmatch(r"/jobs/([0-9a-f-]{36})(/result|/resume)?", self.path)
        if job:
            if job[2] == "/result" and self.command == "GET":
                return self.service.result(owner, job[1])
            if job[2] == "/resume" and self.command == "POST":
                return self.service.resume(owner, job[1])
            if not job[2] and self.command == "GET":
                return self.service.report(owner, job[1])
            if not job[2] and self.command == "DELETE":
                return self.service.cancel(owner, job[1])
        raise ApiError(404, "not_found")

    def handle_request(self):
        started = time.monotonic()
        traceparent = self.headers.get("traceparent", "")
        self.traceparent = traceparent if re.fullmatch(r"00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]", traceparent) else None
        try:
            result, status = self.dispatch(), 200
        except ApiError as error:
            result, status = {"code": error.code}, error.status
        except (ValueError, KeyError, TypeError):
            result, status = {"code": "invalid"}, 400
        except Exception:
            # Never format an exception: transports can include headers or request bodies.
            result, status = {"code": "internal"}, 500
        print(json.dumps({
            "event": "discord_export.request", "method": self.command,
            "status": status, "duration_ms": round((time.monotonic() - started) * 1000),
            "traceparent": self.traceparent,
        }), flush=True)
        encoded = json.dumps(result).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        try:
            self.wfile.write(encoded)
        except (OSError, TimeoutError):
            pass

    do_GET = handle_request
    do_POST = handle_request
    do_PUT = handle_request
    do_DELETE = handle_request


def run():
    Handler.service = ExportService(os.environ.get("DATABASE_PATH", "/data/exports.sqlite"), Kubernetes())
    stop = threading.Event()

    def reap():
        while not stop.wait(30):
            try:
                Handler.service.cleanup()
            except Exception:
                print("discord export cleanup will retry", flush=True)

    threading.Thread(target=reap, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", 8080), Handler)
    try:
        server.serve_forever()
    finally:
        stop.set()
        server.server_close()


if __name__ == "__main__":
    run()
