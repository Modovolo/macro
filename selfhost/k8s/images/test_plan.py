"""Offline regression tests for release selection and rollout guards."""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import dependencies
import plan


class ImagePlan(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {
            "RUNNER_TEMP": tmp.name,
            "GITHUB_OUTPUT": str(self.root / "out"),
            "GITHUB_STEP_SUMMARY": str(self.root / "summary"),
        }
        self.mapping = {n: f"test-{n}" for n in plan.IMAGES}

    def test_real_git_tree(self):
        def git(*args):
            return subprocess.check_output(["git", *args], cwd=self.root)

        git("init", "-q")
        graph = {
            "closures": {"xtask_local": ["tooling/xtask"]},
            "wasm_closures": {
                "test": ["crates/frontend"],
                "sync_service": ["services/sync_service"],
            },
        }
        path = self.root / plan.CLOSURES
        path.parent.mkdir()
        path.write_text(json.dumps(graph))

        def change(filename):
            path = self.root / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("source")
            git("add", ".")
            git(
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "fixture",
            )
            return plan.tags("HEAD")

        with patch.object(plan, "ROOT", self.root):
            previous = change("Cargo.toml")
            for path, affected in [
                ("apps/web/src/example.tsx", {"proxy"}),
                ("apps/web/vendor/example.js", {"proxy"}),
                ("services/agent_harness_service/src/lib.rs", {"services"}),
                ("services/websocket_service/src/server.ts", {"websocket"}),
                ("services/sync_service/package.json", {"sync"}),
                ("services/sync_service/src/lib.rs", {"sync"}),
                ("crates/frontend/src/lib.rs", {"services", "proxy"}),
                ("selfhost/k8s/base/services.yaml", set()),
                ("docs/guide.md", set()),
                ("selfhost/k8s/images/proxy.Dockerfile", {"proxy"}),
                ("selfhost/k8s/images/services.Dockerfile", {"services"}),
                ("infra/local/opensearch/Dockerfile", {"opensearch"}),
                ("selfhost/k8s/generated/portmap.json", {"init"}),
                ("bun.lock", plan.BUN),
                (".dockerignore", {"sync", "websocket"}),
                ("Cargo.lock", plan.RUST | plan.BUN),
            ]:
                after = change(path)
                self.assertEqual(
                    {n for n in previous if previous[n] != after[n]}, affected, path
                )
                previous = after

    def run_plan(self, absent=(), **flags):
        self.env.update(flags)

        def registry(cmd, **kwargs):
            return subprocess.CompletedProcess(
                cmd, int(any(cmd[-1].endswith(":test-" + n) for n in absent))
            )

        with (
            patch.dict(os.environ, self.env, clear=True),
            patch.object(sys, "argv", ["plan.py", "--format", "github"]),
            patch.object(plan, "tags", return_value=self.mapping),
            patch.object(subprocess, "run", side_effect=registry),
        ):
            plan.main()
        outputs = dict(
            line.split("=", 1)
            for line in Path(self.env["GITHUB_OUTPUT"]).read_text().splitlines()
        )
        self.assertEqual(
            json.loads(outputs["tags"]),
            json.loads((self.root / "images.json").read_text()),
        )
        return outputs

    def test_mixed_and_cached(self):
        result = self.run_plan(["proxy", "services"])
        self.assertEqual(json.loads(result["images"]), ["services", "proxy"])
        self.assertEqual(json.loads(result["tags"]), self.mapping)
        self.assertEqual(self.run_plan()["build"], "false")

    def test_partial_force_and_legacy(self):
        self.assertEqual(
            json.loads(self.run_plan(FORCE="true", INPUT_IMAGES="proxy")["images"]),
            ["proxy"],
        )
        legacy = self.run_plan(TAG="abc123")
        self.assertEqual(legacy["build"], "false")
        self.assertEqual(set(json.loads(legacy["tags"]).values()), {"abc123"})

    def test_reject_invalid_deployments(self):
        with self.assertRaises(SystemExit):
            self.run_plan(INPUT_IMAGES="typo")
        for mapping in ({"proxy": "v1"}, dict(self.mapping, services="bad/tag")):
            with self.assertRaises(ValueError):
                plan.validate(mapping)
        with (
            patch.dict(
                os.environ, {"IMAGE_TAGS": json.dumps(self.mapping)}, clear=True
            ),
            patch.object(sys, "argv", ["plan.py", "--format", "verify"]),
            patch.object(plan, "missing", return_value=["services"]),
            self.assertRaisesRegex(SystemExit, "services"),
        ):
            plan.main()

    def test_only_rust_uses_cache(self):
        wrapper = Path(__file__).parent / "services/rust-cache"
        for tool in ("rustc", "cc", "sccache"):
            stub = self.root / tool
            stub.write_text("#!/bin/sh\necho \"$*\"\n")
            stub.chmod(0o755)
        for compiler, expected in [("rustc", "rustc fixture.rs"), ("cc", "fixture.rs")]:
            result = subprocess.check_output(
                [wrapper, compiler, "fixture.rs"], env={"PATH": str(self.root)}, text=True
            )
            self.assertEqual(result.strip(), expected)

    def test_services_compiler_retry(self):
        script = Path(__file__).parent / "services/compile.sh"
        for tool in ("rustc", "sccache"):
            stub = self.root / tool
            stub.write_text("#!/bin/sh\nexit 0\n")
            stub.chmod(0o755)
        cargo = self.root / "cargo"
        cargo.write_text("""#!/bin/bash
echo "$RUSTC_WRAPPER $*" >> calls
if [[ -z "$RUSTC_WRAPPER" ]]; then exit "$DIRECT"; fi
echo "$ERROR" >&2
exit 101
""")
        cargo.chmod(0o755)
        missing = "could not execute process `/wrapper rustc` (never executed)\\nNo such file or directory (os error 2)"
        for error, direct, code, retries in [
            (missing, 0, 0, 1),
            (missing, 101, 101, 1),
            ("error: invalid syntax", 0, 101, 0),
            (missing.replace("/wrapper", "/other"), 0, 101, 0),
        ]:
            calls = self.root / "calls"
            calls.write_text("")
            result = subprocess.run(
                ["bash", script, "--bin", "test"],
                cwd=self.root,
                capture_output=True,
                check=False,
                env={
                    "PATH": f"{self.root}:/usr/bin:/bin",
                    "RUSTC_WRAPPER": "/wrapper",
                    "ERROR": error,
                    "DIRECT": str(direct),
                },
            )
            self.assertEqual(result.returncode, code, result.stderr)
            self.assertEqual(
                calls.read_text().splitlines(),
                ["/wrapper build --bin test"] + [" build --bin test"] * retries,
            )

    def test_staged_dependencies(self):
        dependencies.stage(plan.ROOT, self.root)
        self.assertTrue((self.root / "bun.lock").is_file())
        self.assertTrue((self.root / "packages/sdk/package.json").is_file())
        self.assertFalse((self.root / "apps/web/src").exists())
        self.assertNotEqual(list((self.root / "apps/web/patches").glob("*.patch")), [])


if __name__ == "__main__":
    unittest.main()
