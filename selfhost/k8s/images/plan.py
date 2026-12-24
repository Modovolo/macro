"""Compute the immutable image map from one Git tree, independent of local build output."""

import argparse
import hashlib
import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

IMAGES = (
    "services",
    "proxy",
    "init",
    "sync",
    "websocket",
    "lexical",
    "ai-editing",
    "opensearch",
)
RUST = {"services", "proxy", "sync", "init"}
BUN = {"services", "proxy", "ai-editing", "lexical"}
K8S = "selfhost/k8s/"
HERE = K8S + "images/"
ROOT = Path(__file__).resolve().parents[3]
CLOSURES = ".github/workspace-dep-closures.json"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def consumers(path, rust_paths):
    # Narrow rules first. Unknown shared inputs conservatively invalidate the workspace.
    if path.startswith(HERE):
        name = path[len(HERE) :].split("/")[0].split(".")[0]
        if name in IMAGES:
            return {name}
        if name in ("dependencies", "cache"):
            return {"proxy", "services"}
        if name.startswith("test_"):
            return set()
        return set(IMAGES)
    if path == K8S + "generated/portmap.json":
        return {"init"}
    if path in (
        K8S + "render.py",
        K8S + "generated/local.generated.env",
    ) or path.startswith(K8S + "generated/proxy/"):
        return {"proxy"}
    if path == ".dockerignore":
        return {"sync", "websocket"}
    if path == CLOSURES:
        return RUST
    if path.startswith(("selfhost/", ".github/", "docs/")) or (
        "/" not in path and path.endswith(".md")
    ):
        return set()
    if path.startswith("infra/local/opensearch/"):
        return {"opensearch"}
    if path.startswith(
        ("services/websocket_service/", "docker/websocket-service.Dockerfile")
    ):
        return {"websocket"}
    if path.startswith("docker/"):
        return {
            name
            for name in ("sync", "lexical")
            if path.startswith("docker/" + name + "-service.Dockerfile")
        }
    if path.startswith("infra/stacks/opensearch/helpers/"):
        return {"init"}
    if path.startswith("services/sync_service/") and path.endswith(
        ("package.json", "bun.lock")
    ):
        return {"sync"}
    if path.endswith(
        ("package.json", "bun.lock", "bun.lockb", "bunfig.toml")
    ) or path.startswith("apps/web/patches/"):
        return BUN
    if path.startswith("apps/web/"):
        return {"proxy"}
    if path.startswith("services/ai_editing_service/"):
        return {"ai-editing"}
    if path.startswith("services/lexical_service/"):
        return {"lexical"}
    if path.startswith(("packages/", "apps/")):
        return BUN
    if path.startswith(("crates/", "services/", "tooling/")):
        if path.endswith("/Cargo.toml"):
            return RUST
        result = {
            name for name, prefixes in rust_paths.items() if path.startswith(prefixes)
        }
        if not path.startswith("services/sync_service/"):
            result.add("services")
        if path.startswith("crates/macro_db/macro_db_client/migrations/"):
            result.add("init")
        return result
    return RUST | BUN


def tags(rev):
    sha = (
        git("rev-parse", "--verify", "--end-of-options", rev + "^{commit}")
        .decode()
        .strip()
    )
    graph = json.loads(git("show", sha + ":" + CLOSURES))
    wasm = graph["wasm_closures"]
    paths = {
        "init": graph["closures"]["xtask_local"],
        "sync": wasm["sync_service"],
        "proxy": [d for n, dirs in wasm.items() if n != "sync_service" for d in dirs],
    }
    prefixes = {k: tuple(d + "/" for d in v) for k, v in paths.items()}
    hashes = {name: hashlib.sha256(name.encode()) for name in IMAGES}
    for record in git("ls-tree", "-rz", sha).split(b"\0"):
        if not record:
            continue
        path = os.fsdecode(record.split(b"\t", 1)[1])
        for name in consumers(path, prefixes):
            hashes[name].update(record + b"\0")
    return {name: h.hexdigest()[:20] for name, h in hashes.items()}


def validate(mapping):
    if (
        not isinstance(mapping, dict)
        or set(mapping) != set(IMAGES)
        or not all(
            isinstance(tag, str) and re.fullmatch("[a-z0-9_][a-z0-9._-]{0,127}", tag)
            for tag in mapping.values()
        )
    ):
        raise ValueError("Expected a complete image map with valid tags")
    return mapping


def resolve(rev, override="", supplied=""):
    if override and supplied:
        raise ValueError("Supply either TAG or IMAGE_TAGS")
    if supplied:
        return validate(json.loads(supplied))
    if override:
        return validate(dict.fromkeys(IMAGES, override))
    return validate(tags(rev))


def missing(mapping, registry, names):
    def absent(name):
        ref = f"{registry}/macro-{name}:{mapping[name]}"
        return (
            subprocess.run(
                ["docker", "manifest", "inspect", ref],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode
            != 0
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        return [name for name, miss in zip(names, pool.map(absent, names)) if miss]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rev", default="HEAD")
    parser.add_argument("--image", choices=IMAGES)
    parser.add_argument(
        "--format", choices=["json", "lines", "github", "verify"], default="json"
    )
    args = parser.parse_args()
    override = os.getenv("TAG", "")
    mapping = resolve(args.rev, override, os.getenv("IMAGE_TAGS", ""))
    registry = os.getenv("REG", "docker.io/jmarji")
    if args.image:
        print(mapping[args.image])
    elif args.format == "lines":
        for name in IMAGES:
            print(name, mapping[name])
    elif args.format == "verify":
        absent = missing(mapping, registry, IMAGES)
        if absent:
            raise SystemExit("Missing or inaccessible images: " + ", ".join(absent))
    elif args.format == "github":
        requested = os.getenv("INPUT_IMAGES", "").split() or list(IMAGES)
        if set(requested) - set(IMAGES):
            raise SystemExit("Unknown image selection")
        names = [n for n in IMAGES if n in requested]
        if override:
            names = []
        elif os.getenv("FORCE") != "true":
            names = missing(mapping, registry, names)
        (Path(os.environ["RUNNER_TEMP"]) / "images.json").write_text(
            json.dumps(mapping, indent=2) + "\n"
        )
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print("tags=" + json.dumps(mapping), file=out)
            print("images=" + json.dumps(names), file=out)
            print("build=" + str(bool(names)).lower(), file=out)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            print("### Image manifest", file=summary)
            print("| Image | Tag | Action |\n|---|---|---|", file=summary)
            for name in IMAGES:
                action = (
                    "Build"
                    if name in names
                    else "Reuse"
                    if name in requested
                    else "Excluded"
                )
                print(f"| {name} | `{mapping[name]}` | {action} |", file=summary)
    else:
        print(json.dumps(mapping))


if __name__ == "__main__":
    main()
