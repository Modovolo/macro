#!/usr/bin/env python3
"""Create or complete the Secret `macro-private`: random keys plus the Google OAuth client.

Keeps existing nonempty values except known public defaults, so it is safe to
re-run. `--google` asks for the
Google client again. `--ai` asks for model provider keys (blank keeps the current
one) and restarts the services so they pick them up. Values go to kubectl on
stdin and are never printed. FusionAuth copies most of them into its database on
first start only.
"""
import base64
import getpass
import json
import os
import secrets
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import gen_services  # noqa: E402
import render  # noqa: E402

NS, NAME = "macro", "macro-private"
# Upstream's values for these are placeholders, and its Gemini calls go to
# `model-emulator`. A real key here replaces both.
AI_KEYS = {
    "GOOGLE_GENERATIVE_AI_API_KEY": "Gemini (the free plan's model, and compaction and routines)",
    "ANTHROPIC_API_KEY": "Anthropic (Claude models)",
    "OPENAI_API_KEY": "OpenAI (GPT models, the reply opener)",
    "FIREWORK_API_KEY": "Fireworks (open models, universal input)",
    "CEREBRAS_API_KEY": "Cerebras",
    "TAVILY_API_KEY": "Tavily (web search)",
}
GEMINI_URL = ("OVERRIDE_GOOGLE_GENERATIVE_AI_API_URL", "https://generativelanguage.googleapis.com")


def run(*cmd: str, stdin: str = "") -> str:
    return subprocess.run(cmd, input=stdin, check=True, stdout=subprocess.PIPE, text=True).stdout


found = run("kubectl", "-n", NS, "get", "secret", NAME, "--ignore-not-found", "-o", "json")
data = {k: base64.b64decode(v).decode() for k, v in json.loads(found)["data"].items()} if found else {}

for group in render.PRIVATE_GROUPS:
    value = next((data[k] for k in group if data.get(k, "").strip()), None)
    if value is None or any(value.strip() == render.PUBLIC_PRIVATE_DEFAULTS.get(k) for k in group):
        value = secrets.token_hex(32)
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

if "--ai" in sys.argv:
    print("Model provider keys. Blank keeps the current value.")
    for key, what in AI_KEYS.items():
        value = getpass.getpass(f"{what}{' [set]' if key in data else ''}: ").strip()
        if value:
            data[key] = value
    if "GOOGLE_GENERATIVE_AI_API_KEY" in data:
        data[GEMINI_URL[0]] = GEMINI_URL[1]

run("kubectl", "apply", "--server-side", "--force-conflicts", "-f", "-", stdin=json.dumps({
    "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
    "metadata": {"name": NAME, "namespace": NS}, "stringData": data}))
print(f"saved {len(data)} values to secret {NS}/{NAME}")
if "--ai" in sys.argv:
    # Pods read envFrom only at start.
    names = [f"deploy/{svc[0]}" for svc in gen_services.SVC if not svc[0].endswith("emulator")]
    run("kubectl", "-n", NS, "rollout", "restart", *names)
    print(f"restarted {len(names)} services")
