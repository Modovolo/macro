#!/usr/bin/env python3
"""Turn upstream's generated local-stack config into k8s inputs.

Inputs (copied from macro/infra/local/generated/macro/ after
`MACRO_LOCAL_DRY_RUN=1 cargo x stack up --no-doppler ...` with a `hostname`
shim printing PUBLIC_HOST; see README.md):
  generated/local.generated.env
  generated/proxy/Caddyfile
  generated/kickstart/kickstart.json

Outputs:
  base/rendered/kustomization.yaml  Secret `macro-env` (envFrom for every service)
  base/rendered/kickstart.json    FusionAuth kickstart (ConfigMap via kustomize)
  images/proxy/Caddyfile          Caddy config baked into the proxy image
"""
import base64
import json
import os
import re
import subprocess
import sys

PUBLIC_HOST = os.environ.get("PUBLIC_HOST", "macro.modovolo.com")
ORIGIN = f"https://{PUBLIC_HOST}"
# FusionAuth's sign-in pages, which Google sends the browser back to.
AUTH_ORIGIN = os.environ.get("AUTH_ORIGIN", "https://macro-auth.modovolo.com")
HERE = os.path.dirname(os.path.abspath(__file__))
GEN = os.path.join(HERE, "generated")

# Browser-facing URLs: local stack uses host ports; here everything goes
# through the one ingress origin, with the auth service under /auth.
URL_REWRITES = [
    (f"https://{PUBLIC_HOST}:8090", ORIGIN),
    ("https://localhost:8090", ORIGIN),
    ("wss://localhost:8090", f"wss://{PUBLIC_HOST}"),
    ("http://localhost:8080/", f"{ORIGIN}/auth/"),
    ("http://localhost:3000/app", f"{ORIGIN}/app"),
]
ENV_OVERRIDES = {
    "BASE_URL": f"{ORIGIN}/auth",
    "GITHUB_SYNC_APP_URL": f"{ORIGIN}/auth",
    # Caddy speaks plain HTTP in-cluster (TLS ends at the ingress).
    "OVERRIDE_EMAIL_SERVICE_URL": "http://proxy:8090/email",
    "OVERRIDE_SYNC_SERVICE_URL": "http://sync-service:8787",
    "OVERRIDE_LEXICAL_SERVICE_URL": "http://lexical-service:8096",
    # Compose-only bits that make no sense in k8s.
    "COMPOSE_PROJECT_NAME": "macro",
    "FUSIONAUTH_PUBLIC_URL": AUTH_ORIGIN,
    # The print fleet the Fleet page shows. Users connect it as an MCP server.
    "PARTFINDER_MCP_URL": "https://partfinder.modovolo.com/api/mcp",
    "FLEET_MCP_URL": "https://fleet.modovolo.com/api/mcp",
}
# Use real Google, omit obsolete RSA signing material and local-only connector
# and RPC stubs (no deployed service currently consumes internal RPC credentials).
ENV_DROP = re.compile(r"OVERRIDE_GMAIL_API_URL|OVERRIDE_GOOGLE_(?!GENERATIVE_AI).*"
                      r"|INTERNAL_RPC_.*|MACRO_LOCAL_CONNECTOR.*|PASSWORDS_JWT_SIGNING_KEY")

# Upstream's values for these are public, so they never reach the cluster: the
# Secret `macro-private` (ci/make_secrets.py) supplies them. Keys in one group share a value.
PRIVATE_GROUPS = [
    ["INTERNAL_API_SECRET_KEY", "INTERNAL_API_KEY", "INTERNAL_AUTH_KEY", "SERVICE_INTERNAL_AUTH_KEY",
     "AUTHENTICATION_SERVICE_SECRET_KEY", "DOCUMENT_STORAGE_SERVICE_AUTH_KEY", "DSS_INTERNAL_AUTH_KEY",
     "SYNC_SERVICE_AUTH_KEY"],
    ["DOCUMENT_PERMISSION_JWT", "DOCUMENT_PERMISSIONS_SECRET"],
    ["JWT_SECRET_KEY"],
    ["FUSIONAUTH_API_KEY", "FUSIONAUTH_API_KEY_SECRET_KEY"],
    ["FUSIONAUTH_CLIENT_SECRET_KEY"],
    ["FUSIONAUTH_ADMIN_PASSWORD"],
    ["ACCOUNT_LINK_STATE_SECRET"],
    ["URL_SIGNING_HMAC"],
    ["INTERNAL_CALL_SECRET"],
    ["GITHUB_INSTALLATION_STATE_SECRET"],
    ["GITHUB_WEBHOOK_SECRET_KEY"],
    ["CAL_WEBHOOK_SECRET_KEY"],
    ["STRIPE_WEBHOOK_SECRET_KEY"],
    ["PIPEDREAM_WEBHOOK_SECRET"],
    ["CALENDAR_WATCH_TOKEN"],
    ["TEAMMATES_OPERATOR_KEY"],
    ["DEADSIMPLE_WEBHOOK_SECRET"],
]
PUBLIC_PRIVATE_DEFAULTS = {
    "TEAMMATES_OPERATOR_KEY": "local-teammates-operator-key",
    "DEADSIMPLE_WEBHOOK_SECRET": "fake-vendor-webhook-secret-not-live",
}
PRIVATE_RSA = ("MACRO_API_TOKEN_PRIVATE_SECRET_KEY", "MACRO_API_TOKEN_PUBLIC_KEY")
PRIVATE_GOOGLE = ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET_KEY")
PRIVATE = {k for g in PRIVATE_GROUPS for k in g} | {*PRIVATE_RSA, *PRIVATE_GOOGLE}
# Never set OTEL_EXPORTER_OTLP_ENDPOINT, not even to "": the Rust services
# panic on an empty endpoint (silently, before logging is up). Unset = no traces.
# Underscore compose names Caddy uses -> k8s Service names (DNS-1035).
UNDERSCORE_HOST = re.compile(r"\b([a-z0-9]+(?:_[a-z0-9]+)+):(\d+)")


def rewrite(s: str) -> str:
    for a, b in URL_REWRITES:
        s = s.replace(a, b)
    return s


def unescape(v: str) -> str:
    if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
        v = v[1:-1]
        out, i = [], 0
        while i < len(v):
            c = v[i]
            if c == "\\" and i + 1 < len(v):
                n = v[i + 1]
                out.append({"n": "\n", "t": "\t", '"': '"', "\\": "\\"}.get(n, "\\" + n))
                i += 2
            else:
                out.append(c)
                i += 1
        return "".join(out)
    return v


def render_env() -> None:
    env = {}
    with open(os.path.join(GEN, "local.generated.env")) as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k] = rewrite(unescape(v))
    env.update(ENV_OVERRIDES)
    env = {k: v for k, v in env.items() if k not in PRIVATE and not ENV_DROP.fullmatch(k)}
    os.makedirs(os.path.join(HERE, "base/rendered"), exist_ok=True)
    # A generated (hash-suffixed) Secret: `kubectl apply` never deletes keys dropped
    # from a fixed-name Secret's stringData, and a new name also rolls the pods.
    with open(os.path.join(HERE, "base/rendered/kustomization.yaml"), "w") as f:
        f.write("# GENERATED by render.py from upstream's local-stack env. Test-only secrets.\n")
        f.write("apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n")
        f.write("secretGenerator:\n  - name: macro-env\n    literals:\n")
        for k in sorted(env):
            f.write(f"      - {json.dumps(k + '=' + env[k])}\n")
    print(f"env: {len(env)} keys")


def render_kickstart() -> None:
    with open(os.path.join(GEN, "kickstart/kickstart.json")) as f:
        doc = json.loads(rewrite(f.read()))
    secret = "#{{ENV.{}}}".format  # FusionAuth fills these in from its environment
    doc["apiKeys"][0]["key"] = secret("FUSIONAUTH_API_KEY")
    seen = set()
    for req in doc["requests"]:
        body = req["body"]
        if "key" in body:
            body["key"]["secret"] = secret("JWT_SECRET_KEY")
            seen.add("key")
        elif "application" in body:
            body["application"]["oauthConfiguration"]["clientSecret"] = secret("FUSIONAUTH_CLIENT_SECRET_KEY")
            # This build returns email sign-in codes to the browser, so anyone could
            # sign in as anyone. Google is the only way in.
            body["application"]["passwordlessConfiguration"]["enabled"] = False
            seen.add("application")
        elif "registration" in body:
            body["user"]["password"] = secret("FUSIONAUTH_ADMIN_PASSWORD")
            seen.add("admin")
        elif "webhook" in body:
            body["webhook"]["headers"] = {"x-internal-auth-key": secret("INTERNAL_API_SECRET_KEY")}
            seen.add("webhook")
        elif "identityProvider" in body:
            idp = body["identityProvider"]
            idp["debug"] = False  # debug logs tokens
            if idp["name"] in ("google", "google_gmail"):
                idp["oauth2"].update({
                    "authorization_endpoint": "https://accounts.google.com/o/oauth2/v2/auth?prompt=consent&access_type=offline",
                    "token_endpoint": "https://oauth2.googleapis.com/token",
                    "userinfo_endpoint": "https://openidconnect.googleapis.com/v1/userinfo",
                    "client_id": secret("GOOGLE_CLIENT_ID"),
                    "client_secret": secret("GOOGLE_CLIENT_SECRET_KEY"),
                })
            else:  # an emulator would let people in as its made-up users
                idp["enabled"] = False
                # With an issuer, FusionAuth refuses the provider unless the emulator is
                # already up. macro-init waits for this one to exist.
                if idp["oauth2"].pop("issuer", None):
                    idp["oauth2"].update({f"{e}_endpoint": f"https://disabled.invalid/{e}"
                                          for e in ("authorization", "token", "userinfo")})
            seen.add(idp["name"])
    missing = {"key", "application", "admin", "webhook", "google", "google_gmail"} - seen
    if missing:
        sys.exit(f"kickstart layout changed: {missing} not found")
    with open(os.path.join(HERE, "base/rendered/kickstart.json"), "w") as f:
        json.dump(doc, f, indent=2)
        f.write("\n")


def render_caddyfile() -> None:
    with open(os.path.join(GEN, "proxy/Caddyfile")) as f:
        text = f.read()
    # Keep only the main site block: drop the *.preview.localhost and the
    # computer-gateway blocks (no agent computers / previews in k8s).
    cut = text.find("\nhttps://*.preview.localhost")
    if cut == -1:
        sys.exit("Caddyfile layout changed: preview block not found")
    text = text[:cut] + "\n"
    text = re.sub(r"^\s*tls /etc/caddy/certs/\S+ \S+\n", "", text, flags=re.M)
    text = text.replace(":{$PROXY_PORT} {", ":8090 {", 1)
    text = text.replace(":8090 {", """:8090 {
    handle_path /discord-export/* {
        reverse_proxy discord-export.macro-discord-export.svc:80
    }
    # Non-secret integration settings, served only on this origin.
    handle /govlove-integration/configuration {
        @cross_origin header Origin *
        route {
            respond @cross_origin 403
            header Cache-Control "no-store"
            header Content-Type "application/json"
            rewrite * /configuration.json
            root * /etc/macro/govlove-integration
            file_server
        }
    }
    # Private project index. The blocks below answer any origin with CORS, so
    # refuse cross-origin reads here: same-origin GETs send no Origin.
    handle_path /project-dex-data/* {
        @cross_origin header Origin *
        respond @cross_origin 403
        rewrite * /dex{uri}
        reverse_proxy portal-web.portal.svc:80 {
            header_up -Cookie
            header_up -Authorization
        }
    }""", 1)
    # Real client IPs come from the ingress.
    text = text.replace("    admin off\n", "    admin off\n    servers {\n        trusted_proxies static private_ranges\n    }\n", 1)
    text = UNDERSCORE_HOST.sub(lambda m: f"{m.group(1).replace('_', '-')}:{m.group(2)}", text)
    if "{$" in text:
        sys.exit("Caddyfile still references env placeholders")
    os.makedirs(os.path.join(HERE, "images/proxy"), exist_ok=True)
    with open(os.path.join(HERE, "images/proxy/Caddyfile"), "w") as f:
        f.write("# GENERATED by render.py from upstream's local-stack Caddyfile.\n" + text)


def check_private() -> None:
    result = subprocess.run(
        ["kubectl", "-n", "macro", "get", "secret", "macro-private", "-o", "json"],
        check=True, stdout=subprocess.PIPE, text=True,
    )
    data = json.loads(result.stdout).get("data", {})
    missing = sorted(k for k in PRIVATE if not base64.b64decode(data.get(k, "")).strip())
    if missing:
        sys.exit(f"macro-private missing or empty keys: {', '.join(missing)}; run ci/make_secrets.py")
    unsafe = sorted(k for k, v in PUBLIC_PRIVATE_DEFAULTS.items()
                    if base64.b64decode(data[k]).strip() == v.encode())
    if unsafe:
        sys.exit(f"macro-private contains public defaults: {', '.join(unsafe)}; replace them before deploying")
    print("macro-private: required keys present")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-private"]:
        check_private()
    else:
        render_env()
        render_kickstart()
        render_caddyfile()
