#!/usr/bin/env python3
"""Real-GPU pixel verification: ON vs OFF silhouette retention, whiteout,
palette-bleed check, and side-by-side reference vs GPU comparison sheets.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import numpy as np
from PIL import Image, ImageDraw


def load_rgb(path: str, size=None) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if size and im.size != size:
        im = im.resize(size, Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32)


def measure_real_gpu_frame(fx_on: np.ndarray, fx_off: np.ndarray, bg_only: np.ndarray | None = None):
    # Whiteout fraction: pixels with sRGB luma >= 250
    luma_on = 0.2126 * fx_on[:, :, 0] + 0.7152 * fx_on[:, :, 1] + 0.0722 * fx_on[:, :, 2]
    whiteout_frac = float((luma_on >= 250.0).mean())

    # FX-added RGB delta
    fx_diff = np.abs(fx_on - fx_off)
    fx_energy = float(fx_diff.mean() / 255.0)

    # Palette bleed diagnostics on strongly lit FX pixels (diff > 32)
    fx_mask = fx_diff.max(axis=2) > 32.0
    n_fx = int(fx_mask.sum())
    purple_bleed_frac = 0.0
    orange_bleed_frac = 0.0
    if n_fx > 20:
        r, g, b = fx_on[:, :, 0][fx_mask], fx_on[:, :, 1][fx_mask], fx_on[:, :, 2][fx_mask]
        purple = (b > 110) & (r > 90) & ((b - g) > 35) & ((r - g) > 15)
        orange = (r > 160) & ((r - b) > 70) & (g > 50) & (g < r * 0.82)
        purple_bleed_frac = float(purple.mean())
        orange_bleed_frac = float(orange.mean())

    # Silhouette retention if bg_only (actors hidden) is supplied
    retention = None
    if bg_only is not None:
        actor_mask = np.abs(fx_off - bg_only).max(axis=2) > 16.0
        n_act = int(actor_mask.sum())
        if n_act > 0:
            # Actor pixel remains readable if not clipped white and preserves local contrast
            readable = actor_mask & (luma_on < 245.0) & (np.abs(fx_on - fx_off).mean(axis=2) < 120.0)
            retention = float(readable.sum() / n_act)

    return {
        "fxEnergy": round(fx_energy, 5),
        "fxPixels": n_fx,
        "whiteoutFrac": round(whiteout_frac, 5),
        "purpleBleedFrac": round(purple_bleed_frac, 4),
        "orangeBleedFrac": round(orange_bleed_frac, 4),
        "silhouetteRetention": round(retention, 4) if retention is not None else None,
    }


def build_contact_sheet(image_paths: list[str], labels: list[str], out_path: str, cols: int = 4, cell_w: int = 480, cell_h: int = 270, title: str = ""):
    rows = max(1, math.ceil(len(image_paths) / cols))
    hdr = 34 if title else 0
    canvas = Image.new("RGB", (cols * cell_w, rows * cell_h + hdr), (12, 13, 20))
    draw = ImageDraw.Draw(canvas)
    if title:
        draw.rectangle([0, 0, cols * cell_w, hdr], fill=(16, 18, 28))
        draw.text((12, 10), title, fill=(230, 232, 248))
    for i, p in enumerate(image_paths):
        im = Image.open(p).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        r, c = divmod(i, cols)
        x0, y0 = c * cell_w, hdr + r * cell_h
        canvas.paste(im, (x0, y0))
        lbl = labels[i] if i < len(labels) else os.path.basename(p)
        draw.rectangle([x0 + 6, y0 + 6, x0 + 10 + 7 * len(lbl), y0 + 24], fill=(0, 0, 0))
        draw.text((x0 + 10, y0 + 9), lbl, fill=(255, 232, 160))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    canvas.save(out_path)
    return out_path


def main():
    ap = argparse.ArgumentParser(description="Real-GPU comparison & metrics helper")
    sub = ap.add_subparsers(dest="cmd", required=True)

    m = sub.add_parser("measure")
    m.add_argument("--on", required=True)
    m.add_argument("--off", required=True)
    m.add_argument("--bg")

    s = sub.add_parser("sheet")
    s.add_argument("--out", required=True)
    s.add_argument("--cols", type=int, default=4)
    s.add_argument("--width", type=int, default=480)
    s.add_argument("--height", type=int, default=270)
    s.add_argument("--title", default="")
    s.add_argument("--labels", default="")
    s.add_argument("images", nargs="+")

    args = ap.parse_args()
    if args.cmd == "measure":
        on = load_rgb(args.on)
        off = load_rgb(args.off, (on.shape[1], on.shape[0]))
        bg = load_rgb(args.bg, (on.shape[1], on.shape[0])) if args.bg else None
        print(json.dumps(measure_real_gpu_frame(on, off, bg), indent=2))
    else:
        labels = [x.strip() for x in args.labels.split(",")] if args.labels else []
        build_contact_sheet(args.images, labels, args.out, args.cols, args.width, args.height, args.title)
        print(json.dumps({"ok": True, "out": args.out, "count": len(args.images)}))


if __name__ == "__main__":
    main()
