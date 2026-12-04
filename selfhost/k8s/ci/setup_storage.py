#!/usr/bin/env python3
"""Create Macro's buckets on Linode Object Storage and the Secret `macro-storage`.

Safe to re-run: it keeps the saved key and adds buckets upstream has introduced.
`--new-key` asks for the key again, e.g. to swap in one limited to these buckets.
Secrets go to curl and kubectl on stdin and are never printed.
"""
import base64
import getpass
import json
import os
import re
import subprocess
import sys
import time

NS, NAME, FILE = "macro", "macro-storage", "s3proxy.properties"
ENV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../generated/local.generated.env")


def run(*cmd: str, stdin: str = "") -> str:
    return subprocess.run(cmd, input=stdin, check=True, stdout=subprocess.PIPE, text=True).stdout


with open(ENV) as f:
    buckets = sorted(set(re.findall(r'^\w*BUCKET(?:_NAME)?="?([^"\n]+)', f.read(), re.M)))

found = run("kubectl", "-n", NS, "get", "secret", NAME, "--ignore-not-found", "-o", "json")
conf = {}
if found:
    text = base64.b64decode(json.loads(found)["data"][FILE]).decode()
    conf = dict(line.split("=", 1) for line in text.splitlines())

alias = "s3proxy.alias-blobstore."
if not conf:
    host = input("S3 endpoint hostname, e.g. us-southeast-1.linodeobjects.com: ").strip()
    if not re.fullmatch(r"[a-z0-9-]+\.linodeobjects\.com", host):
        sys.exit("That isn't a Linode endpoint hostname; nothing was saved.")
    prefix = input("Bucket name prefix [modovolo-macro]: ").strip() or "modovolo-macro"
    conf = {
        "s3proxy.endpoint": "http://127.0.0.1:8080",
        "s3proxy.authorization": "none",  # as LocalStack was; only the gateway can reach it
        "s3proxy.ignore-unknown-headers": "true",
        "s3proxy.aws-s3.chunked-encoding-enabled": "false",
        "jclouds.provider": "aws-s3",
        "jclouds.endpoint": f"https://{host}",
        "jclouds.region": host.split(".")[0],
    }
else:
    prefix = next(v.removesuffix("-" + k.removeprefix(alias)) for k, v in conf.items() if k.startswith(alias))
if "--new-key" in sys.argv or "jclouds.identity" not in conf:
    conf["jclouds.identity"] = input("Access key: ").strip()
    conf["jclouds.credential"] = getpass.getpass("Secret key (hidden): ").strip()


def s3(method: str, bucket: str) -> str:
    auth = (f'user = "{conf["jclouds.identity"]}:{conf["jclouds.credential"]}"\n'
            f'aws-sigv4 = "aws:amz:{conf["jclouds.region"]}:s3"\n')
    body, status = run("curl", "-sS", "-K", "-", "-X", method, "-w", "\n%{http_code}",
                       f"{conf['jclouds.endpoint']}/{bucket}", stdin=auth).rsplit("\n", 1)
    reason = re.search("<Code>(.*?)</Code>", body)
    return f"{status} {reason[1]}" if reason else status


for b in buckets:
    name = f"{prefix}-{b}"
    if s3("GET", name) != "200":
        created = s3("PUT", name)
        if created != "200":
            sys.exit(f"Linode refused bucket {name} (HTTP {created}): wrong key, or the name is taken. Nothing was saved.")
        for _ in range(15):  # a new bucket can take a moment to become readable
            if (read := s3("GET", name)) == "200":
                break
            time.sleep(2)
        else:
            sys.exit(f"Created bucket {name}, but this key can't read it (HTTP {read}). "
                     "AccessDenied means the key has Limited Access on. Nothing was saved.")
        print("created", name)
    conf[alias + b] = name

run("kubectl", "apply", "--server-side", "--force-conflicts", "-f", "-", stdin=json.dumps({
    "apiVersion": "v1", "kind": "Secret", "type": "Opaque", "metadata": {"name": NAME, "namespace": NS},
    "stringData": {FILE: "".join(f"{k}={v}\n" for k, v in conf.items())}}))
if run("kubectl", "-n", NS, "get", "deploy", "aws-gateway", "--ignore-not-found", "-o", "name"):
    run("kubectl", "-n", NS, "rollout", "restart", "deploy/aws-gateway")
print(f"saved {len(buckets)} buckets to secret {NS}/{NAME}")
