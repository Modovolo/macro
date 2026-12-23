"""Poll the local topology API and publish outbound snapshots; no discovery."""

import http.client
import ipaddress
import logging
import os
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request

from protocol import (AGENT_ID, TOKEN, MAX_BODY, MAX_TOPOLOGY_BODY, InvalidData,
                      decode_json, encode_json, normalize_topology)

LOG = logging.getLogger("network-collector")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def base_url(value, *, central=False):
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or parsed.path not in ("", "/")
            or any(c.isspace() for c in value)):
        raise ValueError("invalid base URL")
    if parsed.port is not None and not 1 <= parsed.port <= 65535:
        raise ValueError("invalid port")
    if central and parsed.scheme != "https":
        try:
            loopback = ipaddress.ip_address(parsed.hostname).is_loopback
        except ValueError:
            loopback = False
        if not loopback:
            raise ValueError("central service requires HTTPS except on loopback IPs")
    return value.rstrip("/")


class Collector:
    def __init__(self, local_url, central_url, agent_id, token, timeout=15):
        self.local_url = base_url(local_url) + "/api/topology"
        central = base_url(central_url, central=True)
        if not AGENT_ID.fullmatch(agent_id) or not TOKEN.fullmatch(token):
            raise ValueError("invalid collector credentials")
        if not 1 <= timeout <= 120:
            raise ValueError("invalid request timeout")
        self.publish_url = central + "/network/agents/" + agent_id + "/snapshot"
        self.token = token
        self.timeout = timeout
        # No redirects or ambient proxies: do not forward credentials to other hosts.
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), NoRedirect(),
            urllib.request.HTTPSHandler(context=ssl.create_default_context()),
        )

    def poll(self):
        request = urllib.request.Request(self.local_url, headers={"Accept": "application/json"})
        with self.opener.open(request, timeout=self.timeout) as response:
            if response.status != 200:
                raise InvalidData("unexpected topology response")
            raw = response.read(MAX_TOPOLOGY_BODY + 1)
        if len(raw) > MAX_TOPOLOGY_BODY:
            raise InvalidData("topology too large")
        return normalize_topology(decode_json(raw))

    def publish(self, snapshot):
        body = encode_json(snapshot)
        if len(body) > MAX_BODY:
            raise InvalidData("snapshot too large")
        request = urllib.request.Request(self.publish_url, data=body, method="POST", headers={
            "Authorization": "Bearer " + self.token,
            "Content-Type": "application/json",
            "Accept": "application/json",
        })
        with self.opener.open(request, timeout=self.timeout) as response:
            if response.status != 200:
                raise InvalidData("unexpected snapshot response")

    def run_once(self):
        self.publish(self.poll())


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        collector = Collector(
            os.environ.get("NETWORK_TOOL_URL", "http://127.0.0.1:8000"),
            os.environ["NETWORK_CENTRAL_URL"],
            os.environ["NETWORK_AGENT_ID"],
            os.environ["NETWORK_AGENT_TOKEN"],
            int(os.environ.get("NETWORK_REQUEST_TIMEOUT_SECONDS", "15")),
        )
        interval = int(os.environ.get("NETWORK_POLL_SECONDS", "60"))
        if not 1 <= interval <= 86400:
            raise ValueError("invalid poll interval")
    except (KeyError, ValueError, OSError):
        LOG.error("Invalid collector configuration")
        return 1
    while True:
        try:
            collector.run_once()
            LOG.info("Snapshot published")
        except urllib.error.HTTPError as exc:
            LOG.warning("Snapshot cycle failed (HTTP %d)", exc.code)
            exc.close()
        except (InvalidData, OSError, http.client.HTTPException):
            LOG.warning("Snapshot cycle failed (invalid data or transport error)")
        time.sleep(interval)


if __name__ == "__main__":
    raise SystemExit(main())
