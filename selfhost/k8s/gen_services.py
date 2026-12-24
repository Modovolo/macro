#!/usr/bin/env python3
"""Generate base/services.yaml: one Deployment + Service per app service.

Mirrors the app services in docker/docker-compose.yml (+ the generated
override's commands). Service names are the hyphenated compose aliases every
URL in the env already uses.
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# name, image, command, ports, health path (None = tcp / no probe), extra env, mem limit
RUST = "macro-services"
SVC = [
    ("authentication-service", RUST, ["/app/out/authentication_service"], [8080], "/health"),
    ("connection-gateway", RUST, ["/app/out/connection_gateway_service"], [8080], "/health"),
    ("contacts-service", RUST, ["/app/out/contacts_service"], [8080], "/health"),
    ("document-storage-service", RUST, ["/app/out/document_storage_service"], [8080], "/health"),
    ("event-stream-service", RUST, ["/app/out/event_stream_service"], [8080], "/health"),
    ("document-upload-finalizer", RUST, ["/app/out/document_upload_finalizer_local_worker"], [], None),
    ("email-service", RUST, ["/app/out/email_service"], [8080], "/health"),
    ("email-pubsub-workers", RUST, ["/app/out/pubsub_workers"], [], None),
    ("calendar-service", RUST, ["/app/out/calendar_service"], [8080], "/health"),
    ("notification-service", RUST, ["/app/out/notification_service"], [8080], "/health"),
    ("search-processing-service", RUST, ["/app/out/search_processing_service"], [8080], "/health"),
    ("agent-harness-service", RUST, ["/app/out/agent_harness_service"], [8080, 8102, 8111], "tcp"),
    ("whatsapp-session-service", RUST, ["/app/out/whatsapp_session_service"], [8080], "/health"),
    ("static-file-service", RUST, ["/app/out/static_file_service"], [8080], "/api/health"),
    ("unfurl-service", RUST, ["/app/out/unfurl_service"], [8080], "/health"),
    ("image-proxy-service", RUST, ["/app/out/image_proxy_service"], [8080], "/health"),
    # Local stand-ins for third parties (see docs/development/running-locally.md).
    ("gmail-emulator", RUST, ["/app/out/gmail_emulator", "--listen", "0.0.0.0:8080",
        "--seed", "/etc/emulator/gmail-seed.yaml",
        "--push-endpoint", "http://email-service:8080/gmail/webhook"], [8080], "tcp"),
    ("outlook-emulator", RUST, ["/app/out/outlook_emulator", "--listen", "0.0.0.0:8080",
        "--seed", "/etc/emulator/outlook-seed.yaml", "--public-url", "http://outlook-emulator:8080",
        "--browser-url", "http://localhost:8481", "--trust-certificate", "/etc/emulator/ca.pem"], [8080], "tcp"),
    ("model-emulator", RUST, ["/app/out/model_emulator", "--listen", "0.0.0.0:8080"], [8080], "tcp"),
    ("capsolver-emulator", RUST, ["/app/out/capsolver_emulator", "--listen", "0.0.0.0:8080"], [8080], "tcp"),
    ("agent-mailbox-fake-vendor", RUST, ["/app/out/agent_mailbox_fake_vendor", "--listen", "0.0.0.0:8080",
        "--admin-key", "dse_fake_not_live", "--webhook-url",
        "http://email-service:8080/email/agent-mailbox/webhooks/deadsimple"], [8080], "tcp"),
    # JS/worker services (upstream Dockerfiles).
    ("sync-service", "macro-sync", None, [8787], "/health"),
    ("websocket-service", "macro-websocket", None, [6969], "tcp"),
    ("lexical-service", "macro-lexical", None, [8096], "/health"),
    ("ai-editing-worker", "macro-ai-editing", None, [8933], "tcp"),
]
EXTRA_ENV = {
    "authentication-service": {"POSTHOG_API_KEY": ""},
    # Also handed to browsers, so it must be the public address.
    "document-storage-service": {"LIVEKIT_SERVER_URL": "wss://macro.modovolo.com"},
    "lexical-service": {"PORT": "8096", "SYNC_SERVICE_URL": "http://sync-service:8787"},
    "sync-service": {"OTEL_EXPORTER_OTLP_ENDPOINT": ""},
}
# Sized from `kubectl top` (Dec 2026): request ~= observed use + 20%, limit well above peak.
MEM_LIMIT = {"sync-service": "1536Mi", "ai-editing-worker": "1536Mi", "agent-harness-service": "1Gi",
             "search-processing-service": "1Gi", "lexical-service": "1Gi", "document-storage-service": "1Gi"}
DEFAULT_REQ = ("20m", "64Mi")
REQUESTS = {  # name: (cpu, memory); everything else gets 20m/64Mi
    "ai-editing-worker": ("50m", "1Gi"), "sync-service": ("20m", "1Gi"),
    "document-storage-service": ("50m", "576Mi"), "email-pubsub-workers": ("150m", "384Mi"),
    "agent-harness-service": ("20m", "320Mi"), "search-processing-service": ("20m", "192Mi"),
    "calendar-service": ("80m", "128Mi"), "lexical-service": ("20m", "128Mi"),
    "email-service": ("20m", "96Mi"), "notification-service": ("20m", "96Mi"),
}
EMULATOR_FILES = {"gmail-emulator", "outlook-emulator"}
# Services with their own disk: name -> (claim, mount path). ReadWriteOnce, so
# these are replaced rather than rolled.
VOLUMES = {
    "sync-service": ("sync-state", "/app/.wrangler/state"),
    "agent-harness-service": ("agent-git-repos", "/data/agent-git"),  # REPO_STORAGE_ROOT
}


def q(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def deployment(name, image, command, ports, health):
    out = []
    if ports:
        out += ["---", "apiVersion: v1", "kind: Service", f"metadata: {{name: {name}}}", "spec:",
                f"  selector: {{app: {name}}}", "  ports:"]
        out += [f"    - {{name: p{p}, port: {p}}}" for p in ports]
    out += ["---", "apiVersion: apps/v1", "kind: Deployment", f"metadata: {{name: {name}}}", "spec:",
            "  replicas: 1",
            *(["  strategy: {type: Recreate}"] if name in VOLUMES else []),
            f"  selector: {{matchLabels: {{app: {name}}}}}", "  template:",
            f"    metadata: {{labels: {{app: {name}}}}}", "    spec:", "      containers:",
            f"        - name: {name}", f"          image: {image}"]
    if command:
        out.append("          command: [" + ", ".join(q(c) for c in command) + "]")
    out.append("          envFrom: [{secretRef: {name: macro-env}}, {secretRef: {name: macro-private}}]")
    env = EXTRA_ENV.get(name)
    required_secrets = {
        "agent-harness-service": {"TEAMMATES_OPERATOR_KEY": "TEAMMATES_OPERATOR_KEY"},
        "email-service": {"DEADSIMPLE_WEBHOOK_SECRET": "DEADSIMPLE_WEBHOOK_SECRET"},
        "agent-mailbox-fake-vendor": {"FAKE_VENDOR_WEBHOOK_SECRET": "DEADSIMPLE_WEBHOOK_SECRET"},
    }.get(name, {})
    if env or required_secrets:
        out.append("          env:")
        out += [f"            - {{name: {k}, value: {q(v)}}}" for k, v in (env or {}).items()]
        out += [f"            - name: {k}\n              valueFrom: {{secretKeyRef: {{name: macro-private, key: {v}}}}}"
                for k, v in required_secrets.items()]
    if ports:
        out.append("          ports: [" + ", ".join(f"{{containerPort: {p}}}" for p in ports) + "]")
    if health:
        probe = (f"tcpSocket: {{port: {ports[0]}}}" if health == "tcp"
                 else f"httpGet: {{path: {health}, port: {ports[0]}}}")
        out += ["          readinessProbe:", f"            {probe}",
                "            periodSeconds: 10", "            failureThreshold: 6"]
    out += ["          resources:", f"            requests: {{cpu: {REQUESTS.get(name, DEFAULT_REQ)[0]}, memory: {REQUESTS.get(name, DEFAULT_REQ)[1]}}}",
            f"            limits: {{memory: {MEM_LIMIT.get(name, '512Mi')}}}"]
    mounts, vols = [], []
    if name in EMULATOR_FILES:
        mounts.append("            - {name: emulator, mountPath: /etc/emulator}")
        vols.append("        - {name: emulator, configMap: {name: emulator-files}}")
    if name in VOLUMES:
        claim, path = VOLUMES[name]
        mounts.append(f"            - {{name: state, mountPath: {path}}}")
        vols.append(f"        - {{name: state, persistentVolumeClaim: {{claimName: {claim}}}}}")
    if name == "agent-harness-service":
        mounts.append("            - {name: part-review, mountPath: /run/project-dex-review, readOnly: true}")
        vols[:0] = [
            "        - name: part-review",
            "          projected:",
            "            sources:",
            "              - configMap: {name: large-marg-macro, optional: true}",
            "              - secret: {name: large-marg-macro, optional: true}",
            "              - secret: {name: large-marg-control, optional: true, items: [{key: operators.json, path: operators.json}]}",
        ]
    if mounts:
        out += ["          volumeMounts:", *mounts, "      volumes:", *vols]
    return out


def main():
    lines = ["# GENERATED by gen_services.py — edit that, not this."]
    for s in SVC:
        lines += deployment(*s)
    for claim, _ in VOLUMES.values():
        lines += ["---", "apiVersion: v1", "kind: PersistentVolumeClaim", f"metadata: {{name: {claim}}}",
                  "spec:", "  accessModes: [ReadWriteOnce]", "  resources: {requests: {storage: 10Gi}}"]
    with open(os.path.join(HERE, "base/services.yaml"), "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"{len(SVC)} services")


if __name__ == "__main__":
    main()
