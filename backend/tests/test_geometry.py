import io
import xml.etree.ElementTree as ET

import cv2
import numpy as np
import pytest
from PIL import Image

from app import slicer
from app.inflate import boxy, front_half_widths, half_thickness, top_half_widths, without_stalks
from app.pipeline import PANEL, PANEL_DEPTH, build_template, prepare, prepare_mask
from app.render import page_svg, pages_pdf


def disk(r=100, pad=20):
    n = 2 * (r + pad)
    yy, xx = np.mgrid[:n, :n]
    return (xx - n / 2 + 0.5) ** 2 + (yy - n / 2 + 0.5) ** 2 < r * r


def bar(w=400, h=100, pad=20):
    m = np.zeros((h + 2 * pad, w + 2 * pad), bool)
    m[pad:pad + h, pad:pad + w] = True
    return m


def snowman():
    m = np.zeros((420, 300), bool)
    cv2.circle(m.view(np.uint8), (150, 110), 70, 1, -1)
    cv2.circle(m.view(np.uint8), (150, 290), 110, 1, -1)
    return m


def test_inflated_disk_is_a_sphere():
    m = disk(100)
    h = half_thickness(m)
    c = m.shape[0] // 2
    assert h[c, c] == pytest.approx(100, rel=0.05)
    assert h[c, c + 50] == pytest.approx(np.sqrt(100**2 - 50**2), rel=0.06)


def test_inflated_bar_is_a_round_tube():
    # Infinite strip of half-width a gives depth sqrt(2) * a at the middle.
    m = bar(400, 100)
    h = half_thickness(m)
    assert h[70, 220] == pytest.approx(np.sqrt(2) * 50, rel=0.08)


def test_rib_through_disk_center_is_a_circle():
    prep = prepare_mask(disk(100))
    c = prep.mask.shape[1] / 2
    loops = slicer.rib_loops(prep.signed, c, 1.0)
    assert len(loops) == 1
    w, y = loops[0][:, 0], loops[0][:, 1]
    assert w.max() == pytest.approx(100, rel=0.06)
    assert w.min() == pytest.approx(-100, rel=0.06)
    assert y.max() - y.min() == pytest.approx(200, rel=0.03)


def test_rib_height_matches_profile_and_thickness_scales_depth():
    prep = prepare_mask(snowman())
    for x in (110.0, 150.0, 200.0):
        segs = slicer.column_intervals(prep.sdf, x)
        a, b = min(s[0] for s in segs), max(s[1] for s in segs)
        loops = slicer.rib_loops(prep.signed, x, 1.0)
        top = min(l[:, 1].min() for l in loops)
        bottom = max(l[:, 1].max() for l in loops)
        assert top == pytest.approx(a, abs=2.0)
        assert bottom == pytest.approx(b, abs=2.0)
        thin = slicer.rib_loops(prep.signed, x, 0.5)
        assert max(l[:, 0].max() for l in thin) == pytest.approx(
            0.5 * max(l[:, 0].max() for l in loops), rel=0.1)


def test_rib_through_two_parts_gives_two_loops():
    m = np.zeros((300, 200), bool)
    m[20:120, 40:160] = True
    m[180:280, 40:160] = True
    prep = prepare_mask(m)
    assert len(slicer.rib_loops(prep.signed, 100.0, 1.0)) == 2


@pytest.mark.parametrize("detail", [1, 3, 5])
def test_template_renders(detail):
    prep = prepare_mask(snowman())
    t = build_template(prep, {"detail": detail, "size_cm": 12, "features": True})
    assert t.info["ribs"] >= 3
    assert max(t.info["size_mm"]) == pytest.approx(120, abs=0.5)
    for p in t.pages:
        ET.fromstring(page_svg(p))  # well-formed
    assert pages_pdf(t.pages).startswith(b"%PDF")
    assert not t.warnings


def test_more_detail_means_more_ribs():
    prep = prepare_mask(snowman())
    counts = [build_template(prep, {"detail": d}).info["ribs"] for d in (1, 3, 5)]
    assert counts == sorted(counts) and counts[0] < counts[-1]


def test_round_shape_is_unchanged():
    prep = prepare_mask(snowman())
    today = build_template(prep, {})
    # Round ignores width and panels, which only apply to boxy shapes.
    t = build_template(prep, {"shape": 0, "width_cm": 20, "panels": True})
    assert t.model == today.model
    assert [page_svg(p) for p in t.pages] == [page_svg(p) for p in today.pages]
    assert t.info["width_cm"] is None


def test_boxy_ribs_have_flat_sides_at_the_width():
    prep = prepare_mask(bar())  # 400 x 100 px, like a car from the side
    half = 50.0
    flat_share = {}
    for name, field in (("round", prep.signed), ("boxy", boxy(prep.signed, half, 6.0))):
        (loop,) = slicer.rib_loops(field, 220.0, 1.0)
        w, y = np.abs(loop[:, 0]), loop[:, 1]
        near_max = y[w > 0.95 * w.max()]
        flat_share[name] = (near_max.max() - near_max.min()) / (y.max() - y.min())
        if name == "boxy":
            assert w.max() == pytest.approx(half, rel=0.03)
    assert flat_share["boxy"] > 0.6  # flat sides for most of the height
    assert flat_share["round"] < 0.4  # today's rounded cross section


def test_boxy_width_sets_depth_and_defaults_from_length():
    prep = prepare_mask(bar())
    t = build_template(prep, {"shape": 4, "size_cm": 40})  # 400 px long -> 1 mm per px
    assert t.info["width_cm"] == pytest.approx(16.0)  # 40% of the 40 cm length
    depth = max(abs(p[2]) for line in t.model for p in line["pts"])
    assert depth == pytest.approx(80.0, rel=0.03)
    # The width replaces the thickness slider.
    thin = build_template(prep, {"shape": 4, "size_cm": 40, "thickness": 0.3})
    assert thin.model == t.model
    wide = build_template(prep, {"shape": 4, "size_cm": 40, "width_cm": 30})
    assert max(abs(p[2]) for line in wide.model for p in line["pts"]) == pytest.approx(150.0, rel=0.03)


def test_side_panels():
    prep = prepare_mask(bar())
    t = build_template(prep, {"shape": 4, "size_cm": 40, "width_cm": 20, "panels": True})
    panels = [line for line in t.model if line["color"] == PANEL]
    assert len(panels) == 2  # one each side
    depths = sorted(line["pts"][0][2] for line in panels)
    assert depths[0] == pytest.approx(-depths[1])
    assert depths[1] == pytest.approx(PANEL_DEPTH * 100.0, rel=0.03)
    for line in panels:
        pts = np.asarray(line["pts"])
        assert np.ptp(pts[:, 2]) == 0  # flat, parallel to the photo
        assert np.ptp(pts[:, 0]) == pytest.approx(400.0, rel=0.06)  # about as long as the outline
    svg = "".join(page_svg(p) for p in t.pages)
    assert "Side panel: make 2" in svg and PANEL in svg
    assert all("won't fit" in w for w in t.warnings)  # 40 cm is bigger than A4, nothing else


def car_front(scale=1.0, pad=30):
    """A stand-in front view: a wide body (bottom 60%) under a narrower cabin (top 40%), 100 px tall at scale 1."""
    h, body, cabin = round(100 * scale), round(160 * scale), round(100 * scale)
    m = np.zeros((h + 2 * pad, body + 2 * pad), bool)
    top = pad + round(0.4 * h)
    m[pad:top, pad + (body - cabin) // 2:pad + (body + cabin) // 2] = True
    m[top:pad + h, pad:pad + body] = True
    return m


def test_front_widths_line_up_by_height_at_any_zoom():
    side_rows, top, bottom = 140, 20.0, 120.0  # bar(): 100 px tall, rows 20..120
    for zoom in (0.5, 1.0, 3.0):
        w = front_half_widths(car_front(zoom), top, bottom, side_rows)
        assert w[60:115].mean() == pytest.approx(80.0, rel=0.03)  # the body: 160 / 2 in side pixels
        assert w[25:55].mean() == pytest.approx(50.0, rel=0.03)  # the cabin: 100 / 2
        assert w[:19].max() == 0 and w[121:].max() == 0  # nothing above or below the object


def test_mirrors_are_left_out_of_the_front():
    plain = car_front()  # cabin x 60..160 above row 70, body x 30..190 below
    mirrored = plain.copy()
    mirrored[52:64, 36:52] = mirrored[52:64, 168:184] = True  # mirror heads beside the cabin...
    mirrored[57:60, 52:60] = mirrored[57:60, 160:168] = True  # ...on thin stalks
    w_plain = front_half_widths(plain, 20.0, 120.0, 140)
    w_mirrored = front_half_widths(mirrored, 20.0, 120.0, 140)
    assert w_mirrored[42:54].max() < 55  # the cabin's 50, not the mirrors' 74
    assert np.abs(w_mirrored - w_plain).max() < 3  # px; the opening only rounds the corners a little
    assert without_stalks(mirrored).sum() == without_stalks(plain).sum()


def rib_half_widths(t, x_mm):
    """The widest |depth| of the rib at x_mm in the 3D model: in its top 30% (the cabin) and the rest."""
    (rib,) = [np.asarray(l["pts"]) for l in t.model if np.ptp(np.asarray(l["pts"])[:, 0]) == 0
              and abs(l["pts"][0][0] - x_mm) < 1]
    y_lo, y_hi = rib[:, 1].min(), rib[:, 1].max()  # y is up in the model
    cut = y_hi - 0.3 * (y_hi - y_lo)
    upper, lower = rib[rib[:, 1] > cut], rib[rib[:, 1] < cut]
    return np.abs(upper[:, 2]).max(), np.abs(lower[:, 2]).max()


@pytest.mark.parametrize("zoom", [0.7, 2.0])
def test_front_photo_sets_the_width_at_each_height(zoom):
    prep = prepare_mask(bar())  # 400 x 100 px; at 40 cm, 1 mm per px
    t = build_template(prep, {"size_cm": 40, "shape": 4, "width_cm": 50, "ribs": 1}, prepare_mask(car_front(zoom)))
    assert t.info["front"] and t.info["width_cm"] == pytest.approx(16.0, rel=0.03)  # not the 50 cm asked for
    top, bottom = rib_half_widths(t, 0.0)  # the one rib, through the middle
    assert bottom == pytest.approx(80.0, rel=0.04)
    assert top == pytest.approx(50.0, rel=0.06)  # the cabin is narrower


def car_top(zoom=1.0, wide=False, pad=30):
    """A stand-in top view, nose up: 400 px long, 160 wide, the first quarter tapering to 80 wide at the nose."""
    n, half = round(400 * zoom), 80 * zoom
    t = np.arange(n) / n
    w = np.where(t < 0.25, half * (0.5 + 2 * t), half)
    m = np.zeros((n + 2 * pad, round(2 * half) + 2 * pad), bool)
    xs = np.arange(m.shape[1]) - m.shape[1] / 2 + 0.5
    m[pad:pad + n] = np.abs(xs)[None, :] < w[:, None]
    return np.rot90(m) if wide else m  # rot90: nose to the left


@pytest.mark.parametrize("zoom,wide", [(0.6, False), (1.5, False), (1.0, True)])
def test_top_widths_line_up_by_the_ends(zoom, wide):
    cols = 440  # bar(): 400 px long, columns 20..420
    w = top_half_widths(car_top(zoom, wide), 20.0, 420.0, cols)
    assert w[25] == pytest.approx(42.0, abs=3)  # the narrow nose at the left end
    assert w[200:400].mean() == pytest.approx(80.0, rel=0.03)
    assert w[:19].max() == 0 and w[421:].max() == 0
    flipped = top_half_widths(car_top(zoom, wide), 20.0, 420.0, cols, flip=True)
    assert flipped[415] == pytest.approx(42.0, abs=3) and flipped[60:240].mean() == pytest.approx(80.0, rel=0.03)


def ring_half_width_at(t, x_mm):
    """The |depth| of the bottom ring (B, the body) at x_mm along the length, in the 3D model."""
    ring = min((np.asarray(l["pts"]) for l in t.model if np.ptp(np.asarray(l["pts"])[:, 1]) == 0
                and np.ptp(np.asarray(l["pts"])[:, 2]) > 0), key=lambda r: r[0, 1])
    a, b = ring, np.roll(ring, -1, axis=0)  # each edge of the closed loop
    hit = (a[:, 0] - x_mm) * (b[:, 0] - x_mm) <= 0
    t = (x_mm - a[hit, 0]) / np.where(b[hit, 0] == a[hit, 0], 1, b[hit, 0] - a[hit, 0])
    return np.abs(a[hit, 2] + t * (b[hit, 2] - a[hit, 2])).max()  # where the loop crosses x = x_mm


def test_top_photo_narrows_the_nose():
    prep = prepare_mask(bar())  # 400 x 100 px; at 40 cm, 1 mm per px; model x runs -200..200
    front = prepare_mask(car_front())
    both = build_template(prep, {"size_cm": 40, "shape": 4}, front, prepare_mask(car_top()))
    assert both.info["top"] and both.info["front"]
    assert ring_half_width_at(both, -185) < 0.65 * ring_half_width_at(both, 50)  # the nose is narrower
    no_top = build_template(prep, {"size_cm": 40, "shape": 4}, front)
    assert ring_half_width_at(no_top, -185) > 0.85 * ring_half_width_at(no_top, 50)  # square-ish without it
    flipped = build_template(prep, {"size_cm": 40, "shape": 4, "top_flip": True}, front, prepare_mask(car_top()))
    assert ring_half_width_at(flipped, 185) < 0.65 * ring_half_width_at(flipped, -50)
    # On its own, the top photo sets the width too.
    alone = build_template(prep, {"size_cm": 40, "shape": 0}, None, prepare_mask(car_top()))
    assert alone.info["width_cm"] == pytest.approx(16.0, rel=0.03)


def test_front_photo_works_with_round_and_panels():
    prep, front = prepare_mask(bar()), prepare_mask(car_front())
    t = build_template(prep, {"size_cm": 40, "shape": 0, "panels": True}, front)
    assert t.info["params"]["panels"]
    assert len([l for l in t.model if l["color"] == PANEL]) == 2
    # Round is gentler than Brick: less of the rib sits at the full width.
    brick = build_template(prep, {"size_cm": 40, "shape": 4}, front)
    assert t.model != brick.model


def test_oversize_warns():
    prep = prepare_mask(snowman())
    t = build_template(prep, {"size_cm": 60})
    assert any("won't fit" in w for w in t.warnings)


def test_prepare_from_transparent_png():
    rgba = np.zeros((400, 300, 4), np.uint8)
    cv2.ellipse(rgba, (150, 200), (100, 160), 0, 0, 360, (40, 90, 200, 255), -1)
    buf = io.BytesIO()
    Image.fromarray(rgba).save(buf, "PNG")
    prep = prepare(buf.getvalue())
    ys, xs = np.nonzero(prep.mask)
    aspect = (ys.max() - ys.min()) / (xs.max() - xs.min())
    assert aspect == pytest.approx(1.6, rel=0.05)
