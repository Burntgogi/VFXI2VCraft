#!/usr/bin/env python3
"""Stage 1-2 Multimodal Reference QA (geometry check, multi-take motion QA, beat extraction)."""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import sys
import numpy as np
from PIL import Image, ImageDraw
import cv2


def check_geometry(start_pt, mid_pt, target_pt, width=1280, height=720, max_err_deg=15.0, max_perp_pct=4.0):
    P = np.array(start_pt, dtype=np.float64)
    M = np.array(mid_pt, dtype=np.float64)
    T = np.array(target_pt, dtype=np.float64)
    V = T - P
    v_len = float(np.linalg.norm(V))
    if v_len < 1e-6:
        return {"pass": False, "error": "degenerate_path"}
    diag = math.hypot(width, height)
    u = float(np.dot(M - P, V) / (v_len * v_len))
    perp_px = float(np.linalg.norm(M - (P + u * V)))
    perp_pct = 100.0 * perp_px / diag
    rem = T - M
    rem_len = float(np.linalg.norm(rem))
    ang = 180.0 if rem_len < 1e-6 else math.degrees(math.acos(max(-1.0, min(1.0, float(np.dot(rem, V) / (rem_len * v_len))))))
    passed = (0.05 <= u <= 0.90) and (perp_pct <= max_perp_pct) and (ang <= max_err_deg)
    return {
        "pass": passed,
        "pathProgress": round(u, 3),
        "perpPx": round(perp_px, 2),
        "perpDiagPct": round(perp_pct, 2),
        "headingErrDeg": round(ang, 2),
    }


def score_video_take(video_path: str, base_rgb: np.ndarray, proj: dict | None, mode: str = "general"):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"file": os.path.basename(video_path), "pass": False, "error": "cannot_open"}
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    frames = []
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        frames.append(fr)
    cap.release()
    if len(frames) < 4:
        return {"file": os.path.basename(video_path), "pass": False, "error": "too_few_frames"}

    h, w = frames[0].shape[:2]
    base_res = cv2.resize(base_rgb, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)

    # Camera lock via left-pillar template match against frame 0
    px0, px1 = int(w * 0.015), int(w * 0.115)
    py0, py1 = int(h * 0.30), int(h * 0.67)
    f0_gray = cv2.cvtColor(frames[0], cv2.COLOR_BGR2GRAY).astype(np.float32)
    tpl = f0_gray[py0 + 6 : py1 - 6, px0 + 6 : px1 - 6]

    corrs, deltas = [], []
    whiteouts = 0
    prev_l = None
    for bgr in frames:
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
        luma = (0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]) / 255.0
        deltas.append(float(np.abs(luma - prev_l).mean()) if prev_l is not None else 0.0)
        prev_l = luma
        if float((rgb.min(axis=2) >= 245).mean()) > 0.35:
            whiteouts += 1
        g = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        res = cv2.matchTemplate(g[py0:py1, px0:px1], tpl, cv2.TM_CCOEFF_NORMED)
        _, mv, _, ml = cv2.minMaxLoc(res)
        corrs.append(max(0.0, float(mv) - 0.04 * math.hypot(ml[0] - 6, ml[1] - 6)))

    min_corr = float(min(corrs))
    dead_pauses = sum(1 for i, d in enumerate(deltas) if i > 0 and d < 0.003)
    out = {
        "file": os.path.basename(video_path),
        "mode": mode,
        "frames": len(frames),
        "fps": round(fps, 2),
        "cameraLockMinCorr": round(min_corr, 4),
        "whiteoutFrames": whiteouts,
        "deadPauseFrames": dead_pauses,
        "pass": min_corr >= 0.80 and whiteouts <= 3,
    }

    if mode == "projectile" and proj:
        sx, sy = w / float(proj["width"]), h / float(proj["height"])
        P = np.array([proj["portal"]["x"] * sx, proj["portal"]["y"] * sy])
        T = np.array([proj["targetHit"]["x"] * sx, proj["targetHit"]["y"] * sy])
        V = T - P
        v_len = float(np.linalg.norm(V))
        u_vec = V / max(v_len, 1e-6)
        diag = math.hypot(w, h)
        y_min, y_max = int(h * 0.06), int(T[1] * 0.88)
        x_min, x_max = int(w * 0.34), int(w * 0.85)
        raw = []
        for idx, bgr in enumerate(frames):
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
            sub = rgb[y_min:y_max, x_min:x_max]
            diff = np.linalg.norm(sub - base_res[y_min:y_max, x_min:x_max], axis=2)
            r, g, b = sub[:, :, 0], sub[:, :, 1], sub[:, :, 2]
            mask = ((diff > 45.0) & (r > 165.0) & ((r - b) > 75.0) & (g > 60.0)).astype(np.uint8)
            cnt = int(mask.sum())
            if 120 <= cnt < 0.08 * mask.size:
                nl, _, st, ct = cv2.connectedComponentsWithStats(mask, connectivity=8)
                best = max(range(1, nl), key=lambda k: st[k, cv2.CC_STAT_AREA])
                if st[best, cv2.CC_STAT_AREA] >= 120:
                    raw.append((idx, float(ct[best][0]) + x_min, float(ct[best][1]) + y_min))
        if raw:
            peak_y = max(p[2] for p in raw)
            end_i = next((i for i, p in enumerate(raw) if p[2] >= peak_y - 4.0), len(raw) - 1)
            raw = raw[: end_i + 1]
        steps, anchor = [], raw[0] if raw else None
        max_perp = 0.0
        for _, x, y in raw:
            u = float(np.dot(np.array([x, y]) - P, V) / max(v_len * v_len, 1e-6))
            max_perp = max(max_perp, 100.0 * float(np.linalg.norm(np.array([x, y]) - (P + u * V))) / diag)
        for pt in raw[1:]:
            dx, dy = pt[1] - anchor[1], pt[2] - anchor[2]
            sl = math.hypot(dx, dy)
            if sl < 0.015 * diag:
                continue
            steps.append((math.atan2(dy, dx), (dx * u_vec[0] + dy * u_vec[1]) / sl))
            anchor = pt
        cum_turn = 0.0
        for i in range(1, len(steps)):
            d = (steps[i][0] - steps[i - 1][0] + math.pi) % (2 * math.pi) - math.pi
            cum_turn += abs(math.degrees(d))
        fwd = sum(1 for s in steps if s[1] > 0.25) / len(steps) if steps else 0.0
        out.update({
            "motionSteps": len(steps),
            "cumulativeTurnDeg": round(cum_turn, 2),
            "forwardAlignment": round(fwd, 4),
            "maxPerpDiagPct": round(max_perp, 2),
            "pass": out["pass"] and len(steps) >= 3 and cum_turn <= 45.0 and fwd >= 0.90 and max_perp <= 6.5,
        })
    return out


def main():
    ap = argparse.ArgumentParser(description="Stage 1-2 reference QA helper")
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("geometry")
    g.add_argument("--start", nargs=2, type=float, required=True)
    g.add_argument("--mid", nargs=2, type=float, required=True)
    g.add_argument("--target", nargs=2, type=float, required=True)
    g.add_argument("--width", type=int, default=1280)
    g.add_argument("--height", type=int, default=720)

    t = sub.add_parser("trajectory")
    t.add_argument("--base", required=True)
    t.add_argument("--proj")
    t.add_argument("--mode", choices=["general", "projectile"], default="general")
    t.add_argument("videos", nargs="+")

    args = ap.parse_args()
    if args.cmd == "geometry":
        print(json.dumps(check_geometry(args.start, args.mid, args.target, args.width, args.height), indent=2))
    else:
        base = np.asarray(Image.open(args.base).convert("RGB"), dtype=np.float32)
        proj = json.load(open(args.proj, encoding="utf-8")) if args.proj else None
        files = []
        for pat in args.videos:
            files.extend(sorted(glob.glob(pat)) if any(c in pat for c in "*?[") else [pat])
        res = [score_video_take(f, base, proj, args.mode) for f in files]
        print(json.dumps({"results": res}, indent=2))


if __name__ == "__main__":
    main()
