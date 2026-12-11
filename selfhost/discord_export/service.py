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
from datetime import date, timedelta

MAX_BYTES = 1024 * 1024
MAX_STORED_BYTES = 750 * 1024 * 1024
BATCH_DAYS = 7
BATCH_TIMEOUT_SECONDS = 20 * 60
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
        if after >= before or (before - after).days > 3653:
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
            "backoffLimit": 0, "activeDeadlineSeconds": BATCH_TIMEOUT_SECONDS, "ttlSecondsAfterFinished": 3600,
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
    """One durable run per request, with ordered, independently retained batches."""

    def __init__(self, path, kube):
        self.kube = kube
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        # Keep the old table so a rolling upgrade never destroys an earlier export.
        self.db.execute("""CREATE TABLE IF NOT EXISTS exports (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, arguments TEXT NOT NULL,
            state TEXT NOT NULL, delivery_hash TEXT NOT NULL, expires REAL NOT NULL,
            archive BLOB, error TEXT)""")
        self.db.execute("""CREATE TABLE IF NOT EXISTS runs (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, arguments TEXT NOT NULL,
            state TEXT NOT NULL, error TEXT, expires REAL NOT NULL, created REAL NOT NULL)""")
        self.db.execute("""CREATE TABLE IF NOT EXISTS batches (
            id TEXT PRIMARY KEY, run_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
            after TEXT NOT NULL, before TEXT NOT NULL, state TEXT NOT NULL,
            error TEXT, delivery_hash TEXT, archive BLOB, started REAL,
            FOREIGN KEY(run_id) REFERENCES runs(id))""")
        self.db.execute("CREATE INDEX IF NOT EXISTS batches_run ON batches(run_id, ordinal)")
        # Preserve exports created before batching, including their active job ID.
        for old in self.db.execute("SELECT * FROM exports").fetchall():
            if self.db.execute("SELECT 1 FROM runs WHERE id=?", (old["id"],)).fetchone():
                self.db.execute("DELETE FROM exports WHERE id=?", (old["id"],))
                continue
            state = {"ready": "completed", "failed": "failed", "cancelled": "cancelled"}.get(old["state"], "running")
            arguments = json.loads(old["arguments"])
            self.db.execute("INSERT INTO runs VALUES (?,?,?,?,?,?,?)",
                            (old["id"], old["owner"], old["arguments"], state, old["error"], old["expires"], old["expires"] - ACTIVE_RETENTION_SECONDS))
            self.db.execute("INSERT INTO batches (id,run_id,ordinal,after,before,state,error,delivery_hash,archive,started) VALUES (?,?,?,?,?,?,?,?,?,?)",
                            (old["id"], old["id"], 0, arguments["after"], arguments["before"],
                             old["state"], old["error"], old["delivery_hash"], old["archive"],
                             old["expires"] - ACTIVE_RETENTION_SECONDS))
            self.db.execute("DELETE FROM exports WHERE id=?", (old["id"],))
        self.db.commit()

    def connection(self, owner):
        secret = self.kube.request("GET", "secrets", "bot-" + owner, missing_ok=True)
        return {"connected": secret is not None}

    def put_connection(self, owner, token):
        with self.lock:
            self._advance()
            if self.db.execute("SELECT 1 FROM runs WHERE owner=? AND state='running'", (owner,)).fetchone():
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
            for run in self.db.execute("SELECT * FROM runs WHERE owner=? AND state='running'", (owner,)).fetchall():
                self._cancel(run)
            self.kube.request("DELETE", "secrets", "bot-" + owner, missing_ok=True)
        return {"connected": False}

    def _owned(self, owner, run_id):
        run = self.db.execute("SELECT * FROM runs WHERE id=? AND owner=?", (run_id, owner)).fetchone()
        if not run:
            raise ApiError(404, "not_found")
        return run

    def _batch(self, batch_id):
        batch = self.db.execute("SELECT * FROM batches WHERE id=?", (batch_id,)).fetchone()
        if not batch:
            raise ApiError(404, "not_found")
        return batch

    def _batches(self, run_id):
        return self.db.execute("SELECT * FROM batches WHERE run_id=? ORDER BY ordinal", (run_id,)).fetchall()

    def _report(self, run):
        batches = self._batches(run["id"])
        return {
            "id": run["id"], "state": run["state"], "error": run["error"],
            "batches": [{
                "id": b["id"], "after": b["after"], "before": b["before"],
                "state": b["state"], "error": b["error"],
            } for b in batches],
        }

    def _submit(self, run, batch):
        token = secrets.token_hex(32)
        self.db.execute(
            "UPDATE batches SET state='starting',error=NULL,delivery_hash=?,started=? WHERE id=?",
            (hashlib.sha256(token.encode()).hexdigest(), time.time(), batch["id"]),
        )
        self.db.commit()
        arguments = json.loads(run["arguments"])
        arguments.update({"after": batch["after"], "before": batch["before"]})
        try:
            self.kube.request("POST", "jobs", value=job_manifest(batch["id"], run["owner"], arguments, token))
        except ApiError:
            # The POST might have succeeded. Reconciliation checks the job by id.
            pass

    def _split(self, batch):
        start, end = date.fromisoformat(batch["after"]), date.fromisoformat(batch["before"])
        if (end - start).days <= 1:
            self.db.execute("UPDATE batches SET state='failed',error='single_day_limit' WHERE id=?", (batch["id"],))
            self.db.execute("UPDATE runs SET state='failed',error='single_day_limit' WHERE id=?", (batch["run_id"],))
            return
        middle = start + timedelta(days=(end - start).days // 2)
        self.db.execute("DELETE FROM batches WHERE id=?", (batch["id"],))
        self.db.execute("UPDATE runs SET expires=? WHERE id=?",
                        (time.time() + 30 * 86400, batch["run_id"]))
        # Shift later rows before inserting ordered children.
        self.db.execute("UPDATE batches SET ordinal=ordinal+1 WHERE run_id=? AND ordinal>?",
                        (batch["run_id"], batch["ordinal"]))
        for position, after, before in [
            (batch["ordinal"], start, middle),
            (batch["ordinal"] + 1, middle, end),
        ]:
            self.db.execute(
                "INSERT INTO batches (id,run_id,ordinal,after,before,state) VALUES (?,?,?,?,?,'pending')",
                (str(uuid.uuid4()), batch["run_id"], position, after.isoformat(), before.isoformat()),
            )

    def _advance_run(self, run):
        batches = self._batches(run["id"])
        if run["expires"] < time.time():
            for batch in batches:
                self.kube.request("DELETE", "jobs", "export-" + batch["id"],
                                  {"propagationPolicy": "Foreground"}, missing_ok=True)
            self.db.execute("DELETE FROM batches WHERE run_id=?", (run["id"],))
            self.db.execute("DELETE FROM runs WHERE id=?", (run["id"],))
            self.db.commit()
            return
        if run["state"] != "running":
            return
        for batch in batches:
            if batch["state"] not in ("starting", "queued", "exporting"):
                continue
            job = self.kube.request("GET", "jobs", "export-" + batch["id"], missing_ok=True)
            if not job:
                # A lost create acknowledgement gets a short reconciliation window.
                if time.time() - (batch["started"] or run["created"]) < 30:
                    return
                self.db.execute("UPDATE batches SET state='failed',error='interrupted' WHERE id=?", (batch["id"],))
                self.db.execute("UPDATE runs SET state='failed',error='interrupted' WHERE id=?", (run["id"],))
            elif any(c.get("type") == "Failed" and c.get("status") == "True"
                     for c in job.get("status", {}).get("conditions", [])):
                deadline = any(c.get("reason") == "DeadlineExceeded"
                               for c in job["status"]["conditions"])
                if deadline:
                    self._split(batch)
                else:
                    self.db.execute("UPDATE batches SET state='failed',error='export_failed' WHERE id=?", (batch["id"],))
                    self.db.execute("UPDATE runs SET state='failed',error='export_failed' WHERE id=?", (run["id"],))
            elif job.get("status", {}).get("succeeded"):
                self.db.execute("UPDATE batches SET state='failed',error='delivery_failed' WHERE id=?", (batch["id"],))
                self.db.execute("UPDATE runs SET state='failed',error='delivery_failed' WHERE id=?", (run["id"],))
            else:
                state = "exporting" if job.get("status", {}).get("active") else "queued"
                self.db.execute("UPDATE batches SET state=? WHERE id=?", (state, batch["id"]))
            self.db.commit()
            return
        next_batch = self.db.execute(
            "SELECT * FROM batches WHERE run_id=? AND state='pending' ORDER BY ordinal LIMIT 1",
            (run["id"],),
        ).fetchone()
        if next_batch:
            self._submit(run, next_batch)
        elif all(b["state"] in ("ready", "released") for b in batches):
            self.db.execute("UPDATE runs SET state='completed',expires=? WHERE id=?",
                            (time.time() + 7 * 86400, run["id"]))
            self.db.commit()

    def _advance(self):
        for run in self.db.execute("SELECT * FROM runs").fetchall():
            self._advance_run(run)

    def start(self, owner, value):
        run_id, arguments = export_arguments(value)
        encoded = json.dumps(arguments, sort_keys=True)
        with self.lock:
            self._advance()
            prior = self.db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if prior:
                if prior["owner"] != owner:
                    raise ApiError(404, "not_found")
                if prior["arguments"] != encoded:
                    raise ApiError(409, "conflict")
                return self._report(prior)
            if not self.connection(owner)["connected"]:
                raise ApiError(409, "not_connected")
            if self.db.execute("SELECT 1 FROM runs WHERE owner=? AND state='running'", (owner,)).fetchone():
                raise ApiError(409, "busy")
            if self.db.execute("SELECT count(*) FROM runs WHERE state='running'").fetchone()[0] >= 8:
                raise ApiError(429, "busy")
            start, end = date.fromisoformat(arguments["after"]), date.fromisoformat(arguments["before"])
            now = time.time()
            self.db.execute("INSERT INTO runs VALUES (?,?,?,?,?,?,?)",
                            (run_id, owner, encoded, "running", None, now + 30 * 86400, now))
            ordinal = 0
            while start < end:
                boundary = min(start + timedelta(days=BATCH_DAYS), end)
                self.db.execute("INSERT INTO batches (id,run_id,ordinal,after,before,state) VALUES (?,?,?,?,?,'pending')",
                                (str(uuid.uuid4()), run_id, ordinal, start.isoformat(), boundary.isoformat()))
                start, ordinal = boundary, ordinal + 1
            self.db.commit()
            self._advance_run(self._owned(owner, run_id))
            return self._report(self._owned(owner, run_id))

    def report(self, owner, run_id):
        with self.lock:
            self._advance()
            return self._report(self._owned(owner, run_id))

    def latest(self, owner):
        with self.lock:
            self._advance()
            run = self.db.execute("SELECT * FROM runs WHERE owner=? ORDER BY created DESC LIMIT 1", (owner,)).fetchone()
            return {"job": self._report(run) if run else None}

    def _cancel(self, run):
        for batch in self._batches(run["id"]):
            if batch["state"] in ("starting", "queued", "exporting"):
                self.kube.request("DELETE", "jobs", "export-" + batch["id"],
                                  {"propagationPolicy": "Foreground"}, missing_ok=True)
        self.db.execute("UPDATE runs SET state='cancelled',expires=? WHERE id=?",
                        (time.time() + 7 * 86400, run["id"]))
        self.db.execute("UPDATE batches SET state='cancelled' WHERE run_id=? AND state IN ('pending','starting','queued','exporting')", (run["id"],))
        self.db.commit()

    def cancel(self, owner, run_id):
        with self.lock:
            self._cancel(self._owned(owner, run_id))
            return self._report(self._owned(owner, run_id))

    def resume(self, owner, run_id):
        with self.lock:
            self._advance()
            run = self._owned(owner, run_id)
            if run["state"] != "failed":
                raise ApiError(409, "not_failed")
            if not self.connection(owner)["connected"]:
                raise ApiError(409, "not_connected")
            failed = self.db.execute("SELECT * FROM batches WHERE run_id=? AND state='failed' ORDER BY ordinal LIMIT 1", (run_id,)).fetchone()
            if not failed or failed["error"] == "single_day_limit":
                raise ApiError(409, "cannot_resume")
            self.kube.request("DELETE", "jobs", "export-" + failed["id"],
                              {"propagationPolicy": "Foreground"}, missing_ok=True)
            # A new batch ID avoids Kubernetes deletion races and stale delivery tokens.
            self.db.execute("DELETE FROM batches WHERE id=?", (failed["id"],))
            self.db.execute("INSERT INTO batches (id,run_id,ordinal,after,before,state) VALUES (?,?,?,?,?,'pending')",
                            (str(uuid.uuid4()), run_id, failed["ordinal"], failed["after"], failed["before"]))
            self.db.execute("UPDATE runs SET state='running',error=NULL WHERE id=?", (run_id,))
            self.db.commit()
            self._advance_run(self._owned(owner, run_id))
            return self._report(self._owned(owner, run_id))

    def validate_delivery(self, batch_id, token):
        with self.lock:
            batch = self.db.execute("SELECT * FROM batches WHERE id=?", (batch_id,)).fetchone()
            if not batch or not batch["delivery_hash"] or not hmac.compare_digest(
                batch["delivery_hash"], hashlib.sha256(token.encode()).hexdigest()
            ):
                raise ApiError(403, "forbidden")
            run = self.db.execute("SELECT * FROM runs WHERE id=?", (batch["run_id"],)).fetchone()
            if not run or run["state"] not in ("running", "completed") or batch["state"] not in ("starting", "queued", "exporting", "ready"):
                raise ApiError(410, "expired")
            return batch

    def deliver(self, batch_id, token, body, too_large=False):
        with self.lock:
            batch = self.validate_delivery(batch_id, token)
            if batch["state"] == "ready":
                if batch["archive"] != body:
                    raise ApiError(409, "conflict")
                return
            if too_large or len(body) > MAX_BYTES:
                self._split(batch)
            else:
                try:
                    archive = json.loads(body)
                    arguments = json.loads(self.db.execute(
                        "SELECT arguments FROM runs WHERE id=?", (batch["run_id"],)
                    ).fetchone()[0])
                    if archive["channel"]["id"] != arguments["channelId"] or not isinstance(archive["messages"], list):
                        raise ValueError()
                except (ValueError, KeyError, TypeError):
                    raise ApiError(400, "invalid") from None
                stored = self.db.execute("SELECT coalesce(sum(length(archive)),0) FROM batches").fetchone()[0]
                if stored + len(body) > MAX_STORED_BYTES:
                    self.db.execute("UPDATE batches SET state='failed',error='storage_full' WHERE id=?", (batch_id,))
                    self.db.execute("UPDATE runs SET state='failed',error='storage_full' WHERE id=?", (batch["run_id"],))
                else:
                    self.db.execute("UPDATE batches SET state='ready',archive=?,error=NULL WHERE id=?", (body, batch_id))
                    self.db.execute("UPDATE runs SET expires=? WHERE id=?",
                                    (time.time() + 30 * 86400, batch["run_id"]))
            self.db.commit()
            self._advance_run(self.db.execute("SELECT * FROM runs WHERE id=?", (batch["run_id"],)).fetchone())

    def result(self, owner, run_id, batch_id=None):
        with self.lock:
            run = self._owned(owner, run_id)
            batch = self._batch(batch_id) if batch_id else None
            if batch and batch["run_id"] != run_id:
                raise ApiError(404, "not_found")
            if not batch:
                batch = self.db.execute(
                    "SELECT * FROM batches WHERE run_id=? AND state='ready' ORDER BY ordinal LIMIT 1",
                    (run_id,),
                ).fetchone()
            if not batch or batch["state"] != "ready":
                raise ApiError(409, "not_ready")
            return {"archive": bytes(batch["archive"]).decode()}

    def release(self, owner, run_id, batch_id):
        with self.lock:
            self._owned(owner, run_id)
            batch = self._batch(batch_id)
            if batch["run_id"] != run_id:
                raise ApiError(404, "not_found")
            if batch["state"] == "released":
                return self.report(owner, run_id)
            if batch["state"] != "ready":
                raise ApiError(409, "not_ready")
            self.db.execute("UPDATE batches SET state='released',archive=NULL WHERE id=?", (batch_id,))
            self.db.commit()
            return self.report(owner, run_id)

    def cleanup(self):
        with self.lock:
            self._advance()
