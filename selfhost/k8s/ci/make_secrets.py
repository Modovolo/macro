#!/usr/bin/env python3
"""Create or complete the Secret `macro-private`: random keys plus the Google OAuth client.

Keeps every value already there, so it is safe to re-run. `--google` asks for the
Google client again. Values go to kubectl on stdin and are never printed.
FusionAuth copies most of them into its database on first start only.
"""
import base64
import getpass
import json
import os
import secrets
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import render  # noqa: E402

NS, NAME = "macro", "macro-private"


def run(*cmd: str, stdin: str = "") -> str:
    return subprocess.run(cmd, input=stdin, check=True, stdout=subprocess.PIPE, text=True).stdout


found = run("kubectl", "-n", NS, "get", "secret", NAME, "--ignore-not-found", "-o", "json")
data = {k: base64.b64decode(v).decode() for k, v in json.loads(found)["data"].items()} if found else {}

for group in render.PRIVATE_GROUPS:
    value = next((data[k] for k in group if k in data), None) or secrets.token_hex(32)
    data.update(dict.fromkeys(group, value))

# Not in render.py's groups, where a change rebuilds every image. Services read this
# Secret after macro-env, so it replaces upstream's public value.
data.setdefault("LIVEKIT_API_SECRET", secrets.token_hex(32))

private, public = render.PRIVATE_RSA
if private not in data:
    data[private] = run("openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048")
    data[public] = run("openssl", "pkey", "-pubout", stdin=data[private])

client_id, client_secret = render.PRIVATE_GOOGLE
if "--google" in sys.argv or client_id not in data:
    data[client_id] = input("Google client ID: ").strip()
    data[client_secret] = getpass.getpass("Google client secret (hidden): ").strip()
    if not data[client_id].endswith(".apps.googleusercontent.com") or not data[client_secret]:
        sys.exit("That doesn't look like a Google OAuth client; nothing was saved.")

run("kubectl", "apply", "--server-side", "--force-conflicts", "-f", "-", stdin=json.dumps({
    "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
    "metadata": {"name": NAME, "namespace": NS}, "stringData": data}))
print(f"saved {len(data)} values to secret {NS}/{NAME}")
