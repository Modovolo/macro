"""Smoke-test the public login gate without following redirects or logging secrets."""

import subprocess
from email.parser import Parser
from urllib.parse import parse_qs, urlsplit

HOST = "https://macro.modovolo.com"


def check(path, mode, status, upgrade=False):
    args = ["--http1.1", "-H", "Connection: Upgrade", "-H", "Upgrade: websocket"] if upgrade else [
        "--http2", "-H", f"Sec-Fetch-Mode: {mode}"
    ]
    response = subprocess.check_output([
        "curl", "-q", "-sS", "--max-time", "15",
        "--suppress-connect-headers", "-D", "-", "-o", "/dev/null", *args, HOST + path,
    ], text=True)
    first, fields = response.split("\n", 1)
    headers = Parser().parsestr(fields)
    cookies = headers.get_all("Set-Cookie", [])
    print(mode, path, first, len(cookies), "cookies")
    if first.split()[1] != str(status) or (not upgrade and not first.startswith("HTTP/2 ")):
        raise SystemExit("Unexpected status or protocol")
    if status == 401:
        if cookies or "Location" in headers:
            raise SystemExit("Unexpected login flow")
        return
    target = urlsplit(headers.get("Location", ""))
    query = parse_qs(target.query)
    if (target.scheme != "https" or target.netloc != "ghn.modovolo.com"
            or target.path != "/realms/workspace/protocol/openid-connect/auth"
            or query.get("redirect_uri") != [HOST + "/oauth2/callback"]
            or not query.get("state")):
        raise SystemExit("Unexpected sign-in redirect")
    for name in ("OauthNonce", "CodeVerifier"):
        matches = [cookie for cookie in cookies if cookie.startswith(name)]
        if not matches or any("max-age=300" not in {attr.strip().lower() for attr in c.split(";")} for c in matches):
            raise SystemExit("Unexpected login cookie lifetime")


if __name__ == "__main__":
    check("/", "navigate", 302)
    check("/harness", "navigate", 302)
    check("/app/manifest.json", "cors", 401)
    for mode in ("cors", "no-cors", "same-origin", "websocket"):
        check("/dss/", mode, 401)
    check("/websocket", "upgrade", 401, upgrade=True)
    check("/oauth2/callback", "navigate", 401)
