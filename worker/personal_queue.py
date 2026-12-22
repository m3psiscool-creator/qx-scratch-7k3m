"""Consume private replay jobs. Only the network client receives site credentials."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

BASE = "https://fncslab.com/api/admin/personal-replays"
JOB = Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())) / "personal-replay-job.json"


def api(path, method, payload=None, lease=None):
    headers = {"x-admin-key": os.environ["ADMIN_KEY"], "Content-Type": "application/json"}
    if lease:
        headers["x-lease"] = lease
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        method=method,
        headers=headers,
    )
    with urllib.request.urlopen(req, timeout=45) as response:
        return response.read()


def process(job):
    rid = job["id"]
    with tempfile.TemporaryDirectory() as work:
        path = Path(work) / "input.replay"
        digest = hashlib.sha256()
        with path.open("wb") as file:
            for i in range(job["parts"]):
                chunk = api(f"/{rid}/parts/{i}", "GET", lease=job["lease"])
                file.write(chunk)
                digest.update(chunk)
        if digest.hexdigest() != job["digest"]:
            result = {"error": "The uploaded file was incomplete or changed during upload."}
        else:
            # Untrusted binary input gets a read-only, networkless container.
            # No credentials, runner workspace or Docker socket are mounted.
            cmd = [
                "docker",
                "run",
                "--rm",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--memory=1200m",
                "--memory-swap=1200m",
                "--cpus=2",
                "--pids-limit=128",
                "--user=65534:65534",
                "--tmpfs",
                "/tmp:rw,noexec,nosuid,size=32m",
                "-e",
                "DOTNET_EnableDiagnostics=0",
                "-v",
                f"{path}:/input.replay:ro",
                "-v",
                f"{Path('worker/personal/out').resolve()}:/app:ro",
                "mcr.microsoft.com/dotnet/runtime:10.0",
                "dotnet",
                "/app/Personal.dll",
                "/input.replay",
            ]
            path.chmod(0o644)
            try:
                out = subprocess.run(cmd, capture_output=True, timeout=150)
                if out.returncode in (125, 126, 127):
                    raise RuntimeError("Parser container did not start.")
                result = (
                    json.loads(out.stdout)
                    if out.returncode == 0
                    else {"error": "No readable personal match report. Try a completed player POV replay."}
                )
            except subprocess.TimeoutExpired:
                result = {"error": "This replay exceeded the processing limit."}
        api(f"/{rid}/finish", "POST", result, job["lease"])


if __name__ == "__main__":
    if sys.argv[1] == "claim":
        job = json.loads(api("/claim", "POST"))
        JOB.write_text(json.dumps(job))
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            print("pending=" + ("yes" if job else "no"), file=f)
    else:
        job = json.loads(JOB.read_text())
        for i in range(8):
            if not job:
                break
            process(job)
            if i < 7:
                job = json.loads(api("/claim", "POST"))
