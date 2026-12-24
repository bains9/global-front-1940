"""Cut the 20 grey plastic pieces out of a 5x4 sheet into one tintable atlas.

    python tools/cut-pieces.py [art-src/pieces-sheet.webp]

The sheet is ChatGPT's render: grey pieces on flat magenta (or a transparent background), in this
order, row by row. Output: public/art/pieces.webp (5x4 cells of 256x192, greyscale + alpha, lit faces
near white so the client can multiply them by a nation colour) and tools/out/pieces-preview.png.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ORDER = [
    'infantry', 'artillery', 'mech', 'tank', 'aa',
    'fighter', 'tactical', 'bomber', 'battleship', 'carrier',
    'cruiser', 'destroyer', 'submarine', 'transport', 'factory-major',
    'factory-minor', 'airbase', 'navalbase', 'capital', 'vc',
]
CELL_W, CELL_H, PAD = 256, 192, 6
COLS = 5
ROOT = Path(__file__).resolve().parent.parent


def key_out(img):
    """Alpha + grey luminance from a magenta-backed or transparent sheet."""
    a = np.asarray(img.convert('RGBA')).astype(np.float32)
    R, G, B, A = a[..., 0], a[..., 1], a[..., 2], a[..., 3] / 255
    if A.min() < 0.5:  # already transparent
        return A, (R * 0.299 + G * 0.587 + B * 0.114)
    bg = np.median(np.concatenate([a[:8, :, :3].reshape(-1, 3), a[-8:, :, :3].reshape(-1, 3)]), axis=0)
    mag = np.minimum(R, B) - G
    full = np.minimum(bg[0], bg[2]) - bg[1]
    alpha = np.clip(1 - mag / full, 0, 1)
    alpha = np.clip((alpha - 0.12) / 0.88, 0, 1)  # eat the pink halo left by chroma subsampling
    safe = np.maximum(alpha, 1e-3)
    grey = np.clip((G - (1 - safe) * bg[1]) / safe, 0, 255)  # unmix: the background has almost no green
    return alpha, grey


def runs(v, min_gap=6):
    out, start, gap = [], None, 0
    for i, x in enumerate(v):
        if x:
            if start is None:
                start = i
            gap = 0
        elif start is not None:
            gap += 1
            if gap >= min_gap:
                out.append((start, i - gap + 1))
                start, gap = None, 0
    if start is not None:
        out.append((start, len(v)))
    return out


def merge_to(n, spans):
    spans = list(spans)
    while len(spans) > n:  # join the closest neighbours (a detached mast, a flag)
        gaps = [spans[i + 1][0] - spans[i][1] for i in range(len(spans) - 1)]
        i = int(np.argmin(gaps))
        spans[i:i + 2] = [(spans[i][0], spans[i + 1][1])]
    return spans


def main():
    src = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / 'art-src' / 'pieces-sheet.webp')
    alpha, grey = key_out(Image.open(src))
    mask = alpha > 0.5
    rows = merge_to(4, [r for r in runs(mask.sum(1) > 2) if r[1] - r[0] > 20])
    assert len(rows) == 4, f'expected 4 rows of pieces, found {len(rows)}'
    boxes = []
    for y0, y1 in rows:
        cols = merge_to(COLS, [c for c in runs(mask[y0:y1].sum(0) > 1) if c[1] - c[0] > 12])
        assert len(cols) == COLS, f'expected {COLS} pieces in a row, found {len(cols)}'
        for x0, x1 in cols:
            ys = np.where(mask[y0:y1, x0:x1].any(1))[0]
            boxes.append((x0, y0 + ys[0], x1, y0 + ys[-1] + 1))

    # one scale for every piece so relative sizes match the sheet; bases share a baseline
    scale = min(min((CELL_W - 2 * PAD) / (x1 - x0), (CELL_H - 2 * PAD) / (y1 - y0)) for x0, y0, x1, y1 in boxes)

    # tone: lit faces near white so multiplying by a nation colour gives that colour; shadows keep depth
    lit = grey[mask]
    hi = np.percentile(lit, 92)
    tone = np.clip(grey / hi, 0, 1.05) ** 0.8 * 0.97 * 255

    atlas = Image.new('RGBA', (CELL_W * COLS, CELL_H * 4), (0, 0, 0, 0))
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        g = np.clip(tone[y0:y1, x0:x1], 0, 255).astype(np.uint8)
        al = (alpha[y0:y1, x0:x1] * 255).astype(np.uint8)
        piece = Image.fromarray(np.dstack([g, g, g, al]), 'RGBA')
        w, h = max(1, round((x1 - x0) * scale)), max(1, round((y1 - y0) * scale))
        piece = piece.resize((w, h), Image.LANCZOS)
        cx, cy = (i % COLS) * CELL_W, (i // COLS) * CELL_H
        atlas.alpha_composite(piece, (cx + (CELL_W - w) // 2, cy + CELL_H - PAD - h))

    out = ROOT / 'public' / 'art' / 'pieces.webp'
    atlas.save(out, 'WEBP', quality=88, method=6)
    (ROOT / 'public' / 'art' / 'pieces.json').write_text(json.dumps({'cell': [CELL_W, CELL_H], 'cols': COLS, 'order': ORDER}))
    print(f'{out.relative_to(ROOT)}: {out.stat().st_size // 1024} KB, scale {scale:.3f}')

    # preview: every piece in every nation colour on the board's sea and paper tones
    colors = ['#6b7077', '#a8302a', '#e3a33a', '#4f7d3b', '#7d5f9e', '#b49558', '#7c5a3c', '#5f8c8c', '#3d6eb4']
    tw, th = CELL_W // 2, CELL_H // 2
    prev = Image.new('RGB', (tw * len(ORDER), th * (len(colors) + 1)), (24, 30, 34))
    small = atlas.resize((atlas.width // 2, atlas.height // 2), Image.LANCZOS)
    arr = np.asarray(small).astype(np.float32) / 255
    for r, col in enumerate([None] + colors):
        c = np.array([1, 1, 1]) if col is None else np.array([int(col[i:i + 2], 16) for i in (1, 3, 5)]) / 255
        tinted = arr.copy()
        tinted[..., :3] *= c
        img = Image.fromarray((tinted * 255).astype(np.uint8), 'RGBA')
        for i in range(len(ORDER)):
            cell = img.crop(((i % COLS) * tw, (i // COLS) * th, (i % COLS + 1) * tw, (i // COLS + 1) * th))
            bgc = (91, 140, 182) if r % 2 else (234, 223, 193)
            tile = Image.new('RGBA', (tw, th), bgc + (255,))
            tile.alpha_composite(cell)
            prev.paste(tile.convert('RGB'), (i * tw, r * th))
    (ROOT / 'tools' / 'out').mkdir(parents=True, exist_ok=True)
    prev.save(ROOT / 'tools' / 'out' / 'pieces-preview.png')


if __name__ == '__main__':
    main()
