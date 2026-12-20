"""Generate StarScreen app icon (PNG + multi-size ICO) without external assets."""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD_DIR = os.path.join(ROOT, "build")
os.makedirs(BUILD_DIR, exist_ok=True)

SCALE = 4
SIZE = 512
W = SIZE * SCALE

STOPS = [
    (0.0, (255, 150, 86)),
    (0.45, (255, 106, 61)),
    (1.0, (255, 180, 74)),
]


def lerp_color(t: float) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    for i in range(len(STOPS) - 1):
        t0, c0 = STOPS[i]
        t1, c1 = STOPS[i + 1]
        if t0 <= t <= t1:
            k = (t - t0) / (t1 - t0) if t1 > t0 else 0
            return tuple(round(c0[j] + (c1[j] - c0[j]) * k) for j in range(3))
    return STOPS[-1][1]


def build_gradient() -> Image.Image:
    img = Image.new("RGB", (W, W))
    px = img.load()
    denom = float(W * 2 - 2)
    for y in range(W):
        for x in range(W):
            px[x, y] = lerp_color((x + y * 0.85) / denom)
    return img


def build_mask() -> Image.Image:
    mask = Image.new("L", (W, W), 0)
    d = ImageDraw.Draw(mask)
    margin = 22 * SCALE
    radius = 140 * SCALE
    d.rounded_rectangle((margin, margin, W - margin, W - margin), radius=radius, fill=255)
    return mask


def main() -> None:
    base = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    gradient = build_gradient().convert("RGBA")
    mask = build_mask()
    base.paste(gradient, (0, 0), mask)

    # Soft top-left glass highlight
    highlight = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    hd = ImageDraw.Draw(highlight)
    hd.ellipse((-W * 0.35, -W * 0.75, W * 0.95, W * 0.42), fill=(255, 255, 255, 46))
    highlight = highlight.filter(ImageFilter.GaussianBlur(60 * SCALE))
    base = Image.alpha_composite(base, Image.composite(highlight, Image.new("RGBA", (W, W), (0, 0, 0, 0)), mask))

    draw = ImageDraw.Draw(base)
    # Inner border
    draw.rounded_rectangle(
        (22 * SCALE, 22 * SCALE, W - 22 * SCALE, W - 22 * SCALE),
        radius=140 * SCALE,
        outline=(255, 255, 255, 60),
        width=3 * SCALE,
    )

    # Play triangle with rounded joins
    dark = (20, 11, 7, 255)
    pts = [(196 * SCALE, 142 * SCALE), (374 * SCALE, 256 * SCALE), (196 * SCALE, 370 * SCALE)]
    draw.polygon(pts, fill=dark)
    stroke_w = 30 * SCALE
    draw.line(pts + [pts[0]], fill=dark, width=stroke_w, joint="curve")
    r = stroke_w // 2
    for x, y in pts:
        draw.ellipse((x - r, y - r, x + r, y + r), fill=dark)

    # Sparkle accent
    cream = (255, 247, 232, 238)
    cx, cy, s, k = 142 * SCALE, 156 * SCALE, 34 * SCALE, 10 * SCALE
    star = [
        (cx, cy - s),
        (cx + k, cy - k),
        (cx + s, cy),
        (cx + k, cy + k),
        (cx, cy + s),
        (cx - k, cy + k),
        (cx - s, cy),
        (cx - k, cy - k),
    ]
    draw.polygon(star, fill=cream)

    icon = base.resize((SIZE, SIZE), Image.LANCZOS)
    png_path = os.path.join(BUILD_DIR, "icon.png")
    icon.save(png_path)

    ico_path = os.path.join(BUILD_DIR, "icon.ico")
    icon.save(ico_path, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
    print("icon written:", png_path, ico_path)


if __name__ == "__main__":
    main()
