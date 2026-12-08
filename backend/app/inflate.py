"""Turn a flat silhouette into a rounded 3D body.

We solve the Poisson equation  lap(u) = -1  inside the mask with u = 0 on the
edge, then take  h = sqrt(4u).  For a disk of radius R this gives exactly a
sphere (h = sqrt(R^2 - r^2)); for long strips it gives near-round tubes. Unlike
a plain distance transform, thin parts (legs, ears) stay thin and big parts
stay fat, because the solution adapts to the local width.

The object is assumed mirror-symmetric front-to-back, so h is the half
thickness: the body occupies |depth| <= h(x, y).

That suits rounded things (animals, fruit, characters). Boxy things like cars
come out as cigars, so boxy() can square the body up to a chosen width, and
fit_to_views() can take the width from front and top photos.
"""
from __future__ import annotations

import cv2
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.linalg import spsolve

SOLVE_SIZE = 300


def half_thickness(mask: np.ndarray, solve_size: int = SOLVE_SIZE) -> np.ndarray:
    H, W = mask.shape
    s = max(H, W) / solve_size if max(H, W) > solve_size else 1.0
    size = (max(1, round(W / s)), max(1, round(H / s)))
    small = cv2.resize(mask.astype(np.float32), size, interpolation=cv2.INTER_AREA) > 0.5
    h, w = small.shape

    ys, xs = np.nonzero(small)
    n = len(ys)
    if n == 0:
        return np.zeros(mask.shape, np.float32)
    idx = -np.ones(small.shape, np.int64)
    idx[ys, xs] = np.arange(n)

    rows, cols, vals = [np.arange(n)], [np.arange(n)], [np.full(n, 4.0)]
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        ny, nx = ys + dy, xs + dx
        ok = (ny >= 0) & (ny < h) & (nx >= 0) & (nx < w)
        j = np.full(n, -1)
        j[ok] = idx[ny[ok], nx[ok]]
        inside = j >= 0
        rows.append(np.nonzero(inside)[0])
        cols.append(j[inside])
        vals.append(np.full(int(inside.sum()), -1.0))
    A = csr_matrix(
        (np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n)
    )
    u = spsolve(A, np.ones(n))

    U = np.zeros(small.shape, np.float32)
    U[ys, xs] = u
    # Upsample u (smooth) rather than h (sqrt-steep at the edge), then convert
    # from coarse-pixel units to work-pixel units.
    U = cv2.resize(U, (W, H), interpolation=cv2.INTER_LINEAR)
    hfull = s * np.sqrt(4.0 * np.maximum(U, 0.0))
    hfull[~mask] = 0.0
    return hfull.astype(np.float32)


def boxy(signed: np.ndarray, half_width: float, k: float) -> np.ndarray:
    """Square up the balloon: rise k times faster from the outline, then level off smoothly at half_width.

    Takes and returns a signed_height field (see signed_fields); only the inside changes. Boxy objects like
    cars get flat sides and rounded edges instead of round cross sections, at their real width.
    """
    out = signed.copy()
    inside = signed > 0
    out[inside] = half_width * np.tanh(k * signed[inside] / half_width)
    return out


# Parts joined on by a stalk thinner than this share of the object's smaller side (mirrors, antennas) are dropped
# from front and top photos before measuring widths. 3% was too small to cut a car's mirror stalks.
STALK_FRAC = 0.05


def without_stalks(mask: np.ndarray, frac: float = STALK_FRAC) -> np.ndarray:
    """The mask minus small parts joined on by thin stalks, like a car's side mirrors and antenna.

    Opens the mask with a disk (radius frac of the object's smaller side), which cuts the stalks, then keeps
    the biggest piece, which drops what they held. The body keeps its shape apart from slightly rounder corners.
    """
    ys, xs = np.nonzero(mask)
    r = max(1, round(frac * min(np.ptp(ys), np.ptp(xs))))
    disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    opened = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_OPEN, disk)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(opened)
    if n < 2:  # nothing left: the object is thinner than the disk, so keep it as it is
        return mask
    return labels == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])


def _half_widths(view: np.ndarray) -> np.ndarray:
    """The view's half-width at each row from its top to its bottom, mirrors and the like left out.

    At each row it's the larger of left and right from the centre line, so a slightly off-centre photo isn't made
    narrower. Only the outermost width counts (gaps, like between wheels, fill in). The rows span the object as
    photographed, stalks included, because the side view shows those too (a car's antenna, say).
    """
    ys, _ = np.nonzero(view)
    body = without_stalks(view)
    _, xs = np.nonzero(body)
    centre = (xs.min() + xs.max() + 1) / 2
    band = body[ys.min():ys.max() + 1]
    filled = band.any(axis=1)
    left = band.argmax(axis=1)
    right = band.shape[1] - band[:, ::-1].argmax(axis=1)
    return np.where(filled, np.maximum(centre - left, right - centre), 0.0)


def _line_up(half: np.ndarray, lo: float, hi: float, n: int) -> np.ndarray:
    """Stretch half-widths measured along one view onto the side view's pixels lo..hi (of n), scaling them too."""
    m, span = len(half), hi - lo
    p = np.arange(n) + 0.5  # side-view pixel centres
    f = (p - lo) * m / span - 0.5  # the same places in the other view
    out = np.interp(f, np.arange(m), half) * span / m
    out[(p < lo) | (p > hi)] = 0.0
    return out.astype(np.float32)


def front_half_widths(front: np.ndarray, top: float, bottom: float, rows: int) -> np.ndarray:
    """The front view's half-width at each row of the side view, in side-view pixels.

    The two views are lined up by the object's top and bottom, so either photo can be any size or zoom. Rows above
    or below the side view's object are 0. See _half_widths for how the width at each height is measured.
    """
    return _line_up(_half_widths(front), top, bottom, rows)


def top_half_widths(top_view: np.ndarray, left: float, right: float, cols: int, flip: bool = False) -> np.ndarray:
    """The top view's half-width at each column of the side view, in side-view pixels.

    The object's length runs along the top photo's longer side, and the views are lined up by the object's two
    ends. The top photo's top end (or left end, if it's wider than tall) goes to the side photo's left end; flip
    swaps them, for when the object faces the other way in one of the photos.
    """
    ys, xs = np.nonzero(top_view)
    along = top_view if np.ptp(ys) >= np.ptp(xs) else top_view.T
    half = _half_widths(along)
    return _line_up(half[::-1] if flip else half, left, right, cols)


def fit_to_views(signed: np.ndarray, k: float, rows: np.ndarray | None = None,
                 cols: np.ndarray | None = None) -> np.ndarray:
    """Give the body the front view's width at each height and the top view's along its length, rounded like boxy().

    rows: half-widths per row (see front_half_widths); cols: per column (see top_half_widths). Either may be
    None. Rounding alone, up to the narrower view's full width, keeps the nose and tail from being cut off square
    when there's no top view; the front view narrows the cabin and roof, the top view the nose and tail.
    """
    limits = [w for w in (rows, cols) if w is not None]
    out = boxy(signed, min(float(w.max()) for w in limits), k)
    limit = np.full(signed.shape, np.inf, np.float32)
    if rows is not None:
        limit = np.minimum(limit, rows[:, None])
    if cols is not None:
        limit = np.minimum(limit, cols[None, :])
    inside = signed > 0
    out[inside] = np.maximum(np.minimum(out[inside], limit[inside]), 0.5)  # 0.5: as signed_fields keeps it > 0
    return out


def signed_fields(mask: np.ndarray, height: np.ndarray):
    """Return (sdf, signed_height).

    sdf: signed distance to the silhouette edge, > 0 inside.
    signed_height: half thickness inside, minus the distance to the object
    outside. Its zero level is the silhouette, so slicing it gives cross
    sections whose extent matches the profile outline.
    """
    m = mask.astype(np.uint8)
    dt_in = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    dt_out = cv2.distanceTransform(1 - m, cv2.DIST_L2, 5)
    sdf = dt_in - dt_out
    signed = np.where(mask, np.maximum(height, 0.5), -dt_out).astype(np.float32)
    return sdf.astype(np.float32), signed
