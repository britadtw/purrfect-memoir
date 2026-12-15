#!/usr/bin/env python3
"""Draws the 晨光海岸生日派對 (seaside-party) theme art as SVG.

Run:  python3 assets-src/themes/seaside-party/build.py
Then: sh assets-src/themes/seaside-party/render.sh   (SVG -> JPG via headless Chrome)

Standard library only. Every shape is computed here so the art can be tweaked by editing numbers.
"""
import math
import os
import random

OUT_DIR = os.path.dirname(os.path.abspath(__file__))

# ── Palette ────────────────────────────────────────────────────────────
PAPER = "#FBF8F1"
PAPER_EDGE = "#F6F1E7"
INK = "#5E5048"          # soft sepia line work, like the other themes' watercolor outlines
SEA_DEEP = "#3E8AA6"
SEA = "#6DB3C7"
SEA_LIGHT = "#A9D8E2"
FOAM = "#F4FBFB"
SKY_TOP = "#BFE2EC"
SKY_LOW = "#FCE6CF"
SUN = "#FFE0AE"
CORAL = "#EE8B6E"
CORAL_DEEP = "#D96B52"
SAND = "#EBD3AE"
WOOD = "#D8B48A"
WOOD_DARK = "#B98E63"
LEMON = "#F6D774"
GOLD = "#D6AE6C"


def f(n):
    return f"{n:.1f}".rstrip("0").rstrip(".")


def pts(points):
    return " ".join(f"{f(x)},{f(y)}" for x, y in points)


# ── Shared filters: wobbly watercolor edges, pigment grain, paper texture ─────
def defs_common(seed=3):
    return f"""
    <filter id="wc" x="-6%" y="-6%" width="112%" height="112%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.032" numOctaves="2" seed="{seed}" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="6" xChannelSelector="R" yChannelSelector="G" result="wobble"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="{seed + 6}" result="grain"/>
      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.4 1.2" result="pigment"/>
      <feComposite in="wobble" in2="pigment" operator="in"/>
    </filter>
    <filter id="wcSoft" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="{seed + 2}" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="12" xChannelSelector="R" yChannelSelector="G" result="wobble"/>
      <feGaussianBlur in="wobble" stdDeviation="1.2"/>
    </filter>
    <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="{seed + 11}" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="2.4" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="blur6"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="blur18" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="18"/></filter>
    <filter id="paperGrain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="{seed + 21}"/>
      <feColorMatrix type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.40  0 0 0 0 0.33  0 0 0 0.9 -0.32"/>
    </filter>
    """


def paper_background(w, h):
    return f"""
    <radialGradient id="paperGlow" cx="50%" cy="45%" r="75%">
      <stop offset="0" stop-color="{PAPER}"/>
      <stop offset="1" stop-color="{PAPER_EDGE}"/>
    </radialGradient>
    """, f"""<rect width="{w}" height="{h}" fill="url(#paperGlow)"/>"""


def paper_grain_overlay(w, h, opacity=0.3):
    return f"""<rect width="{w}" height="{h}" filter="url(#paperGrain)" opacity="{opacity}" style="mix-blend-mode:multiply"/>"""


# ── Reusable motifs ────────────────────────────────────────────────────
def scallop_shell(cx, cy, r, fill, rib, line=INK, ribs=9, line_opacity=0.55, rotate=0):
    """Scallop shell: a fan of ribs from a hinge, scalloped top edge, two small ears."""
    hinge = (cx, cy + r * 0.55)
    start, end = math.radians(-152), math.radians(-28)
    tips = []
    for i in range(ribs + 1):
        a = start + (end - start) * i / ribs
        tips.append((hinge[0] + r * math.cos(a), hinge[1] + r * math.sin(a)))
    d = [f"M {f(hinge[0] - r * 0.16)} {f(hinge[1])}", f"L {f(tips[0][0])} {f(tips[0][1])}"]
    for i in range(ribs):
        a_mid = start + (end - start) * (i + 0.5) / ribs
        cxm = hinge[0] + r * 1.1 * math.cos(a_mid)
        cym = hinge[1] + r * 1.1 * math.sin(a_mid)
        d.append(f"Q {f(cxm)} {f(cym)} {f(tips[i + 1][0])} {f(tips[i + 1][1])}")
    d.append(f"L {f(hinge[0] + r * 0.16)} {f(hinge[1])} Z")
    rib_lines = "".join(
        f'<path d="M {f(hinge[0])} {f(hinge[1] - r * 0.05)} L {f(hinge[0] + (x - hinge[0]) * 0.93)} {f(hinge[1] + (y - hinge[1]) * 0.93)}" stroke="{rib}" stroke-width="{f(max(1.2, r * 0.035))}" stroke-linecap="round" opacity="0.85"/>'
        for x, y in tips[1:-1]
    )
    ear_w, ear_h = r * 0.34, r * 0.16
    ears = (
        f'<path d="M {f(hinge[0] - r * 0.05)} {f(hinge[1] - ear_h * 0.2)} L {f(hinge[0] - ear_w)} {f(hinge[1] - ear_h * 0.1)} '
        f'L {f(hinge[0] - ear_w * 0.92)} {f(hinge[1] + ear_h)} L {f(hinge[0] - r * 0.05)} {f(hinge[1] + ear_h * 0.9)} Z" fill="{fill}"/>'
        f'<path d="M {f(hinge[0] + r * 0.05)} {f(hinge[1] - ear_h * 0.2)} L {f(hinge[0] + ear_w)} {f(hinge[1] - ear_h * 0.1)} '
        f'L {f(hinge[0] + ear_w * 0.92)} {f(hinge[1] + ear_h)} L {f(hinge[0] + r * 0.05)} {f(hinge[1] + ear_h * 0.9)} Z" fill="{fill}"/>'
    )
    stroke_w = f(max(1.2, r * 0.03))
    return f"""
    <g transform="rotate({rotate} {f(cx)} {f(cy)})">
      {ears}
      <path d="{' '.join(d)}" fill="{fill}"/>
      {rib_lines}
      <path d="{' '.join(d)}" fill="none" stroke="{line}" stroke-width="{stroke_w}" stroke-linejoin="round" opacity="{line_opacity}" filter="url(#ink)"/>
    </g>"""


def starfish(cx, cy, R, fill, dots="#FFE7D6", rotate=0, line=INK):
    inner = R * 0.42
    d = []
    for i in range(5):
        a = math.radians(-90 + rotate + i * 72)
        a_prev_in = math.radians(-90 + rotate + i * 72 - 36)
        a_next_in = math.radians(-90 + rotate + i * 72 + 36)
        tip = (cx + R * math.cos(a), cy + R * math.sin(a))
        p_in = (cx + inner * math.cos(a_prev_in), cy + inner * math.sin(a_prev_in))
        n_in = (cx + inner * math.cos(a_next_in), cy + inner * math.sin(a_next_in))
        if i == 0:
            d.append(f"M {f(p_in[0])} {f(p_in[1])}")
        # rounded arm tip
        c1 = (cx + R * 1.06 * math.cos(a - 0.13), cy + R * 1.06 * math.sin(a - 0.13))
        c2 = (cx + R * 1.06 * math.cos(a + 0.13), cy + R * 1.06 * math.sin(a + 0.13))
        d.append(f"Q {f((p_in[0] + c1[0]) / 2)} {f((p_in[1] + c1[1]) / 2)} {f(c1[0])} {f(c1[1])}")
        d.append(f"Q {f(tip[0])} {f(tip[1])} {f(c2[0])} {f(c2[1])}")
        d.append(f"Q {f((n_in[0] + c2[0]) / 2)} {f((n_in[1] + c2[1]) / 2)} {f(n_in[0])} {f(n_in[1])}")
    d.append("Z")
    dot_marks = []
    for i in range(5):
        a = math.radians(-90 + rotate + i * 72)
        for k in (0.3, 0.5, 0.7):
            dot_marks.append(
                f'<circle cx="{f(cx + R * k * math.cos(a))}" cy="{f(cy + R * k * math.sin(a))}" r="{f(R * 0.045)}" fill="{dots}"/>'
            )
    path = " ".join(d)
    return f"""
    <g>
      <path d="{path}" fill="{fill}"/>
      {''.join(dot_marks)}
      <path d="{path}" fill="none" stroke="{line}" stroke-width="{f(max(1.1, R * 0.03))}" stroke-linejoin="round" opacity="0.5" filter="url(#ink)"/>
    </g>"""


def sparkle(cx, cy, s, color=GOLD, opacity=0.9):
    return (
        f'<path d="M {f(cx)} {f(cy - s)} Q {f(cx + s * 0.14)} {f(cy - s * 0.14)} {f(cx + s)} {f(cy)} '
        f'Q {f(cx + s * 0.14)} {f(cy + s * 0.14)} {f(cx)} {f(cy + s)} Q {f(cx - s * 0.14)} {f(cy + s * 0.14)} {f(cx - s)} {f(cy)} '
        f'Q {f(cx - s * 0.14)} {f(cy - s * 0.14)} {f(cx)} {f(cy - s)} Z" fill="{color}" opacity="{opacity}"/>'
    )


def wave_line(x0, x1, y, amp, wavelength, phase=0.0, step=6):
    p = []
    x = x0
    while x <= x1:
        p.append((x, y + amp * math.sin((x / wavelength) * 2 * math.pi + phase)))
        x += step
    return "M " + " L ".join(f"{f(a)} {f(b)}" for a, b in p)


def gull(cx, cy, s, color="#6F6A66"):
    return (
        f'<path d="M {f(cx - s)} {f(cy)} Q {f(cx - s * 0.5)} {f(cy - s * 0.55)} {f(cx)} {f(cy)} '
        f'Q {f(cx + s * 0.5)} {f(cy - s * 0.55)} {f(cx + s)} {f(cy)}" fill="none" stroke="{color}" '
        f'stroke-width="{f(s * 0.16)}" stroke-linecap="round" opacity="0.75"/>'
    )


def bunting(x0, y0, x1, y1, sag, n, colors, flag_w, flag_h):
    """Quadratic string with triangle flags hanging along it."""
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 + sag
    out = [f'<path d="M {f(x0)} {f(y0)} Q {f(cx)} {f(cy)} {f(x1)} {f(y1)}" fill="none" stroke="{INK}" stroke-width="2" opacity="0.55"/>']

    def at(t):
        x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t ** 2 * x1
        y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t ** 2 * y1
        return x, y

    for i in range(n):
        t = (i + 0.5) / n
        x, y = at(t)
        xa, ya = at(max(0, t - 0.018))
        xb, yb = at(min(1, t + 0.018))
        ang = math.degrees(math.atan2(yb - ya, xb - xa))
        col = colors[i % len(colors)]
        out.append(
            f'<g transform="translate({f(x)} {f(y)}) rotate({f(ang)})">'
            f'<path d="M {f(-flag_w / 2)} 0 L {f(flag_w / 2)} 0 L 0 {f(flag_h)} Z" fill="{col}"/>'
            f'<path d="M {f(-flag_w / 2)} 0 L {f(flag_w / 2)} 0 L 0 {f(flag_h)} Z" fill="none" stroke="{INK}" stroke-width="1.4" opacity="0.4"/>'
            f"</g>"
        )
    return "".join(out)


def lighthouse(x, base_y, h, w):
    """Tapered white tower with coral bands, gallery and a glowing lamp."""
    top_w = w * 0.68
    top_y = base_y - h
    body = f"M {f(x - w / 2)} {f(base_y)} L {f(x - top_w / 2)} {f(top_y)} L {f(x + top_w / 2)} {f(top_y)} L {f(x + w / 2)} {f(base_y)} Z"
    bands = []
    for k in (0.18, 0.52):
        y_a = base_y - h * k
        y_b = base_y - h * (k + 0.16)
        wa = w - (w - top_w) * k
        wb = w - (w - top_w) * (k + 0.16)
        bands.append(
            f'<path d="M {f(x - wa / 2)} {f(y_a)} L {f(x - wb / 2)} {f(y_b)} L {f(x + wb / 2)} {f(y_b)} L {f(x + wa / 2)} {f(y_a)} Z" fill="{CORAL}"/>'
        )
    lamp_h = h * 0.17
    return f"""
    <g>
      <circle cx="{f(x)}" cy="{f(top_y - lamp_h * 0.6)}" r="{f(w * 1.5)}" fill="{SUN}" opacity="0.55" filter="url(#blur18)"/>
      <path d="{body}" fill="#FFFDF8"/>
      <path d="M {f(x + w * 0.1)} {f(base_y)} L {f(x + top_w * 0.12)} {f(top_y)} L {f(x + top_w / 2)} {f(top_y)} L {f(x + w / 2)} {f(base_y)} Z" fill="#DCE7EA" opacity="0.7"/>
      {''.join(bands)}
      <rect x="{f(x - top_w * 0.72)}" y="{f(top_y - 3)}" width="{f(top_w * 1.44)}" height="{f(h * 0.04)}" rx="2" fill="#4E6B78"/>
      <rect x="{f(x - top_w * 0.36)}" y="{f(top_y - lamp_h)}" width="{f(top_w * 0.72)}" height="{f(lamp_h * 0.85)}" fill="#FFF1C9"/>
      <path d="M {f(x - top_w * 0.5)} {f(top_y - lamp_h)} Q {f(x)} {f(top_y - lamp_h * 1.9)} {f(x + top_w * 0.5)} {f(top_y - lamp_h)} Z" fill="{CORAL_DEEP}"/>
      <path d="{body}" fill="none" stroke="{INK}" stroke-width="1.6" opacity="0.5" filter="url(#ink)"/>
    </g>"""


def sailboat(x, y, s, sail="#FFFDF8", hull=CORAL_DEEP):
    return f"""
    <g>
      <path d="M {f(x - s)} {f(y)} L {f(x + s)} {f(y)} L {f(x + s * 0.7)} {f(y + s * 0.32)} L {f(x - s * 0.72)} {f(y + s * 0.32)} Z" fill="{hull}"/>
      <path d="M {f(x - s * 0.06)} {f(y - s * 1.7)} L {f(x - s * 0.06)} {f(y - s * 0.08)} L {f(x - s * 0.95)} {f(y - s * 0.08)} Z" fill="{sail}"/>
      <path d="M {f(x + s * 0.06)} {f(y - s * 1.35)} L {f(x + s * 0.06)} {f(y - s * 0.08)} L {f(x + s * 0.78)} {f(y - s * 0.08)} Z" fill="#F2F7F8"/>
      <line x1="{f(x)}" y1="{f(y - s * 1.8)}" x2="{f(x)}" y2="{f(y)}" stroke="{INK}" stroke-width="{f(max(1, s * 0.05))}" opacity="0.7"/>
    </g>"""


def svg_doc(w, h, defs, body):
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <defs>{defs}</defs>
  {body}
</svg>
"""


# ══ 1. HERO — seaside morning party seen through a soft watercolor arch ══════
def build_hero():
    W, H = 1280, 714
    rnd = random.Random(12)
    grad_defs, paper = paper_background(W, H)
    arch_x0, arch_x1, arch_top, arch_bot = 352, 928, 22, 700
    r = (arch_x1 - arch_x0) / 2
    arch = (
        f"M {arch_x0} {arch_bot} L {arch_x0} {arch_top + r} "
        f"A {r} {r} 0 0 1 {arch_x1} {arch_top + r} L {arch_x1} {arch_bot} Z"
    )
    horizon = 372
    defs = (
        defs_common(4)
        + grad_defs
        + f"""
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{SKY_TOP}"/><stop offset="0.62" stop-color="#E4EFEC"/><stop offset="1" stop-color="{SKY_LOW}"/>
    </linearGradient>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{SEA_DEEP}"/><stop offset="0.55" stop-color="{SEA}"/><stop offset="1" stop-color="{SEA_LIGHT}"/>
    </linearGradient>
    <linearGradient id="deck" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#E5C59C"/><stop offset="1" stop-color="{WOOD}"/>
    </linearGradient>
    <linearGradient id="lemonade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FBE7A1"/><stop offset="1" stop-color="{LEMON}"/>
    </linearGradient>
    <filter id="archFade" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="8" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="34" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feGaussianBlur in="d" stdDeviation="9"/>
    </filter>
    <mask id="archMask"><path d="{arch}" fill="#fff" filter="url(#archFade)"/></mask>
    """
    )

    # Distant headland with lighthouse (left), soft clouds, sun
    clouds = "".join(
        f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="#FFFFFF" opacity="0.8" filter="url(#blur6)"/>'
        for cx, cy, rx, ry in [(480, 168, 78, 20), (540, 156, 52, 18), (760, 120, 90, 22), (820, 132, 60, 16), (650, 222, 46, 12)]
    )
    headland = (
        f'<path d="M 330 {horizon + 4} L 330 {horizon - 52} Q 380 {horizon - 86} 452 {horizon - 74} '
        f'Q 520 {horizon - 62} 560 {horizon - 18} Q 580 {horizon - 4} 600 {horizon + 4} Z" fill="#9EBBA6"/>'
        f'<path d="M 330 {horizon + 4} L 330 {horizon - 30} Q 400 {horizon - 52} 470 {horizon - 34} Q 540 {horizon - 16} 600 {horizon + 4} Z" fill="#86A891" opacity="0.8"/>'
    )
    sea_lines = "".join(
        f'<path d="{wave_line(arch_x0 - 10, arch_x1 + 10, y, amp, wl, ph)}" fill="none" stroke="{FOAM}" stroke-width="{sw}" opacity="{op}" stroke-linecap="round"/>'
        for y, amp, wl, ph, sw, op in [
            (horizon + 22, 2, 46, 0.2, 2, 0.55),
            (horizon + 48, 3, 60, 1.4, 2.4, 0.55),
            (horizon + 80, 4, 74, 2.1, 2.6, 0.6),
            (horizon + 118, 5, 90, 0.6, 3, 0.65),
            (horizon + 160, 6, 110, 1.9, 3.4, 0.7),
        ]
    )
    sun_glints = "".join(
        f'<rect x="{x}" y="{y}" width="{w}" height="3" rx="1.5" fill="#FFF4D8" opacity="0.85"/>'
        for x, y, w in [(742, horizon + 12, 46), (752, horizon + 30, 30), (736, horizon + 52, 58), (758, horizon + 78, 26), (744, horizon + 104, 40)]
    )
    shoreline = (
        f'<path d="M {arch_x0 - 10} 556 Q 520 528 650 540 Q 800 552 {arch_x1 + 10} 530 L {arch_x1 + 10} 600 L {arch_x0 - 10} 600 Z" fill="{SAND}"/>'
        f'<path d="M {arch_x0 - 10} 552 Q 520 524 650 536 Q 800 548 {arch_x1 + 10} 526" fill="none" stroke="{FOAM}" stroke-width="7" stroke-linecap="round" opacity="0.95"/>'
    )

    # Foreground deck/table
    deck_top = 586
    planks = "".join(
        f'<line x1="{arch_x0 - 20}" y1="{y}" x2="{arch_x1 + 20}" y2="{y}" stroke="{WOOD_DARK}" stroke-width="2" opacity="0.45"/>'
        for y in (622, 662, 700)
    )
    deck = (
        f'<rect x="{arch_x0 - 20}" y="{deck_top}" width="{arch_x1 - arch_x0 + 40}" height="{H - deck_top + 10}" fill="url(#deck)"/>'
        f'<rect x="{arch_x0 - 20}" y="{deck_top}" width="{arch_x1 - arch_x0 + 40}" height="8" fill="#F0D9B8"/>'
        + planks
    )

    # Cake on a stand (center)
    cx = 640
    stand = (
        f'<ellipse cx="{cx}" cy="{deck_top + 54}" rx="70" ry="10" fill="#9C7752" opacity="0.28"/>'
        f'<path d="M {cx - 20} {deck_top + 52} L {cx - 10} {deck_top + 6} L {cx + 10} {deck_top + 6} L {cx + 20} {deck_top + 52} Z" fill="#FBFAF6"/>'
        f'<ellipse cx="{cx}" cy="{deck_top + 52}" rx="38" ry="7" fill="#F1EEE7"/>'
        f'<ellipse cx="{cx}" cy="{deck_top + 2}" rx="120" ry="15" fill="#FFFEFB"/>'
        f'<ellipse cx="{cx}" cy="{deck_top + 2}" rx="120" ry="15" fill="none" stroke="{INK}" stroke-width="1.6" opacity="0.45"/>'
    )
    b_top, b_bot, b_w = 488, deck_top - 2, 200
    t_top, t_w = 418, 140
    bottom_wave = wave_line(cx - b_w / 2, cx + b_w / 2, b_bot - 30, 6, 40, 0, 4)
    cake = f"""
      <rect x="{cx - b_w / 2}" y="{b_top}" width="{b_w}" height="{b_bot - b_top}" rx="10" fill="#FFFDF8"/>
      <path d="{bottom_wave} L {cx + b_w / 2} {b_bot - 6} Q {cx + b_w / 2} {b_bot} {cx + b_w / 2 - 8} {b_bot} L {cx - b_w / 2 + 8} {b_bot} Q {cx - b_w / 2} {b_bot} {cx - b_w / 2} {b_bot - 6} Z" fill="{SEA_LIGHT}"/>
      <path d="{bottom_wave}" fill="none" stroke="{SEA}" stroke-width="3" stroke-linecap="round"/>
      <rect x="{cx - t_w / 2}" y="{t_top}" width="{t_w}" height="{b_top - t_top + 4}" rx="9" fill="#CFE9EF"/>
      <path d="M {cx - t_w / 2} {t_top + 12} Q {cx - t_w / 2} {t_top} {cx - t_w / 2 + 10} {t_top} L {cx + t_w / 2 - 10} {t_top} Q {cx + t_w / 2} {t_top} {cx + t_w / 2} {t_top + 12}
        L {cx + t_w / 2} {t_top + 22} Q {cx + 56} {t_top + 36} {cx + 46} {t_top + 22} Q {cx + 36} {t_top + 40} {cx + 22} {t_top + 22}
        Q {cx + 8} {t_top + 34} {cx - 6} {t_top + 22} Q {cx - 22} {t_top + 42} {cx - 34} {t_top + 22} Q {cx - 48} {t_top + 34} {cx - 58} {t_top + 22}
        Q {cx - 66} {t_top + 30} {cx - t_w / 2} {t_top + 22} Z" fill="#FFFEFB"/>
      <path d="M {cx - b_w / 2} {b_top + 14} Q {cx - b_w / 2} {b_top} {cx - b_w / 2 + 12} {b_top} L {cx + b_w / 2 - 12} {b_top} Q {cx + b_w / 2} {b_top} {cx + b_w / 2} {b_top + 14}
        L {cx + b_w / 2} {b_top + 20} Q {cx + 86} {b_top + 38} {cx + 74} {b_top + 20} Q {cx + 60} {b_top + 34} {cx + 44} {b_top + 20} Q {cx + 28} {b_top + 40} {cx + 12} {b_top + 20}
        Q {cx - 4} {b_top + 32} {cx - 20} {b_top + 20} Q {cx - 36} {b_top + 42} {cx - 52} {b_top + 20} Q {cx - 68} {b_top + 34} {cx - 82} {b_top + 20}
        Q {cx - 92} {b_top + 30} {cx - b_w / 2} {b_top + 20} Z" fill="{CORAL}" opacity="0.92"/>
      {''.join(f'<circle cx="{cx - 80 + i * 32}" cy="{b_top + 50}" r="4.2" fill="{GOLD}" opacity="0.9"/>' for i in range(6))}
      {scallop_shell(cx - 62, b_bot - 62, 15, "#FDE6DA", "#E9B9A3", ribs=6)}
      {scallop_shell(cx + 62, b_bot - 62, 15, "#FDE6DA", "#E9B9A3", ribs=6)}
      <rect x="{cx - b_w / 2}" y="{b_top}" width="{b_w}" height="{b_bot - b_top}" rx="10" fill="none" stroke="{INK}" stroke-width="1.8" opacity="0.5" filter="url(#ink)"/>
      <rect x="{cx - t_w / 2}" y="{t_top}" width="{t_w}" height="{b_top - t_top + 4}" rx="9" fill="none" stroke="{INK}" stroke-width="1.8" opacity="0.5" filter="url(#ink)"/>
      {starfish(cx + 34, t_top - 4, 22, CORAL, rotate=12)}
      <rect x="{cx - 6}" y="{t_top - 70}" width="12" height="66" rx="4" fill="#FFFEFB"/>
      {''.join(f'<path d="M {cx - 6} {t_top - 62 + k * 16} L {cx + 6} {t_top - 70 + k * 16} L {cx + 6} {t_top - 64 + k * 16} L {cx - 6} {t_top - 56 + k * 16} Z" fill="{SEA}"/>' for k in range(4))}
      <rect x="{cx - 6}" y="{t_top - 70}" width="12" height="66" rx="4" fill="none" stroke="{INK}" stroke-width="1.3" opacity="0.5"/>
      <ellipse cx="{cx}" cy="{t_top - 92}" rx="26" ry="30" fill="{SUN}" opacity="0.7" filter="url(#blur6)"/>
      <path d="M {cx} {t_top - 112} Q {cx + 13} {t_top - 92} {cx + 7} {t_top - 80} Q {cx} {t_top - 72} {cx - 7} {t_top - 80} Q {cx - 13} {t_top - 92} {cx} {t_top - 112} Z" fill="#F7B96A"/>
      <path d="M {cx} {t_top - 100} Q {cx + 6} {t_top - 89} {cx + 3} {t_top - 82} Q {cx} {t_top - 78} {cx - 3} {t_top - 82} Q {cx - 6} {t_top - 89} {cx} {t_top - 100} Z" fill="#FFF4CF"/>
    """

    # Lemonade glass (left) and shells/starfish (right)
    gx, gy = 468, deck_top + 30
    lemonade = f"""
      <ellipse cx="{gx}" cy="{gy + 52}" rx="40" ry="7" fill="#9C7752" opacity="0.25"/>
      <path d="M {gx - 30} {gy - 70} L {gx + 30} {gy - 70} L {gx + 24} {gy + 48} Q {gx} {gy + 56} {gx - 24} {gy + 48} Z" fill="#F7FBFB" opacity="0.85"/>
      <path d="M {gx - 27} {gy - 44} L {gx + 27} {gy - 44} L {gx + 24} {gy + 46} Q {gx} {gy + 54} {gx - 24} {gy + 46} Z" fill="url(#lemonade)" opacity="0.9"/>
      <rect x="{gx - 12}" y="{gy - 20}" width="14" height="14" rx="3" fill="#FFFFFF" opacity="0.65" transform="rotate(14 {gx - 5} {gy - 13})"/>
      <rect x="{gx + 4}" y="{gy + 6}" width="13" height="13" rx="3" fill="#FFFFFF" opacity="0.6" transform="rotate(-10 {gx + 10} {gy + 12})"/>
      <path d="M {gx + 6} {gy - 66} L {gx + 30} {gy - 128}" stroke="{CORAL}" stroke-width="7" stroke-linecap="round"/>
      <path d="M {gx + 6} {gy - 66} L {gx + 30} {gy - 128}" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round" stroke-dasharray="8 9"/>
      <circle cx="{gx - 28}" cy="{gy - 70}" r="20" fill="{LEMON}"/>
      <circle cx="{gx - 28}" cy="{gy - 70}" r="15" fill="#FDF1BF"/>
      {''.join(f'<line x1="{gx - 28}" y1="{gy - 70}" x2="{gx - 28 + 14 * math.cos(math.radians(a))}" y2="{gy - 70 + 14 * math.sin(math.radians(a))}" stroke="{LEMON}" stroke-width="1.8"/>' for a in range(0, 360, 45))}
      <path d="M {gx - 30} {gy - 70} L {gx + 30} {gy - 70} L {gx + 24} {gy + 48} Q {gx} {gy + 56} {gx - 24} {gy + 48} Z" fill="none" stroke="{INK}" stroke-width="1.6" opacity="0.45" filter="url(#ink)"/>
    """
    table_bits = (
        scallop_shell(818, deck_top + 50, 30, "#FCE3D6", "#E6B29C", ribs=8, rotate=-12)
        + scallop_shell(872, deck_top + 74, 20, "#F7EFE2", "#D9C5A6", ribs=7, rotate=18)
        + starfish(770, deck_top + 86, 26, "#F2A06F", rotate=-8)
        + scallop_shell(400, deck_top + 92, 18, "#E6F2F4", "#AFCFD8", ribs=6, rotate=-20)
    )

    confetti = "".join(
        f'<circle cx="{f(rnd.uniform(arch_x0 + 10, arch_x1 - 10))}" cy="{f(rnd.uniform(deck_top + 10, H - 10))}" r="{f(rnd.uniform(2.2, 4.2))}" fill="{rnd.choice([CORAL, SEA, GOLD, LEMON])}" opacity="0.8"/>'
        for _ in range(26)
    )
    glints = "".join(
        sparkle(x, y, s) for x, y, s in [(560, 360, 9), (720, 330, 7), (600, 440, 6), (420, 300, 8), (880, 380, 7), (740, 470, 6)]
    )
    outside = "".join(
        sparkle(x, y, s, GOLD, 0.7) for x, y, s in [(300, 220, 10), (980, 180, 12), (1010, 470, 9), (268, 520, 8), (320, 640, 7)]
    ) + "".join(
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="{SEA_LIGHT}" opacity="0.55"/>'
        for x, y, r in [(286, 160, 5), (998, 300, 4), (1030, 600, 6), (250, 410, 4)]
    )

    body = f"""
  {paper}
  <g mask="url(#archMask)">
    <rect x="{arch_x0 - 40}" y="0" width="{arch_x1 - arch_x0 + 80}" height="{horizon + 2}" fill="url(#sky)"/>
    <circle cx="780" cy="{horizon - 70}" r="90" fill="{SUN}" opacity="0.55" filter="url(#blur18)"/>
    <circle cx="780" cy="{horizon - 70}" r="40" fill="#FFE9C2"/>
    {clouds}
    <g filter="url(#wc)">{headland}</g>
    {lighthouse(452, horizon - 62, 116, 30)}
    <rect x="{arch_x0 - 40}" y="{horizon}" width="{arch_x1 - arch_x0 + 80}" height="260" fill="url(#sea)" filter="url(#wc)"/>
    {sun_glints}
    {sea_lines}
    {sailboat(872, horizon + 40, 22)}
    {gull(560, 160, 14)}{gull(596, 182, 10)}{gull(860, 210, 12)}
    <g filter="url(#wc)">{shoreline}</g>
    <g filter="url(#wc)">{deck}</g>
    {bunting(arch_x0 - 10, 92, arch_x1 + 10, 74, 70, 11, [CORAL, SEA, "#FFFDF8", LEMON], 30, 40)}
    {stand}
    <g filter="url(#wc)">{cake}</g>
    <g filter="url(#wc)">{lemonade}</g>
    <g filter="url(#wc)">{table_bits}</g>
    {confetti}
    {glints}
  </g>
  {outside}
  {paper_grain_overlay(W, H)}
"""
    return svg_doc(W, H, defs, body)


# ══ 2. SEAL — sea-glass blue wax seal with an embossed scallop shell ═══════════
def build_seal():
    W = H = 1280
    cx, cy, R = 640, 640, 360
    rnd = random.Random(5)
    # Irregular poured-wax outline
    outline = []
    n = 14
    for i in range(n):
        a = 2 * math.pi * i / n
        rr = R * (1 + rnd.uniform(-0.06, 0.06))
        outline.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    d = [f"M {f((outline[0][0] + outline[1][0]) / 2)} {f((outline[0][1] + outline[1][1]) / 2)}"]
    for i in range(1, n + 1):
        p = outline[i % n]
        q = outline[(i + 1) % n]
        d.append(f"Q {f(p[0])} {f(p[1])} {f((p[0] + q[0]) / 2)} {f((p[1] + q[1]) / 2)}")
    blob = " ".join(d) + " Z"

    grad_defs, paper = paper_background(W, H)
    defs = (
        defs_common(9)
        + grad_defs
        + f"""
    <radialGradient id="wax" cx="42%" cy="38%" r="70%">
      <stop offset="0" stop-color="#6FB2C8"/><stop offset="0.55" stop-color="#3D84A0"/><stop offset="1" stop-color="#245F79"/>
    </radialGradient>
    <linearGradient id="rimLight" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#A6DBE8"/><stop offset="0.5" stop-color="#4C91AC"/><stop offset="1" stop-color="#1C4F67"/>
    </linearGradient>
    <linearGradient id="recess" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2A6782"/><stop offset="0.6" stop-color="#3C88A4"/><stop offset="1" stop-color="#6CB0C6"/>
    </linearGradient>
    <linearGradient id="emboss" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#E6F7FA"/><stop offset="0.4" stop-color="#8FCBDB"/><stop offset="1" stop-color="#357C98"/>
    </linearGradient>
    <linearGradient id="pearl" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="0.45" stop-color="#F6E7C8" stop-opacity="0.22"/>
      <stop offset="0.6" stop-color="#FFFFFF" stop-opacity="0.08"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <filter id="waxEdge" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="4" result="w"/>
      <feDisplacementMap in="SourceGraphic" in2="w" scale="40" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="sealShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="22"/>
    </filter>
    <filter id="embossShadow" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="8" dy="11" stdDeviation="6" flood-color="#0E3446" flood-opacity="0.7"/>
      <feDropShadow dx="-4" dy="-4" stdDeviation="3" flood-color="#E4F6FA" flood-opacity="0.45"/>
    </filter>
    <filter id="waxTexture" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.012 0.03" numOctaves="3" seed="12"/>
      <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.6 -0.22"/>
    </filter>
    <clipPath id="blobClip"><path d="{blob}" filter="url(#waxEdge)"/></clipPath>
    """
    )

    # Ring of tiny wave curls + dots between the rim and the shell
    ring = []
    for i in range(16):
        a = 2 * math.pi * i / 16 - math.pi / 2
        x, y = cx + 238 * math.cos(a), cy + 238 * math.sin(a)
        if i % 2 == 0:
            ring.append(
                f'<path d="M {f(x - 14)} {f(y + 4)} Q {f(x - 6)} {f(y - 12)} {f(x + 4)} {f(y - 2)} Q {f(x + 10)} {f(y + 6)} {f(x + 2)} {f(y + 6)}" '
                f'fill="none" stroke="url(#emboss)" stroke-width="7" stroke-linecap="round" transform="rotate({f(math.degrees(a) + 90)} {f(x)} {f(y)})"/>'
            )
        else:
            ring.append(f'<circle cx="{f(x)}" cy="{f(y)}" r="6" fill="url(#emboss)"/>')

    body = f"""
  {paper}
  <ellipse cx="{cx + 18}" cy="{cy + 34}" rx="{R + 6}" ry="{R - 4}" fill="#2B3E44" opacity="0.32" filter="url(#sealShadow)"/>
  <g clip-path="url(#blobClip)">
    <rect x="{cx - R - 60}" y="{cy - R - 60}" width="{2 * R + 120}" height="{2 * R + 120}" fill="url(#wax)"/>
    <rect x="{cx - R - 60}" y="{cy - R - 60}" width="{2 * R + 120}" height="{2 * R + 120}" filter="url(#waxTexture)" opacity="0.55"/>
    <circle cx="{cx}" cy="{cy}" r="{R - 46}" fill="none" stroke="url(#rimLight)" stroke-width="44"/>
    <circle cx="{cx}" cy="{cy}" r="{R - 70}" fill="url(#recess)"/>
    <circle cx="{cx}" cy="{cy}" r="{R - 70}" fill="none" stroke="#163F53" stroke-width="12" opacity="0.45" filter="url(#blur6)"/>
    <circle cx="{cx}" cy="{cy}" r="{R - 74}" fill="none" stroke="#A6DBE8" stroke-width="3" opacity="0.35"/>
    <g filter="url(#embossShadow)">
      {''.join(ring)}
      {scallop_shell(cx, cy - 40, 196, "url(#emboss)", "#3F86A1", ribs=11, line="#245F79", line_opacity=0.45)}
    </g>
    <rect x="{cx - R - 60}" y="{cy - R - 60}" width="{2 * R + 120}" height="{2 * R + 120}" fill="url(#pearl)"/>
    <ellipse cx="{cx - 170}" cy="{cy - 230}" rx="110" ry="40" fill="#FFFFFF" opacity="0.16" transform="rotate(-32 {cx - 150} {cy - 190})" filter="url(#blur18)"/>
  </g>
  {paper_grain_overlay(W, H, 0.25)}
"""
    return svg_doc(W, H, defs, body)


# ══ 3. GIFT — striped sea-and-sand gift box with a coral bow ═══════════════════
def build_gift():
    W = H = 1280
    grad_defs, paper = paper_background(W, H)
    defs = (
        defs_common(15)
        + grad_defs
        + f"""
    <linearGradient id="ribbon" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#F4A98F"/><stop offset="1" stop-color="{CORAL_DEEP}"/>
    </linearGradient>
    <linearGradient id="bowLoop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F7B59D"/><stop offset="1" stop-color="{CORAL_DEEP}"/>
    </linearGradient>
    """
    )
    # Face transforms: map local rectangles onto the box faces (front, right, top)
    front = "matrix(1 0.14 0 1 330 600)"     # local 430 x 400
    right = "matrix(1 -0.5 0 1 760 660)"     # local 200 x 400
    top = "matrix(1 0.14 1 -0.5 330 600)"    # local 430 x 200

    def stripes(w, h, step, color, offset=0):
        return "".join(
            f'<rect x="{x}" y="0" width="{step / 2}" height="{h}" fill="{color}"/>' for x in range(offset, w, step)
        )

    def face(transform, w, h, base, stripe_color, step, shade, ribbon_x=None, ribbon_w=40, outline=True):
        rib = ""
        if ribbon_x is not None:
            rib = (
                f'<rect x="{ribbon_x}" y="0" width="{ribbon_w}" height="{h}" fill="url(#ribbon)"/>'
                f'<rect x="{ribbon_x + 4}" y="0" width="3" height="{h}" fill="#FCE1D6" opacity="0.8"/>'
                f'<rect x="{ribbon_x + ribbon_w - 7}" y="0" width="3" height="{h}" fill="#FCE1D6" opacity="0.8"/>'
            )
        edge = f'<rect width="{w}" height="{h}" fill="none" stroke="{INK}" stroke-width="2" opacity="0.5" filter="url(#ink)"/>' if outline else ""
        return f"""
      <g transform="{transform}">
        <rect width="{w}" height="{h}" fill="{base}"/>
        {stripes(w, h, step, stripe_color)}
        {rib}
        <rect width="{w}" height="{h}" fill="#20485A" opacity="{shade}"/>
        {edge}
      </g>"""

    top_ribbons = f"""
      <g transform="{top}">
        <rect width="430" height="200" fill="#FFFDF8"/>
        {''.join(f'<rect x="0" y="{y}" width="430" height="10" fill="{SEA_LIGHT}"/>' for y in range(8, 200, 22))}
        <rect x="195" y="0" width="40" height="200" fill="url(#ribbon)"/>
        <rect x="0" y="82" width="430" height="36" fill="url(#ribbon)"/>
        <rect width="430" height="200" fill="#FFFFFF" opacity="0.12"/>
        <rect width="430" height="200" fill="none" stroke="{INK}" stroke-width="2" opacity="0.5" filter="url(#ink)"/>
      </g>"""
    # Bow sits at the top-face center: 330 + (430 + 200)/2 , 600 + (60 - 100)/2
    bx, by = 645, 572
    bow = f"""<g transform="translate({bx} {by}) scale(1.45) translate({-bx} {-by})">
      <path d="M {bx - 10} {by + 6} Q {bx - 60} {by + 70} {bx - 92} {by + 128} L {bx - 64} {by + 120} L {bx - 56} {by + 150} Q {bx - 28} {by + 82} {bx + 4} {by + 14} Z" fill="url(#ribbon)"/>
      <path d="M {bx + 10} {by + 6} Q {bx + 70} {by + 56} {bx + 112} {by + 104} L {bx + 84} {by + 106} L {bx + 86} {by + 136} Q {bx + 40} {by + 76} {bx - 4} {by + 14} Z" fill="url(#ribbon)"/>
      <path d="M {bx} {by} Q {bx - 70} {by - 104} {bx - 150} {by - 70} Q {bx - 178} {by - 30} {bx - 120} {by + 2} Q {bx - 64} {by + 22} {bx} {by + 4} Z" fill="url(#bowLoop)"/>
      <path d="M {bx} {by} Q {bx + 76} {by - 110} {bx + 152} {by - 64} Q {bx + 176} {by - 22} {bx + 118} {by + 6} Q {bx + 60} {by + 22} {bx} {by + 4} Z" fill="url(#bowLoop)"/>
      <path d="M {bx - 18} {by - 6} Q {bx - 80} {by - 70} {bx - 132} {by - 48}" fill="none" stroke="#FCE1D6" stroke-width="5" opacity="0.7" stroke-linecap="round"/>
      <path d="M {bx + 18} {by - 6} Q {bx + 84} {by - 72} {bx + 134} {by - 44}" fill="none" stroke="#FCE1D6" stroke-width="5" opacity="0.7" stroke-linecap="round"/>
      <ellipse cx="{bx}" cy="{by + 2}" rx="30" ry="24" fill="{CORAL_DEEP}"/>
      <ellipse cx="{bx - 6}" cy="{by - 4}" rx="12" ry="8" fill="#F7B59D" opacity="0.8"/>
      <g fill="none" stroke="{INK}" stroke-width="2" opacity="0.45" filter="url(#ink)">
        <path d="M {bx} {by} Q {bx - 70} {by - 104} {bx - 150} {by - 70} Q {bx - 178} {by - 30} {bx - 120} {by + 2} Q {bx - 64} {by + 22} {bx} {by + 4}"/>
        <path d="M {bx} {by} Q {bx + 76} {by - 110} {bx + 152} {by - 64} Q {bx + 176} {by - 22} {bx + 118} {by + 6} Q {bx + 60} {by + 22} {bx} {by + 4}"/>
        <ellipse cx="{bx}" cy="{by + 2}" rx="30" ry="24"/>
      </g>
    </g>"""
    tag = f"""
      <g transform="rotate(-8 880 820)">
        <path d="M 850 770 L 930 770 L 930 860 L 850 860 L 832 815 Z" fill="#FFFDF8"/>
        <path d="M 850 770 L 930 770 L 930 860 L 850 860 L 832 815 Z" fill="none" stroke="{INK}" stroke-width="2" opacity="0.5"/>
        <circle cx="852" cy="815" r="6" fill="none" stroke="{GOLD}" stroke-width="3"/>
        {starfish(890, 815, 26, CORAL, rotate=6)}
      </g>
      <path d="M 820 790 Q 800 760 790 740" fill="none" stroke="{GOLD}" stroke-width="3"/>
    """
    deco = (
        starfish(250, 1040, 58, "#F2A06F", rotate=-14)
        + scallop_shell(1040, 1010, 64, "#FCE3D6", "#E6B29C", ribs=9, rotate=14)
        + scallop_shell(1112, 1084, 34, "#E6F2F4", "#AFCFD8", ribs=7, rotate=-18)
        + scallop_shell(190, 930, 30, "#F7EFE2", "#D9C5A6", ribs=7, rotate=22)
    )
    sparkles = "".join(
        sparkle(x, y, s) for x, y, s in [(240, 420, 22), (1060, 430, 26), (300, 300, 12), (1000, 300, 14), (1130, 620, 16), (170, 650, 14), (640, 300, 12)]
    )
    bubbles = "".join(
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="none" stroke="{SEA}" stroke-width="3" opacity="0.55"/>'
        f'<circle cx="{x - r * 0.35}" cy="{y - r * 0.35}" r="{r * 0.2}" fill="#FFFFFF" opacity="0.8"/>'
        for x, y, r in [(200, 540, 18), (1100, 520, 14), (1150, 760, 22), (150, 780, 12), (960, 380, 10)]
    )
    body = f"""
  {paper}
  <ellipse cx="660" cy="1080" rx="380" ry="46" fill="#3E6E80" opacity="0.18" filter="url(#blur18)"/>
  <g filter="url(#wc)">
    {face(front, 430, 400, "#FFFDF8", SEA_LIGHT, 56, 0.0, ribbon_x=195)}
    {face(right, 200, 400, "#FFFDF8", SEA_LIGHT, 56, 0.12, ribbon_x=82, ribbon_w=36)}
    {top_ribbons}
    {bow}
  </g>
  <g filter="url(#wc)">{tag}</g>
  <g filter="url(#wc)">{deco}</g>
  {bubbles}
  {sparkles}
  {paper_grain_overlay(W, H, 0.28)}
"""
    return svg_doc(W, H, defs, body)


# ══ 4. VIGNETTE — little lighthouse cove, the clickable easter-egg picture ═══════
def build_vignette():
    W, H = 1280, 955
    grad_defs, paper = paper_background(W, H)
    horizon = 520
    defs = (
        defs_common(21)
        + grad_defs
        + f"""
    <linearGradient id="vsky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{SKY_TOP}"/><stop offset="1" stop-color="{SKY_LOW}"/>
    </linearGradient>
    <linearGradient id="vsea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{SEA_DEEP}"/><stop offset="1" stop-color="{SEA_LIGHT}"/>
    </linearGradient>
    <filter id="ovalFade" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.016" numOctaves="3" seed="2" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="46" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feGaussianBlur in="d" stdDeviation="16"/>
    </filter>
    <mask id="oval"><ellipse cx="640" cy="470" rx="480" ry="412" fill="#fff" filter="url(#ovalFade)"/></mask>
    """
    )
    rocks = (
        f'<path d="M 690 {horizon + 210} Q 700 {horizon - 10} 820 {horizon - 40} Q 930 {horizon - 60} 1000 {horizon + 10} Q 1070 {horizon + 70} 1100 {horizon + 210} Z" fill="#8C9C93"/>'
        f'<path d="M 700 {horizon + 120} Q 720 {horizon - 10} 820 {horizon - 40} Q 930 {horizon - 60} 1000 {horizon + 10} Q 1060 {horizon + 60} 1090 {horizon + 140} Z" fill="#8C9C93"/>'
        f'<path d="M 760 {horizon + 120} Q 800 {horizon + 20} 880 {horizon} Q 960 {horizon - 4} 1010 {horizon + 60} Q 1040 {horizon + 100} 1060 {horizon + 140} Z" fill="#76887F" opacity="0.85"/>'
        f'<path d="M 820 {horizon - 36} Q 900 {horizon - 64} 990 {horizon - 4}" fill="none" stroke="#A9BBAE" stroke-width="10" stroke-linecap="round" opacity="0.8"/>'
        f'<path d="M 660 {horizon + 196} Q 720 {horizon + 176} 780 {horizon + 194} Q 860 {horizon + 172} 940 {horizon + 192} Q 1020 {horizon + 170} 1120 {horizon + 190}" fill="none" stroke="{FOAM}" stroke-width="9" stroke-linecap="round"/>'
    )
    foam = "".join(
        f'<path d="{wave_line(x0, x1, y, amp, wl, ph)}" fill="none" stroke="{FOAM}" stroke-width="{sw}" opacity="0.85" stroke-linecap="round"/>'
        for x0, x1, y, amp, wl, ph, sw in [
            (150, 1130, horizon + 40, 3, 60, 0.3, 3),
            (150, 1130, horizon + 90, 5, 80, 1.1, 3.4),
            (150, 1130, horizon + 150, 7, 100, 2.0, 4),
            (150, 1130, horizon + 220, 9, 120, 0.8, 4.5),
        ]
    )
    beach = (
        f'<path d="M 140 {horizon + 260} Q 360 {horizon + 200} 620 {horizon + 236} Q 860 {horizon + 268} 1140 {horizon + 230} L 1140 960 L 140 960 Z" fill="{SAND}"/>'
        f'<path d="M 140 {horizon + 256} Q 360 {horizon + 196} 620 {horizon + 232} Q 860 {horizon + 264} 1140 {horizon + 226}" fill="none" stroke="{FOAM}" stroke-width="10" stroke-linecap="round"/>'
    )
    sandcastle = f"""
      <g transform="translate(40 -34)">
        <rect x="390" y="{horizon + 270}" width="150" height="70" fill="#E2C28F"/>
        <rect x="370" y="{horizon + 236}" width="46" height="104" fill="#E9CB98"/>
        <rect x="514" y="{horizon + 236}" width="46" height="104" fill="#E9CB98"/>
        <rect x="438" y="{horizon + 214}" width="54" height="70" fill="#EED3A4"/>
        {''.join(f'<rect x="{x}" y="{y}" width="11" height="12" fill="#E9CB98"/>' for x, y in [(370, horizon + 226), (387, horizon + 226), (405, horizon + 226), (514, horizon + 226), (531, horizon + 226), (549, horizon + 226), (438, horizon + 204), (459, horizon + 204), (481, horizon + 204)])}
        <path d="M 452 {horizon + 340} L 452 {horizon + 306} Q 465 {horizon + 290} 478 {horizon + 306} L 478 {horizon + 340} Z" fill="#B99567"/>
        <line x1="465" y1="{horizon + 214}" x2="465" y2="{horizon + 160}" stroke="{INK}" stroke-width="3"/>
        <path d="M 467 {horizon + 162} L 506 {horizon + 172} L 467 {horizon + 184} Z" fill="{CORAL}"/>
        <path d="M 370 {horizon + 340} L 370 {horizon + 236} L 416 {horizon + 236} L 416 {horizon + 270} L 438 {horizon + 270} L 438 {horizon + 214} L 492 {horizon + 214} L 492 {horizon + 270} L 514 {horizon + 270} L 514 {horizon + 236} L 560 {horizon + 236} L 560 {horizon + 340}" fill="none" stroke="{INK}" stroke-width="2" opacity="0.45" filter="url(#ink)"/>
      </g>"""
    body = f"""
  {paper}
  <g mask="url(#oval)">
    <rect x="100" y="40" width="1080" height="{horizon - 38}" fill="url(#vsky)"/>
    <circle cx="420" cy="{horizon - 150}" r="120" fill="{SUN}" opacity="0.6" filter="url(#blur18)"/>
    <circle cx="420" cy="{horizon - 150}" r="58" fill="#FFE9C2"/>
    {''.join(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="#FFFFFF" opacity="0.8" filter="url(#blur6)"/>' for cx, cy, rx, ry in [(300, 230, 110, 26), (380, 214, 70, 22), (760, 180, 120, 28), (850, 200, 80, 20)])}
    <rect x="100" y="{horizon}" width="1080" height="440" fill="url(#vsea)" filter="url(#wc)"/>
    {foam}
    <path d="M 700 {horizon + 200} Q 708 {horizon - 6} 820 {horizon - 34} Q 930 {horizon - 54} 996 {horizon + 12} Q 1062 {horizon + 72} 1090 {horizon + 200} Z" fill="#8C9C93"/>
    <g filter="url(#wc)">{rocks}</g>
    {lighthouse(900, horizon - 40, 260, 66)}
    {sailboat(360, horizon + 60, 46)}
    {gull(580, 250, 22)}{gull(640, 290, 15)}{gull(1000, 230, 18)}
    <g filter="url(#wc)">{beach}</g>
    <g filter="url(#wc)">{sandcastle}</g>
    <g filter="url(#wc)">
      {starfish(700, horizon + 330, 40, "#F2A06F", rotate=10)}
      {scallop_shell(800, horizon + 316, 34, "#FCE3D6", "#E6B29C", ribs=8, rotate=-10)}
      {scallop_shell(270, horizon + 324, 26, "#E6F2F4", "#AFCFD8", ribs=7, rotate=16)}
    </g>
    {''.join(sparkle(x, y, s) for x, y, s in [(560, 420, 10), (1040, 400, 12), (300, 470, 8), (760, 470, 9)])}
  </g>
  {paper_grain_overlay(W, H, 0.28)}
"""
    return svg_doc(W, H, defs, body)


if __name__ == "__main__":
    for name, builder in (("hero", build_hero), ("seal", build_seal), ("gift", build_gift), ("vignette", build_vignette)):
        path = os.path.join(OUT_DIR, f"{name}.svg")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(builder())
        print("wrote", path)
