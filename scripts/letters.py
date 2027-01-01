"""Take the outlines of AEGIS from the site's typeface, so the scene can stand them up as solid letters.

python scripts/letters.py (needs fonttools and brotli, and frontend/node_modules)
"""

import json
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SITE = Path(__file__).resolve().parent.parent / "frontend"
FONT = (
    SITE / "node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"
)


def main():
    font = instantiateVariableFont(TTFont(FONT), {"wght": 700})
    glyphs, names, em = font.getGlyphSet(), font.getBestCmap(), font["head"].unitsPerEm
    at, letters = 0, []
    for letter in "AEGIS":
        glyph = glyphs[names[ord(letter)]]
        pen = DecomposingRecordingPen(glyphs)
        glyph.draw(pen)
        path = []
        for verb, points in pen.value:
            points = [[round((x + at) / em, 4), round(y / em, 4)] for x, y in points if (x, y)]
            if verb == "qCurveTo":  # several off-curve points in a row: put back the ones between them
                for here, after in zip(points[:-2], points[1:-1], strict=True):
                    middle = [round((a + b) / 2, 4) for a, b in zip(here, after, strict=True)]
                    path.append(["Q", *here, *middle])
                path.append(["Q", *points[-2], *points[-1]])
            elif verb != "closePath":
                path.append([{"moveTo": "M", "lineTo": "L", "curveTo": "C"}[verb], *sum(points, [])])
        letters.append(path)
        at += glyph.width + 0.02 * em
    out = {"width": round(at / em, 4), "letters": letters}
    (SITE / "src/world/letters.json").write_text(
        json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
