"""Job result delivery. No bot token is mounted in this container."""
import os
import time
import urllib.request
from pathlib import Path

MAX_BYTES = 10 * 1024 * 1024


def run():
    path = Path("/out/archive.json")
    too_large = path.stat().st_size > MAX_BYTES
    body = b"" if too_large else path.read_bytes()
    headers = {
        "Authorization": "Bearer " + os.environ["DELIVERY_TOKEN"],
        "Content-Type": "application/json",
    }
    if too_large:
        headers["X-Export-Too-Large"] = "1"
    request = urllib.request.Request(
        os.environ["RESULT_URL"] + os.environ["JOB_ID"],
        data=body, headers=headers, method="PUT",
    )
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.status == 200:
                    return
        except OSError:
            if attempt == 4:
                raise SystemExit("Export delivery failed") from None
            time.sleep(2 ** attempt)


if __name__ == "__main__":
    run()
