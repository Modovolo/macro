"""Account-owned export lifecycle; no credentials or source text go into logs."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time
import uuid
from datetime import date

MAX_BYTES = 10 * 1024 * 1024
JOB_TIMEOUT_SECONDS = 2 * 60 * 60
RESULT_RETENTION_SECONDS = 60 * 60
ACTIVE_RETENTION_SECONDS = JOB_TIMEOUT_SECONDS + RESULT_RETENTION_SECONDS
ACTIVE = ("starting", "queued", "exporting")
LABEL = "macro-discord-export"
EXPORT_IMAGE = "tyrrrz/discordchatexporter:2.48"
PYTHON_IMAGE = "python:3.13-alpine"


class ApiError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        super().__init__(code)


def owner_key(user_id):
    return hashlib.sha256(user_id.encode()).hexdigest()[:40]


def export_arguments(value):
    try:
        if not isinstance(value, dict):
            raise ValueError()
        request_id = str(uuid.UUID(value["requestId"]))
        channel = value["channelId"]
        after = date.fromisoformat(value["after"])
        before = date.fromisoformat(value["before"])
        if not isinstance(channel, str) or not re.fullmatch(r"[1-9][0-9]{0,19}", channel):
            raise ValueError()
        if after >= before or (before - after).days > 366:
            raise ValueError()
    except (KeyError, ValueError, TypeError, AttributeError):
        raise ApiError(400, "invalid") from None
    return request_id, {"channelId": channel, "after": after.isoformat(), "before": before.isoformat()}


def job_manifest(job_id, owner, arguments, delivery_token):
    name = "export-" + job_id
    return {
        "apiVersion": "batch/v1", "kind": "Job",
        "metadata": {"name": name, "labels": {"app": LABEL, "owner": owner}},
        "spec": {
            "backoffLimit": 0, "activeDeadlineSeconds": JOB_TIMEOUT_SECONDS, "ttlSecondsAfterFinished": 600,
            "template": {
                "metadata": {"labels": {"app": "discord-export-worker"}},
                "spec": {
                    "automountServiceAccountToken": False,
                    "restartPolicy": "Never",
                    "enableServiceLinks": False,
                    "securityContext": {"runAsNonRoot": True, "runAsUser": 1000, "runAsGroup": 1000, "fsGroup": 1000},
                    "volumes": [
                        {"name": "output", "emptyDir": {"sizeLimit": "128Mi"}},
                        {"name": "tmp", "emptyDir": {"sizeLimit": "64Mi"}},
                        {"name": "code", "configMap": {"name": "discord-export-code"}},
                    ],
                    "initContainers": [{
                        "name": "export", "image": EXPORT_IMAGE,
                        # Fixed command; no user input is interpolated into a shell.
                        # Don't retain the exporter's console output, which may contain message data.
                        "command": ["/bin/sh", "-c", 'exec /opt/app/DiscordChatExporter.Cli "$@" >/dev/null 2>&1', "--"],
                        "args": ["export", "-c", arguments["channelId"], "-f", "Json",
                                 "--after", arguments["after"], "--before", arguments["before"],
                                 "-o", "/out/archive.json", "--utc", "true"],
                        "env": [{"name": "DISCORD_TOKEN", "valueFrom": {"secretKeyRef": {"name": "bot-" + owner, "key": "token"}}}],
                        "resources": {"requests": {"cpu": "50m", "memory": "128Mi"}, "limits": {"cpu": "1", "memory": "512Mi"}},
                        "securityContext": {"allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}},
                        "volumeMounts": [{"name": "output", "mountPath": "/out"}, {"name": "tmp", "mountPath": "/tmp"}],
                    }],
                    "containers": [{
                        "name": "deliver", "image": PYTHON_IMAGE,
                        "command": ["python", "/code/deliver.py"],
                        "env": [
                            {"name": "JOB_ID", "value": job_id},
                            {"name": "DELIVERY_TOKEN", "value": delivery_token},
                            {"name": "RESULT_URL", "value": "http://discord-export/internal/results/"},
                        ],
                        "resources": {"requests": {"cpu": "10m", "memory": "32Mi"}, "limits": {"cpu": "100m", "memory": "128Mi"}},
                        "securityContext": {"allowPrivilegeEscalation": False, "readOnlyRootFilesystem": True, "capabilities": {"drop": ["ALL"]}},
                        "volumeMounts": [{"name": "output", "mountPath": "/out", "readOnly": True}, {"name": "code", "mountPath": "/code", "readOnly": True}],
                    }],
                },
            },
        },
    }


class ExportService:
    def __init__(self, path, kube):
        self.kube = kube
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("""CREATE TABLE IF NOT EXISTS exports (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, arguments TEXT NOT NULL,
            state TEXT NOT NULL, delivery_hash TEXT NOT NULL, expires REAL NOT NULL,
            archive BLOB, error TEXT)""")
        self.db.commit()

    def connection(self, owner):
        secret = self.kube.request("GET", "secrets", "bot-" + owner, missing_ok=True)
        return {"connected": secret is not None}

    def put_connection(self, owner, token):
        with self.lock:
            self._refresh_owner(owner)
            if self.db.execute("SELECT 1 FROM exports WHERE owner=? AND state IN (?,?,?)", (owner, *ACTIVE)).fetchone():
                raise ApiError(409, "busy")
            name = "bot-" + owner
            existing = self.kube.request("GET", "secrets", name, missing_ok=True)
            metadata = {"name": name, "labels": {"app": LABEL, "owner": owner}}
            if existing:
                metadata["resourceVersion"] = existing["metadata"]["resourceVersion"]
            secret = {"apiVersion": "v1", "kind": "Secret", "type": "Opaque",
                      "metadata": metadata, "data": {"token": base64.b64encode(token.encode()).decode()}}
            self.kube.request("PUT" if existing else "POST", "secrets", name if existing else "", secret)
        return {"connected": True}

    def disconnect(self, owner):
        with self.lock:
            for row in self.db.execute("SELECT * FROM exports WHERE owner=? AND state IN (?,?,?)", (owner, *ACTIVE)).fetchall():
                self._cancel(row)
            self.kube.request("DELETE", "secrets", "bot-" + owner, missing_ok=True)
        return {"connected": False}

    def _owned(self, owner, job_id):
        row = self.db.execute("SELECT * FROM exports WHERE id=? AND owner=?", (job_id, owner)).fetchone()
        if not row:
            raise ApiError(404, "not_found")
        return row

    def _refresh_owner(self, owner):
        for row in self.db.execute("SELECT * FROM exports WHERE owner=?", (owner,)).fetchall():
            self._refresh(row)

    def _refresh(self, row):
        if row["expires"] < time.time():
            self.kube.request("DELETE", "jobs", "export-" + row["id"], {"propagationPolicy": "Foreground"}, missing_ok=True)
            self.db.execute("DELETE FROM exports WHERE id=?", (row["id"],))
            self.db.commit()
            return
        if row["state"] not in ACTIVE:
            return
        job = self.kube.request("GET", "jobs", "export-" + row["id"], missing_ok=True)
        if not job and row["state"] == "starting" and time.time() < row["expires"] - ACTIVE_RETENTION_SECONDS + 30:
            return
        if not job:
            # A process crash before submission must not strand an account as busy.
            state, error = "failed", "interrupted"
        elif any(condition.get("type") == "Failed" and condition.get("status") == "True"
                 for condition in job.get("status", {}).get("conditions", [])):
            conditions = job.get("status", {}).get("conditions", [])
            deadline = any(condition.get("reason") == "DeadlineExceeded" and condition.get("status") == "True" for condition in conditions)
            state, error = "failed", "timeout" if deadline else "export_failed"
        elif job.get("status", {}).get("succeeded"):
            state, error = "failed", "delivery_failed"
        else:
            state, error = "exporting" if job.get("status", {}).get("active") else "queued", None
        self.db.execute("UPDATE exports SET state=?,error=? WHERE id=?", (state, error, row["id"]))
        self.db.commit()

    def start(self, owner, value):
        job_id, arguments = export_arguments(value)
        encoded = json.dumps(arguments, sort_keys=True)
        with self.lock:
            self._refresh_owner(owner)
            prior = self.db.execute("SELECT * FROM exports WHERE id=?", (job_id,)).fetchone()
            if prior:
                if prior["owner"] != owner:
                    raise ApiError(404, "not_found")
                if prior["arguments"] != encoded:
                    raise ApiError(409, "conflict")
                return self._report(prior)
            if not self.connection(owner)["connected"]:
                raise ApiError(409, "not_connected")
            if self.db.execute("SELECT 1 FROM exports WHERE owner=? AND state IN (?,?,?)", (owner, *ACTIVE)).fetchone():
                raise ApiError(409, "busy")
            count = self.db.execute("SELECT count(*) FROM exports WHERE state IN (?,?,?)", ACTIVE).fetchone()[0]
            if count >= 8:
                raise ApiError(429, "busy")
            delivery_token = secrets.token_hex(32)
            self.db.execute("INSERT INTO exports VALUES (?,?,?,?,?,?,NULL,NULL)",
                            (job_id, owner, encoded, "starting", hashlib.sha256(delivery_token.encode()).hexdigest(), time.time() + ACTIVE_RETENTION_SECONDS))
            self.db.commit()
            try:
                self.kube.request("POST", "jobs", value=job_manifest(job_id, owner, arguments, delivery_token))
            except ApiError:
                # Submission can succeed even when its acknowledgement is lost.
                # Retain this id and reconcile instead of creating another job.
                return self._report(self._owned(owner, job_id))
            return self.report(owner, job_id)

    def _report(self, row):
        return {"id": row["id"], "state": row["state"], "error": row["error"]}

    def report(self, owner, job_id):
        with self.lock:
            self._refresh(self._owned(owner, job_id))
            return self._report(self._owned(owner, job_id))

    def latest(self, owner):
        with self.lock:
            self._refresh_owner(owner)
            row = self.db.execute("SELECT * FROM exports WHERE owner=? ORDER BY expires DESC LIMIT 1", (owner,)).fetchone()
            return {"job": self._report(row) if row else None}

    def _cancel(self, row):
        if row["state"] in ACTIVE:
            self.kube.request("DELETE", "jobs", "export-" + row["id"], {"propagationPolicy": "Foreground"}, missing_ok=True)
        self.db.execute("UPDATE exports SET state='cancelled',archive=NULL WHERE id=?", (row["id"],))
        self.db.commit()

    def cancel(self, owner, job_id):
        with self.lock:
            self._cancel(self._owned(owner, job_id))
            return self._report(self._owned(owner, job_id))

    def validate_delivery(self, job_id, token):
        with self.lock:
            row = self.db.execute("SELECT * FROM exports WHERE id=?", (job_id,)).fetchone()
            if not row or not hmac.compare_digest(row["delivery_hash"], hashlib.sha256(token.encode()).hexdigest()):
                raise ApiError(403, "forbidden")
            if row["expires"] < time.time() or row["state"] == "cancelled":
                raise ApiError(410, "expired")
            return row

    def deliver(self, job_id, token, body, too_large=False):
        with self.lock:
            row = self.validate_delivery(job_id, token)
            if row["state"] == "ready":
                if row["archive"] != body:
                    raise ApiError(409, "conflict")
                return
            if too_large or len(body) > MAX_BYTES:
                self.db.execute("UPDATE exports SET state='failed',error='too_large' WHERE id=?", (job_id,))
            else:
                try:
                    archive = json.loads(body)
                    arguments = json.loads(row["arguments"])
                    if archive["channel"]["id"] != arguments["channelId"] or not isinstance(archive["messages"], list):
                        raise ValueError()
                except (ValueError, KeyError, TypeError):
                    raise ApiError(400, "invalid") from None
                self.db.execute("UPDATE exports SET state='ready',archive=?,error=NULL,expires=? WHERE id=?", (body, time.time() + RESULT_RETENTION_SECONDS, job_id))
            self.db.commit()

    def result(self, owner, job_id):
        with self.lock:
            self._refresh(self._owned(owner, job_id))
            row = self._owned(owner, job_id)
            if row["state"] != "ready":
                raise ApiError(409, "not_ready")
            return {"archive": bytes(row["archive"]).decode()}

    def cleanup(self):
        with self.lock:
            for row in self.db.execute("SELECT * FROM exports").fetchall():
                self._refresh(row)
