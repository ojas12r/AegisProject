import os
import sys
from pathlib import Path

os.environ["AEGIS_DATA"] = "sample"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
