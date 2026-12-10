"""Kubernetes transport. Only the dedicated export namespace is accessible."""
import json
import os
import ssl
import urllib.error
import urllib.request
from pathlib import Path

from service import ApiError


class Kubernetes:
    def __init__(self):
        directory = Path("/var/run/secrets/kubernetes.io/serviceaccount")
        self.token_file = directory / "token"
        self.context = ssl.create_default_context(cafile=str(directory / "ca.crt"))
        self.base = "https://kubernetes.default.svc"
        self.namespace = os.environ.get("EXPORT_NAMESPACE", "macro-discord-export")

    def request(self, method, resource, name="", value=None, missing_ok=False):
        prefix = "/apis/batch/v1" if resource == "jobs" else "/api/v1"
        url = f"{self.base}{prefix}/namespaces/{self.namespace}/{resource}"
        if name:
            url += "/" + name
        body = None if value is None else json.dumps(value).encode()
        request = urllib.request.Request(url, data=body, method=method, headers={
            "Authorization": "Bearer " + self.token_file.read_text().strip(),
            "Content-Type": "application/json",
        })
        try:
            with urllib.request.urlopen(request, context=self.context, timeout=15) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if missing_ok and error.code == 404:
                return None
            raise ApiError(503, "unavailable") from None
        except (OSError, ValueError):
            raise ApiError(503, "unavailable") from None
