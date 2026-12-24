"""Prepare the small Bun workspace input context before copying application source."""

import json
import shutil
import sys
from pathlib import Path


def stage(root, out):
    package = json.loads((root / "package.json").read_text())
    inputs = {
        "package.json",
        "bun.lock",
        "bunfig.toml",
        *package.get("patchedDependencies", {}).values(),
    }
    for pattern in package["workspaces"]["packages"]:
        dirs = list(root.glob(pattern))
        if not dirs:
            raise ValueError(f"Missing Bun workspace {pattern}")
        for workspace in dirs:
            for name in ("package.json", "bun.lock", "bun.lockb", "bunfig.toml"):
                path = workspace / name
                if path.exists() or name == "package.json":
                    inputs.add(path.relative_to(root).as_posix())
    for name in sorted(inputs):
        source = root / name
        if (
            not source.resolve().is_relative_to(root)
            or ".." in Path(name).parts
            or Path(name).is_absolute()
        ):
            raise ValueError("Invalid workspace input")
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, out / name)


if __name__ == "__main__":
    stage(Path(__file__).resolve().parents[3], Path(sys.argv[1]))
