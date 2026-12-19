"""Bake the textures, poster and manifest that relief-light.js renders, from one 16-bit relief heightmap.

Brightness = height (never inverted). For one relief it writes into --out:
  normal-<N>.webp  RGB tangent-space normals (lossy WebP, --normal-q) (+X right, +Y up, +Z to viewer), from the
                   full 16-bit data, scaled by the real relief depth and panel size. N = the long side, one per
                   --sizes entry.
  height-<N/2>.webp lossless RGB at HALF the normal size: R = height (8-bit: 0.06 mm steps on 16 mm, ample for
                   shadow marching; the fine detail lives in the normals), G = albedo variation (128 = neutral),
                   B = 0. Shadows read soft structure, so half resolution is enough.
  poster-1680.jpg, poster-840.jpg (+ poster-1080.jpg and WebP renditions via tools/poster_variants.py)
                   CPU render with the same shading model at the manifest's default light (long side 1680 / 840).
                   --layout panel: the panel standing base_mm proud of a flat plaster wall, margin_mm of wall
                   on every side. --layout field: --field-tiles of the relief edge to edge (it must tile
                   seamlessly), shadows wrapping across the joints. This is the LCP image; the WebGL canvas
                   fades in over it.
  manifest.json    physical size, layout, shading constants, default light, wall colour and file list. The
                   engine reads its constants from here, so the poster and the first frame match.

Usage:
  python tools/relief_bake.py <heightmap.png> --out assets/relief/<slug> --panel-mm 600 [600] --relief-mm 16
         [--base-mm 10] [--layout panel|field --field-tiles 2 2]
Needs numpy, opencv-python and Pillow (WebP). Not run by the site; run it by hand when a relief changes.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from poster_variants import write_variants

SHADE = {  # shading model shared with relief-light.js through manifest.json. House preset 2026-12-19: one matte
    # colour (no sheen), soft large key from the upper left (az 0 = from the right, 90 = above, 180 = from the left).
    # flatLevel 0.955 puts a lit flat face at 0.80 of white after the shoulder. ambient/penumbraDeg/elDefault below
    # are the tray's shared values (ambient 0.41 puts the median design's window-light p1/flat at 0.62); main() overrides them per
    # design with house_light(), then with --el/--ambient (fitted to the r4 Blender panels, see shader_fit/fit_params.json).
    "albedo": [226, 220, 208], "albedoVar": 0.0, "ambient": 0.41, "bounce": 0.10,
    "flatLevel": 0.955, "shoulder": 0.85, "spec": 0.0, "specPow": 6.0, "shadowStrength": 0.9,
    "penumbraDeg": 7.4, "penumbraFrac": 0.45, "stepPow": 1.6, "azDefault": 135.0, "elDefault": 16.0,
    # area-light shadow (soft_shadow): the key is a rectangle 1.2 x 0.7 at 1.25 (51 x 31 deg, the r4 Blender key) sampled as
    # shadowCols x shadowRows stratified directions, shadowSteps ray steps per column, ~shadowAa edge ramp. Drop shadowCols
    # (0) to get the old single-ray penumbra back. shadowMinEl keeps the lowest sample above this fraction of the key elevation.
    # shadowJitter 1: each pixel moves its samples inside their strata (interleaved gradient noise); shadowBlur w: 3 x 3 tent (0.3333 = box)
    # [w, 1-2w, w] on the shadow term afterwards (0 = off).
    "shadowCols": 3, "shadowRows": 4, "shadowJitter": 1, "shadowBlur": 0.3333, "shadowSteps": 12, "lightSize": 1.0, "shadowAa": 0.06, "shadowMinEl": 0.45,
}
EL_RANGE = (18.0, 45.0)      # default key elevation clamp
FILL_RANGE = (0.35, 0.42)    # fill / key at flat-on-wall incidence, shallowest -> deepest relief
FILL_RELIEF_MM = (7.0, 40.0)
PENUMBRA_FRAC = 0.45         # shadow edge blur / shadow length = tan(penumbraDeg) / tan(el)
POSTER_STEPS = 40
POSTER_PX = 1680
POSTER_Q = 82
FINE_TEXELS = 6.0            # pitch under this many texels of the smallest texture: the canvas cannot resolve it (see gl_view)


def read_hm16(path):
    img = cv2.imdecode(np.fromfile(str(path), dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None or img.dtype != np.uint16 or img.ndim != 2:
        raise SystemExit(f"expected a single-channel 16-bit PNG: {path}")
    return img.astype(np.float32) / 65535.0


def resize(a, w, h):
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA)


def fit(shape, long_side):
    rows, cols = shape[:2]
    s = long_side / max(rows, cols)
    return max(1, round(cols * s)), max(1, round(rows * s))


def soften(a, wrap=False, sigma=1.0, up=1):
    """Low-pass the source heightmap by sigma source texels before it is resized to any LOD. A ramp-to-drop edge in
    a 4 px/mm map is one aliased texel step; resized and differentiated it stair-steps shadow and edge lines. up=3 does
    it the long way (bicubic x3, Gaussian of sigma x3 texels, area back down); up=1 blurs at source resolution, the same low-pass."""
    k = int(np.ceil(4 * sigma * up))
    if up > 1:
        rows, cols = a.shape
        a = cv2.resize(a, (cols * up, rows * up), interpolation=cv2.INTER_CUBIC)
    z = np.pad(a, k, mode="wrap" if wrap else "edge")
    z = cv2.GaussianBlur(z, (0, 0), sigma * up)[k:-k, k:-k]
    return cv2.resize(z, (z.shape[1] // up, z.shape[0] // up), interpolation=cv2.INTER_AREA) if up > 1 else z


def bake_normals(h01, relief_mm, mm_per_px, wrap=False):
    z = h01 * relief_mm
    if wrap:  # Sobel has no wrap border: pad periodically, filter, crop back
        z = np.pad(z, 1, mode="wrap")
    dzdx = cv2.Sobel(z, cv2.CV_32F, 1, 0, ksize=3) / (8.0 * mm_per_px)
    dzdrow = cv2.Sobel(z, cv2.CV_32F, 0, 1, ksize=3) / (8.0 * mm_per_px)
    if wrap:
        dzdx, dzdrow, z = dzdx[1:-1, 1:-1], dzdrow[1:-1, 1:-1], z[1:-1, 1:-1]
    n = np.dstack([-dzdx, dzdrow, np.ones_like(z)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def to_rgb8(n):
    return np.clip(np.rint((n * 0.5 + 0.5) * 255), 0, 255).astype(np.uint8)


def albedo_noise(shape, seed=7):
    rows, cols = shape
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    for g, w in ((7, 0.7), (25, 0.3)):
        out += w * cv2.resize(rng.standard_normal((g, g)).astype(np.float32), (cols, rows),
                              interpolation=cv2.INTER_CUBIC)
    out -= out.mean()
    return out / np.abs(out).max()


def measure_pitch_mm(h01, w_mm, h_mm):
    """Dominant period of the relief in mm: peak of the radially binned, frequency-weighted power spectrum of the
    Hann-windowed map (log bins, the lowest 3 cycles across the long side excluded)."""
    s = 1024 / max(h01.shape)
    a = cv2.resize(h01, (max(8, round(h01.shape[1] * s)), max(8, round(h01.shape[0] * s))), interpolation=cv2.INTER_AREA)
    rows, cols = a.shape
    a = (a - a.mean()) * np.outer(np.hanning(rows), np.hanning(cols))
    power = np.abs(np.fft.fft2(a)) ** 2
    f = np.hypot(*np.meshgrid(np.fft.fftfreq(cols, d=w_mm / cols), np.fft.fftfreq(rows, d=h_mm / rows)))
    edges = np.geomspace(3.0 / max(w_mm, h_mm), f.max() / 2, 60)
    ids = np.digitize(f, edges)
    energy = np.array([(power * f)[ids == i].sum() for i in range(1, len(edges))])
    k = int(np.argmax(energy))
    return float(1.0 / np.sqrt(edges[k] * edges[k + 1]))


def house_light(relief_mm, pitch_mm):
    """Per-design default key: el = atan(relief / (0.4 pitch)) clamped; ambient = fill x sin(el), fill 0.25 (shallow)
    to 0.40 (deep) by relief depth; penumbra sized so the edge blur is PENUMBRA_FRAC of the shadow length."""
    el = float(np.clip(np.degrees(np.arctan(relief_mm / (0.4 * pitch_mm))), *EL_RANGE))
    t = np.clip((relief_mm - FILL_RELIEF_MM[0]) / (FILL_RELIEF_MM[1] - FILL_RELIEF_MM[0]), 0, 1)
    fill = FILL_RANGE[0] + (FILL_RANGE[1] - FILL_RANGE[0]) * float(t)
    pen = float(np.degrees(np.arctan(PENUMBRA_FRAC * np.tan(np.radians(el)))))
    return {"elDefault": round(el, 2), "ambient": round(fill * float(np.sin(np.radians(el))), 4),
            "penumbraDeg": round(pen, 3), "fill": round(fill, 3)}


def gl_view(a, side, pitch_mm, n_png, h8):
    """What the canvas shows of a fine pattern. relief-light.js samples the smallest texture pair (normal mipmapped,
    height half size), so a pattern under FINE_TEXELS texels per period reaches the screen with its slopes averaged by
    the mip and its shadows read from the coarse height; the poster, shaded from the full-size data, comes out darker
    and crisper than the canvas that replaces it (042: parity 11.8 -> 0.8). Returns (n, h01) the poster should be shaded
    from, or None when the pattern is coarse enough that both routes agree (every other design stays byte-identical)."""
    long_mm = max(a.panel_mm)
    texels = pitch_mm / (long_mm / side)
    if texels >= FINE_TEXELS:
        return None
    n = np.asarray(Image.open(n_png).convert("RGB")).astype(np.float32) / 255 * 2 - 1   # as decoded (lossy) by the GL
    h = cv2.resize(h8.astype(np.float32) / 255, (n.shape[1], n.shape[0]), interpolation=cv2.INTER_LINEAR)
    px_mm = 840 / (long_mm + 2 * a.margin_mm)        # the 840 px canvas (poster-840): output px per mm
    lod = float(np.clip(np.log2((side / long_mm) / px_mm), 0, 1))   # trilinear level between the texture and its 2x2 mip
    mip = cv2.resize(cv2.resize(n, (n.shape[1] // 2, n.shape[0] // 2), interpolation=cv2.INTER_AREA),
                     (n.shape[1], n.shape[0]), interpolation=cv2.INTER_LINEAR)
    return n * (1 - lod) + mip * lod, h


def shoulder(x, k):
    return np.where(x < k, x, k + (1 - k) * (1 - np.exp(-(x - k) / (1 - k))))


def ray_shadow(hmm, inside, az, el, mm_per_px, box, top_mm):
    """Soft self + cast shadow, marched only over the stretch of the ray that crosses box=(x0,x1,y0,y1)."""
    rows, cols = hmm.shape
    tan_el = np.tan(el)
    frac = SHADE.get("penumbraFrac")
    tan_pen = frac * tan_el if frac else np.tan(np.radians(SHADE["penumbraDeg"]))
    t_max = np.maximum((top_mm - hmm) / max(tan_el - tan_pen, 0.3 * tan_el), 1e-3)  # to where the penumbra ends
    yy, xx = np.mgrid[0:rows, 0:cols].astype(np.float32)
    dcol, drow = np.cos(az) / mm_per_px, -np.sin(az) / mm_per_px
    t0 = np.full(xx.shape, -np.inf, np.float32)
    t1 = np.full(xx.shape, np.inf, np.float32)
    for p, d, lo, hi in ((xx, dcol, box[0], box[1]), (yy, drow, box[2], box[3])):
        if abs(d) < 1e-9:
            t0 = np.where((p < lo) | (p > hi), np.inf, t0)
            continue
        a, b = (lo - p) / d, (hi - p) / d
        t0, t1 = np.maximum(t0, np.minimum(a, b)), np.minimum(t1, np.maximum(a, b))
    t_in, t_end = np.maximum(t0, 0), np.minimum(t1, t_max)
    hit = t_in < t_end
    t_in, t_end = np.where(hit, t_in, 0), np.where(hit, t_end, 1e-3)
    inside_f = inside.astype(np.float32)
    s = np.ones_like(hmm)
    for i in range(POSTER_STEPS):
        t = t_in + (t_end - t_in) * ((i + 1) / POSTER_STEPS) ** SHADE["stepPow"]
        mx, my = (xx + dcol * t).astype(np.float32), (yy + drow * t).astype(np.float32)
        hs = cv2.remap(hmm, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        on = cv2.remap(inside_f, mx, my, cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0) > 0.5
        s = np.where(hit & on, np.minimum(s, (hmm + t * tan_el - hs) / (t * tan_pen)), s)
    s = np.clip(s, 0, 1)
    return s * s * (3 - 2 * s)


LIGHT_DIST = 1.25            # r4 Blender key: rectangle 1.2 x 0.7 at 1.25 from the aim (51 x 31 deg); same ratios in relief-light.js
IGN_A, IGN_B = np.float32(0.06711056), np.float32(0.00583715)
GOLD_COL, GOLD_ROW = 0.7548776662, 0.5698402910   # R2 offsets: sample i / j of one pixel sit apart inside their strata


def ign(x, y):
    """Interleaved gradient noise of the pixel (x, y) in 0..1 (Jimenez 2014). The same two lines run in the shaders on
    floor(gl_FragCoord), so a pixel's jitter is a function of its output pixel alone."""
    f = (x * IGN_A + y * IGN_B) % np.float32(1)
    return (np.float32(52.9829189) * f) % np.float32(1)


def frac(x):
    return x - np.floor(x)


def soft_shadow(hmm, inside, az, el, mm_per_px, box, top_mm):
    """Area-light shadow: mean visibility over the key's rectangle, cols x rows stratified samples, each a hard ray with
    a ~1 px ramp (shadowAa). One march per column (a texture fetch per step); the rows of a column reuse that fetch.
    shadowJitter 1 (+ shadowBlur, below): every pixel moves its samples inside their strata by interleaved gradient noise (u and v from two
    noises), so the discrete columns and rows of the pattern turn into fine dither instead of tiers. Same maths in GLSL."""
    rows, cols = hmm.shape
    aa = SHADE["shadowAa"]
    steps = SHADE.get("shadowSteps", POSTER_STEPS)
    yy, xx = np.mgrid[0:rows, 0:cols].astype(np.float32)
    inside_f = inside.astype(np.float32)
    tot = np.zeros_like(hmm)
    ncol, nrow, size = SHADE["shadowCols"], SHADE["shadowRows"], SHADE["lightSize"]
    ce, se = np.cos(el), np.sin(el)
    P = LIGHT_DIST * np.array([ce * np.cos(az), ce * np.sin(az), se], np.float32)
    ex = np.array([-np.sin(az), np.cos(az)], np.float32)
    f = np.array([-se * np.cos(az), -se * np.sin(az), ce], np.float32)
    min_tan = np.float32(np.tan(SHADE["shadowMinEl"] * el))
    jit = SHADE.get("shadowJitter", 0)
    n1, n2 = (ign(xx, yy), ign(yy, xx)) if jit else (np.float32(0.5), np.float32(0.5))
    for i in range(ncol):
        u = ((i + (frac(n1 + i * GOLD_COL) if jit else 0.5)) / ncol - 0.5) * 1.2 * size
        dxy = P[:2] + u[..., None] * ex if jit else P[:2] + u * ex
        dxy = np.broadcast_to(dxy, hmm.shape + (2,))
        hyp0 = np.maximum(np.hypot(dxy[..., 0], dxy[..., 1]), 1e-6)
        dcol, drow = dxy[..., 0] / hyp0 / mm_per_px, -dxy[..., 1] / hyp0 / mm_per_px
        tans = []
        for j in range(nrow):
            v = ((j + (frac(n2 + (j + 4 * i) * GOLD_ROW) if jit else 0.5)) / nrow - 0.5) * 0.7 * size
            x, y, z = dxy[..., 0] + v * f[0], dxy[..., 1] + v * f[1], P[2] + v * f[2]
            tans.append(np.maximum(z / np.maximum(np.hypot(x, y), 1e-6), min_tan).astype(np.float32))
        tmin = np.maximum(np.minimum.reduce(tans), 0.05)
        t_max = np.maximum((top_mm - hmm) / tmin, 1e-3)
        t0 = np.full(xx.shape, -np.inf, np.float32)
        t1 = np.full(xx.shape, np.inf, np.float32)
        for p, d, lo, hi in ((xx, dcol, box[0], box[1]), (yy, drow, box[2], box[3])):
            safe = np.where(np.abs(d) < 1e-9, 1.0, d)
            a, b = (lo - p) / safe, (hi - p) / safe
            tn, tf = np.minimum(a, b), np.maximum(a, b)
            flat = np.abs(d) < 1e-9
            tn, tf = np.where(flat, np.where((p < lo) | (p > hi), np.inf, -np.inf), tn), np.where(flat, np.inf, tf)
            t0, t1 = np.maximum(t0, tn), np.minimum(t1, tf)
        t_in, t_end = np.maximum(t0, 0), np.minimum(t1, t_max)
        hit = t_in < t_end
        t_in, t_end = np.where(hit, t_in, 0), np.where(hit, t_end, 1e-3)
        vis = [np.ones_like(hmm) for _ in tans]
        for k in range(steps):
            t = t_in + (t_end - t_in) * ((k + 1) / steps) ** SHADE["stepPow"]
            mx, my = (xx + dcol * t).astype(np.float32), (yy + drow * t).astype(np.float32)
            hs = cv2.remap(hmm, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
            on = hit & (cv2.remap(inside_f, mx, my, cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0) > 0.5)
            for m, tn_ in enumerate(tans):
                vis[m] = np.where(on, np.minimum(vis[m], (hmm + t * tn_ - hs) / (t * aa * tn_)), vis[m])
        tot += sum(np.clip(v, 0, 1) for v in vis) / len(vis)
    return blur_shadow(tot / ncol)


def blur_shadow(s):
    """3 x 3 tent [w, 1-2w, w] on the shadow term only, edge pixels repeated (the shaders' clamp). The jitter's dither is
    gone at 1x and the shadow edge stays a 2 px ramp. relief-light.js / relight-tray.js run it as a second pass."""
    w = SHADE.get("shadowBlur", 0)
    if not w:
        return s
    k = np.array([w, 1 - 2 * w, w], np.float32)
    return cv2.sepFilter2D(s.astype(np.float32), -1, k, k, borderType=cv2.BORDER_REPLICATE)


def shade(N, hmm, inside, V, mm_per_px, box, top_mm):
    az, el = np.radians(SHADE["azDefault"]), np.radians(SHADE["elDefault"])
    L = np.array([np.cos(el) * np.cos(az), np.cos(el) * np.sin(az), np.sin(el)], np.float32)
    Hv = (L + [0, 0, 1]) / np.linalg.norm(L + [0, 0, 1])
    ndl = np.maximum(N @ L, 0)
    spec = SHADE["spec"] * np.maximum(N @ Hv, 0) ** SHADE["specPow"]
    s = (soft_shadow if SHADE.get("shadowCols") else ray_shadow)(hmm, inside, az, el, mm_per_px, box, top_mm)
    sh = 1 - SHADE["shadowStrength"] * (1 - s)
    bounce = SHADE["bounce"] * (1 - N[..., 2])
    exposure = SHADE["flatLevel"] / (SHADE["ambient"] + np.sin(el))
    y = shoulder(exposure * (SHADE["ambient"] + bounce + sh * (ndl + spec)), SHADE["shoulder"])
    alb = np.array(SHADE["albedo"], np.float32) / 255.0
    col = np.clip(alb[None, None] * (1 + SHADE["albedoVar"] * V)[..., None] * y[..., None], 0, 1)
    return (col * 255 + 0.5).astype(np.uint8)


def poster_panel(n, h01, var, a):
    """Panel plus margin_mm of wall each side; long side POSTER_PX."""
    pw_mm, ph_mm = a.panel_mm[0] + 2 * a.margin_mm, a.panel_mm[1] + 2 * a.margin_mm
    px_mm = POSTER_PX / max(pw_mm, ph_mm)
    W, H = round(pw_mm * px_mm), round(ph_mm * px_mm)
    pw, ph, pad = round(a.panel_mm[0] * px_mm), round(a.panel_mm[1] * px_mm), round(a.margin_mm * px_mm)
    N = np.zeros((H, W, 3), np.float32)
    N[..., 2] = 1
    hmm = np.zeros((H, W), np.float32)
    inside = np.zeros((H, W), bool)
    V = np.zeros((H, W), np.float32)
    sl = np.s_[pad:pad + ph, pad:pad + pw]
    nn = resize(n, pw, ph)
    N[sl] = nn / np.linalg.norm(nn, axis=2, keepdims=True)
    hmm[sl] = a.base_mm + resize(h01, pw, ph) * a.relief_mm
    inside[sl] = True
    V[sl] = resize(var, pw, ph)
    out = shade(N, hmm, inside, V, 1.0 / px_mm, (pad - 0.5, pad + pw - 0.5, pad - 0.5, pad + ph - 0.5),
                a.base_mm + a.relief_mm)
    return out, "#{:02X}{:02X}{:02X}".format(*out[2, 2])


def poster_field(n, h01, var, a):
    """fieldTiles of the relief edge to edge; rendered with a half-tile apron so shadows wrap the joints."""
    tx, ty = a.field_tiles
    px_mm = POSTER_PX / max(tx * a.panel_mm[0], ty * a.panel_mm[1])
    tw, th = round(a.panel_mm[0] * px_mm), round(a.panel_mm[1] * px_mm)
    nn, hh, vv = resize(n, tw, th), resize(h01, tw, th), resize(var, tw, th)
    nn /= np.linalg.norm(nn, axis=2, keepdims=True)
    reps = (ty + 2, tx + 2)
    N = np.tile(nn, reps + (1,))
    hmm = a.base_mm + np.tile(hh, reps) * a.relief_mm
    V = np.tile(vv, reps)
    inside = np.ones(hmm.shape, bool)
    rows, cols = hmm.shape
    out = shade(N, hmm, inside, V, 1.0 / px_mm, (-0.5, cols - 0.5, -0.5, rows - 0.5), a.base_mm + a.relief_mm)
    return out[th:th + ty * th, tw:tw + tx * tw], None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("heightmap", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--panel-mm", type=float, nargs="+", required=True, help="W [H] in mm (H defaults to W)")
    ap.add_argument("--relief-mm", type=float, required=True)
    ap.add_argument("--base-mm", type=float, default=10.0, help="panel ground proud of the wall (default 10)")
    ap.add_argument("--margin-mm", type=float, default=120.0, help="wall shown around the panel in the poster")
    ap.add_argument("--layout", choices=["panel", "field"], default="panel")
    ap.add_argument("--field-tiles", type=int, nargs=2, default=[2, 2], help="tiles across, down in the field poster")
    ap.add_argument("--sizes", default="2048,1024", help="texture long sides, largest first")
    ap.add_argument("--pitch-mm", type=float, help="override the measured dominant period (mm)")
    for flag, what in (("el", "default key elevation (deg)"), ("ambient", "ambient fill"), ("bounce", "bounce fill"),
                       ("penumbra-frac", "shadow edge blur / shadow length"), ("shadow-strength", "shadow strength 0..1")):
        ap.add_argument("--" + flag, type=float, help="override the house-light " + what + " for this design")
    ap.add_argument("--normal-q", type=int, default=90, help="WebP quality of the normal maps (101 = lossless)")
    a = ap.parse_args()
    if len(a.panel_mm) == 1:
        a.panel_mm = [a.panel_mm[0], a.panel_mm[0]]
    a.out.mkdir(parents=True, exist_ok=True)
    wrap = a.layout == "field"

    src = read_hm16(a.heightmap)
    global SHADE
    pitch = a.pitch_mm or measure_pitch_mm(src, a.panel_mm[0], a.panel_mm[1])
    light = house_light(a.relief_mm, pitch)
    SHADE = {**SHADE, **{k: v for k, v in light.items() if k != "fill"}}
    over = {"elDefault": a.el, "ambient": a.ambient, "bounce": a.bounce, "penumbraFrac": a.penumbra_frac,
            "shadowStrength": a.shadow_strength}
    SHADE = {**SHADE, **{k: v for k, v in over.items() if v is not None}}
    print(f"pitch {pitch:.1f} mm; key az {SHADE['azDefault']:.0f} el {SHADE['elDefault']}; fill {light['fill']}; "
          f"ambient {SHADE['ambient']}; penumbra {SHADE['penumbraDeg']} deg")
    src = soften(src, wrap)  # after the pitch read: every LOD, normal map and poster below comes from the 1-texel low-pass
    sizes = [int(s) for s in a.sizes.split(",")]
    fw, fh = fit(src.shape, sizes[0])
    var_full = albedo_noise((fh, fw))
    files = {}
    gl_inputs = None
    for side in sizes:
        w, h = fit(src.shape, side)
        h01 = resize(src, w, h)
        n = bake_normals(h01, a.relief_mm, a.panel_mm[0] / w, wrap)
        hw, hh = max(1, w // 2), max(1, h // 2)
        h8 = np.rint(np.clip(resize(src, hw, hh), 0, 1) * 255).astype(np.uint8)
        alb8 = np.clip(np.rint(128 + 127 * resize(var_full, hw, hh)), 0, 255).astype(np.uint8)
        packed = np.dstack([h8, alb8, np.zeros_like(h8)])
        nopts = {"lossless": True, "quality": 100} if a.normal_q > 100 else {"quality": a.normal_q}
        Image.fromarray(to_rgb8(n), "RGB").save(a.out / f"normal-{side}.webp", method=6, **nopts)
        Image.fromarray(packed, "RGB").save(a.out / f"height-{side // 2}.webp", lossless=True, quality=100, method=6)
        files[str(side)] = {"normal": f"normal-{side}.webp", "height": f"height-{side // 2}.webp"}
        if side == sizes[0]:
            poster_inputs = (n, h01, var_full)
        if side == sizes[-1]:
            gl_inputs = None if wrap else gl_view(a, side, pitch, a.out / f"normal-{side}.webp", h8)

    render = poster_field if wrap else poster_panel
    if gl_inputs:
        poster_inputs = (gl_inputs[0], gl_inputs[1], var_full)
    poster, wall = render(*poster_inputs, a)
    img = Image.fromarray(poster)
    img.save(a.out / "poster-1680.jpg", quality=POSTER_Q, optimize=True, progressive=True)
    img.resize((round(img.width / 2), round(img.height / 2)), Image.LANCZOS).save(
        a.out / "poster-840.jpg", quality=POSTER_Q, optimize=True, progressive=True)
    manifest = {"source": a.heightmap.name, "panelWmm": a.panel_mm[0], "panelHmm": a.panel_mm[1],
                "reliefMm": a.relief_mm, "baseMm": a.base_mm, "marginMm": a.margin_mm, "layout": a.layout,
                "fieldTiles": a.field_tiles if wrap else [1, 1], "wall": wall,
                "poster": [img.width, img.height], "textures": files,
                "posters": ["poster-840.jpg", "poster-1680.jpg"], "heightBits": 8, "pitchMm": round(pitch, 1), "shade": SHADE}
    (a.out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    write_variants(a.out)  # poster-1080.jpg + WebP renditions, served by build_designs / build_process
    for f in sorted(a.out.iterdir()):
        print(f"{f.name:22s} {f.stat().st_size / 1024:7.0f} KB")
    print(f"layout {a.layout}; poster {img.width}x{img.height}; wall {wall}")


if __name__ == "__main__":
    main()
