"""Terrain shading for the board: Natural Earth shaded relief, reprojected onto our map and kept to land.

    python -I tools/build-relief.py art-src/relief/SR_50M.tif

Input: Natural Earth SR_50M (public domain; https://www.naturalearthdata.com), equirectangular, flat ground = 206.
Output: public/art/relief.webp, an RGBA layer drawn over the land fills: black where slopes face away from the
light, white where they face it, transparent on flat ground and everywhere off land (water stays one flat colour).
"""
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT_W = 4000             # 1 px per map unit
FLAT = 206               # SR_50M's value for flat ground and sea
SHADOW, LIGHT = 0.62, 0.34   # strongest darkening / lightening

Image.MAX_IMAGE_PIXELS = None


def miller_y(lat_deg):
    return 1.25 * math.log(math.tan(math.pi / 4 + 0.4 * math.radians(lat_deg)))


def reproject(src, W, H, ow, oh):
    """Sample the equirectangular source at each output pixel of our Miller map (bilinear)."""
    sh, sw = src.shape
    k = ow / (2 * math.pi)                      # output px per radian (x); same scale on y
    x = (np.arange(ow) + 0.5) / ow * 360 - 169  # longitude of each output column (seam at -169)
    lon = (x + 180) % 360 - 180
    ym = miller_y(84) - (np.arange(oh) + 0.5) / k
    lat = np.degrees(2.5 * np.arctan(np.exp(0.8 * ym)) - 0.625 * math.pi)
    sx = (lon + 180) / 360 * sw - 0.5
    sy = (90 - lat) / 180 * sh - 0.5
    x0 = np.floor(sx).astype(int); fx = (sx - x0).astype(np.float32)
    y0 = np.clip(np.floor(sy).astype(int), 0, sh - 2); fy = np.clip(sy - y0, 0, 1).astype(np.float32)
    x1 = (x0 + 1) % sw; x0 %= sw
    out = np.empty((oh, ow), np.float32)
    for r0 in range(0, oh, 512):  # in row bands to keep memory down
        r = slice(r0, min(oh, r0 + 512))
        a = src[y0[r], :].astype(np.float32); b = src[y0[r] + 1, :].astype(np.float32)
        top = a[:, x0] * (1 - fx) + a[:, x1] * fx
        bot = b[:, x0] * (1 - fx) + b[:, x1] * fx
        out[r] = top * (1 - fy[r, None]) + bot * fy[r, None]
    return out


def rings(d):
    for part in re.split(r'(?=M)', d):
        nums = [float(n) for n in re.findall(r'-?\d+(?:\.\d+)?', part)]
        if len(nums) >= 6:
            yield list(zip(nums[0::2], nums[1::2]))


def land_mask(geo, land_ids, ow, oh):
    s = ow / geo['width']
    m = Image.new('L', (ow, oh), 0)
    d = ImageDraw.Draw(m)
    for zid in land_ids:
        for ring in rings(geo['zones'][zid]['path']):
            d.polygon([(x * s, y * s) for x, y in ring], fill=255)
    for ring in rings(geo.get('islets') or ''):
        d.polygon([(x * s, y * s) for x, y in ring], fill=255)
    for ring in rings(geo.get('lakes') or ''):
        d.polygon([(x * s, y * s) for x, y in ring], fill=0)
    return np.asarray(m) > 127


def main():
    tif = Path(sys.argv[1])
    geo = json.loads((ROOT / 'public' / 'data' / 'geometry.json').read_text())
    terr = (ROOT / 'public' / 'engine' / 'data' / 'territories.js').read_text(encoding='utf-8')
    sea_ids = set(re.findall(r"\bsea\(\s*'([^']+)'", terr))
    land_ids = [z for z in geo['zones'] if z not in sea_ids and not re.fullmatch(r'sz\d+', z)]
    W, H = geo['width'], geo['height']
    ow = OUT_W
    oh = round(ow * H / W)

    src = np.asarray(Image.open(tif).convert('L'))
    v = reproject(src, W, H, ow, oh)
    mask = land_mask(geo, land_ids, ow, oh)

    d = v - FLAT
    shade = np.clip(-d / (FLAT - 52), 0, 1) ** 0.8 * SHADOW
    light = np.clip(d / (255 - FLAT), 0, 1) * LIGHT
    alpha = np.where(d < 0, shade, light) * mask
    white = (d > 0).astype(np.uint8) * 255
    rgba = np.dstack([white, white, white, (alpha * 255).round().astype(np.uint8)])
    out = ROOT / 'public' / 'art' / 'relief.webp'
    img = Image.fromarray(rgba, 'RGBA')
    img.save(out, 'WEBP', quality=78, method=4, alpha_quality=70)
    img.save(ROOT / 'tools' / 'out' / 'relief.png', optimize=False, compress_level=1)  # for tools/render-board.mjs (resvg reads no WebP)
    print(f'{out.relative_to(ROOT)}: {ow}x{oh}, {out.stat().st_size // 1024} KB, land ids {len(land_ids)}')


if __name__ == '__main__':
    main()
