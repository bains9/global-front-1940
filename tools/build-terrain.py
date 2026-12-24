"""Uncoloured terrain for the board's Vintage map, made from ChatGPT's vintage map.

    python -I tools/build-terrain.py

Input: art-src/terrain/chatgpt-vintage-4000x2004.png, drawn by ChatGPT in our own frame from the map as it was then,
art-src/terrain/geometry-as-painted.json (it lines up with those borders exactly). Territories have been merged and cut
since, and the sea zones redrawn: every painted border and sea-zone line is
filled in with what is around it, and the board draws the ones in public/data/geometry.json itself. Land that has appeared
or gone since (the small islands drawn as discs) is painted in or out. ChatGPT painted every territory in its starting owner's colour, but the game
colours land by whoever holds it now, so this takes that colour out: each territory's pixels are divided by that
territory's own flat-ground brightness, which leaves its relief shading, borders and coastline, and are multiplied
into one light parchment tone. The ice cap keeps ChatGPT's pixels; seas and lakes keep their texture in our own, darker blue
(ChatGPT's was close to Germany's, ANZAC's and France's colours).
Output: public/art/terrain.webp, the board's base layer; the board lays each owner's colour over the land in multiply
blending. tools/out/terrain.png is the same picture at full quality, to look at.
"""
import json
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'art-src' / 'terrain' / 'chatgpt-vintage-4000x2004.png'
PARCHMENT = np.array([241, 233, 213], np.float32)  # flat ground; light, so the owner's colour shows through in multiply
WATER, ICE = (86, 124, 144), (224, 224, 216)        # ChatGPT's sea and ice colours
SEA = (44, 86, 104)                                 # ours, the board's `ocean` for this map (SKINS in public/js/board.js)
EDGE = 4                                            # px from a coast or border that count as its line, not flat ground
LINE = 4                                            # px either side of a painted border that its line and shadow cover
MAX_LIGHT = 1.08                                    # lit slopes brighten this much at most


def rings(d):
    for part in re.split(r'(?=M)', d):
        nums = [float(n) for n in re.findall(r'-?\d+(?:\.\d+)?', part)]
        if len(nums) >= 6:
            yield list(zip(nums[0::2], nums[1::2]))


def is_land(z):
    return not re.fullmatch(r'sz\d+', z)


def grow(mask, px):
    return np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(2 * px + 1))) > 0


def borders(idx):
    """Pixels where two different territories (not water, 0) meet."""
    m = np.zeros(idx.shape, bool)
    v = (idx[1:] != idx[:-1]) & (idx[1:] > 0) & (idx[:-1] > 0)
    h = (idx[:, 1:] != idx[:, :-1]) & (idx[:, 1:] > 0) & (idx[:, :-1] > 0)
    m[1:] |= v; m[:-1] |= v
    m[:, 1:] |= h; m[:, :-1] |= h
    return m


def index(geo, ids, size, s):
    """Which of these zones each pixel is in: 1 for the first, 0 for none."""
    img = Image.new('I', size, 0)
    d = ImageDraw.Draw(img)
    for n, zid in enumerate(ids, 1):
        for ring in rings(geo['zones'][zid]['path']):
            d.polygon([(x * s, y * s) for x, y in ring], fill=n)
    return np.asarray(img).astype(np.int64)


def fill_in(value, gone, good):
    """`value` with the pixels in `gone` smoothed over from the `good` ones around them."""
    k = np.exp(-0.5 * (np.arange(-3 * LINE, 3 * LINE + 1) / LINE) ** 2).astype(np.float32)

    def blur(a):
        a = a.astype(np.float32)
        for axis in (0, 1):
            a = sum(w * np.roll(a, o, axis) for w, o in zip(k / k.sum(), range(-3 * LINE, 3 * LINE + 1)))
        return a
    weight = blur(good)
    filled = blur(np.where(good, value, 0)) / np.maximum(weight, 1e-6)
    # The blur gives the overall light; its texture is borrowed from open ground a little way off.
    detail, todo = np.where(good, value - filled, 0), gone.copy()
    for dy, dx in ((0, 6), (0, -6), (6, 0), (-6, 0), (0, 10), (0, -10), (10, 0), (-10, 0)):
        shift = (dy * LINE, dx * LINE)
        take = todo & np.roll(good, shift, (0, 1))
        filled = np.where(take, filled + np.roll(detail, shift, (0, 1)), filled)
        todo &= ~take
    return np.where(gone & (weight > 1e-3), filled, value)


def fill_borders(shade, painted, canals, s):
    """Smooth over the painted borders and canals (the board draws both), from the relief on both sides of the line."""
    cut = Image.new('L', painted.shape[::-1], 0)
    for c in canals:
        ImageDraw.Draw(cut).line([(x * s, y * s) for x, y in c['line']], fill=255, width=3)
    lines = grow(borders(painted) | (np.asarray(cut) > 0), LINE)
    return np.minimum(fill_in(shade, lines & (painted > 0), (painted > 0) & ~lines), MAX_LIGHT)


def fill_sea_lines(rgb, land, geo, size, s):
    """Take the painted sea-zone lines off the water."""
    seas = index(geo, [z for z in geo['zones'] if not is_land(z)], size, s)
    lines, coast = grow(borders(seas), LINE), grow(land, EDGE - 1)
    lines[:, :LINE] = lines[:, -LINE:] = True  # ChatGPT also ruled the edge where the map wraps round
    gone, good = lines & ~coast & (seas > 0), (seas > 0) & ~lines & ~coast
    return np.stack([fill_in(rgb[..., c], gone, good) for c in range(3)], -1)


def main():
    geo = json.loads((ROOT / 'art-src' / 'terrain' / 'geometry-as-painted.json').read_text())
    land_ids = [z for z in geo['zones'] if is_land(z)]

    img = Image.open(SRC).convert('RGB')
    W, H = img.size
    s = W / geo['width']
    rgb = np.asarray(img).astype(np.float32)
    lum = rgb @ np.array([0.299, 0.587, 0.114], np.float32)

    # One region per territory, and one per islet (small islands ChatGPT also painted in a nation's colour).
    regions = Image.new('I', (W, H), 0)
    d = ImageDraw.Draw(regions)
    n = 0
    for zid in land_ids:
        n += 1
        for ring in rings(geo['zones'][zid]['path']):
            d.polygon([(x * s, y * s) for x, y in ring], fill=n)
    for ring in rings(geo.get('islets') or ''):
        n += 1
        d.polygon([(x * s, y * s) for x, y in ring], fill=n, outline=n)
    idx = np.asarray(regions).astype(np.int64)
    # Pixels within EDGE px of a coast or border: lines and water, not flat ground.
    edge = np.zeros(idx.shape, bool)
    edge[1:] |= idx[1:] != idx[:-1]; edge[:-1] |= idx[1:] != idx[:-1]
    edge[:, 1:] |= idx[:, 1:] != idx[:, :-1]; edge[:, :-1] |= idx[:, 1:] != idx[:, :-1]
    near_edge = np.asarray(Image.fromarray(edge.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(2 * EDGE + 1))) > 0

    # Water keeps ChatGPT's pixels in lakes and along coasts (where ChatGPT drew an island smaller than ours),
    # and so does the ice cap. Inland, water-blue pixels are shading on a blue-painted territory.
    lakes, ice = Image.new('L', (W, H), 0), Image.new('L', (W, H), 0)
    for img_, key in ((lakes, 'lakes'), (ice, 'ice')):
        dr = ImageDraw.Draw(img_)
        for ring in rings(geo.get(key) or ''):
            dr.polygon([(x * s, y * s) for x, y in ring], fill=255)
    near = lambda c, r: np.linalg.norm(rgb - np.array(c, np.float32), axis=2) < r
    water = near(WATER, 26)
    keep = (water & (grow(idx == 0, EDGE) | (np.asarray(lakes) > 127))) | ((np.asarray(ice) > 127) & near(ICE, 30))
    idx = idx.copy()
    idx[keep] = 0

    # Flat ground is the most common brightness (the peak of a smoothed histogram) away from coasts and borders;
    # a region too thin for that (a spidery island) uses the bright end of what it has.
    q = np.clip(lum.round().astype(np.int64), 0, 255)
    inner = np.where(near_edge | water, 0, idx)
    hist = np.bincount((inner * 256 + q).ravel(), minlength=(n + 1) * 256).reshape(n + 1, 256).astype(np.float32)
    k = np.array([1, 2, 3, 4, 3, 2, 1], np.float32)
    smooth = np.apply_along_axis(lambda h: np.convolve(h, k, 'same'), 1, hist)
    flat = smooth.argmax(1).astype(np.float32)
    thin = hist.sum(1) < 40
    for r in np.nonzero(thin)[0][1:]:
        v = lum[(idx == r) & ~water]
        flat[r] = np.percentile(v, 85) if v.size else 255
    flat = np.maximum(flat, 1)

    shade = np.minimum(lum / flat[idx], MAX_LIGHT)
    now = json.loads((ROOT / 'public' / 'data' / 'geometry.json').read_text())
    shade = fill_borders(shade, idx, now['canals'], s)
    rgb = fill_sea_lines(rgb, idx > 0, geo, (W, H), s)
    # Islands on only one of the two maps, coastline and all.
    islands = lambda g, other: [z for z in g['zones'] if is_land(z) and z not in other['zones'] and g['zones'][z].get('hit')]
    out = np.where((idx > 0)[..., None], np.clip(PARCHMENT * shade[..., None], 0, 255), rgb)
    lost = grow(index(geo, islands(geo, now), (W, H), s) > 0, EDGE) & (index(now, [z for z in now['zones'] if is_land(z)], (W, H), s) == 0)
    out[lost] = WATER
    # Everything that isn't land goes from ChatGPT's sea to ours, the more so the further it is from ice.
    ice_, sea_ = np.array(ICE, np.float32), np.array(WATER, np.float32)
    wet = np.clip((ice_ - out) @ (ice_ - sea_) / ((ice_ - sea_) @ (ice_ - sea_)), 0, 1)[..., None] * ((idx == 0) | lost)[..., None]
    out = out * (1 - wet + wet * np.array(SEA, np.float32) / sea_)
    out[index(now, islands(now, geo), (W, H), s) > 0] = PARCHMENT
    pic = Image.fromarray(out.round().astype(np.uint8), 'RGB')

    dst = ROOT / 'public' / 'art' / 'terrain.webp'
    pic.save(dst, 'WEBP', quality=84, method=6)
    pic.save(ROOT / 'tools' / 'out' / 'terrain.png', optimize=False, compress_level=3)
    print(f'{dst.relative_to(ROOT)}: {W}x{H}, {dst.stat().st_size // 1024} KB; {len(land_ids)} territories, {n - len(land_ids)} islets')


if __name__ == '__main__':
    main()
