"""Run Aegis on this computer: python start.py [--sample]

Works on Windows, macOS and Linux. Needs Python 3.12+ and Node.js 20+.
--sample uses the bundled Nifty 50 prices, so it runs without internet access once installed.
"""

import os
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def main():
    npm = shutil.which("npm")
    if not npm:
        sys.exit("Install Node.js 20 or newer from https://nodejs.org, then run this again.")
    if not PYTHON.exists():
        venv.create(ENV, with_pip=True)
    subprocess.check_call([PYTHON, "-m", "pip", "install", "-q", "-r", ROOT / "backend/requirements.txt"])
    if not (ROOT / "frontend/node_modules").exists():
        subprocess.check_call([npm, "ci"], cwd=ROOT / "frontend")

    sample = "--sample" in sys.argv
    api = subprocess.Popen(
        [PYTHON, "-m", "uvicorn", "main:app", "--port", "8000"],
        cwd=ROOT / "backend",
        env={**os.environ, "AEGIS_DATA": "sample" if sample else "yahoo"},
    )
    try:
        print("Aegis is starting at http://localhost:3000 (Ctrl+C stops it)")
        subprocess.call(
            [npm, "run", "dev"],
            cwd=ROOT / "frontend",
            env={
                **os.environ,
                "NEXT_PUBLIC_API_URL": "http://localhost:8000",
                "NEXT_PUBLIC_SAMPLE": "1" if sample else "",
            },
        )
    except KeyboardInterrupt:
        pass
    finally:
        api.terminate()


if __name__ == "__main__":
    main()
