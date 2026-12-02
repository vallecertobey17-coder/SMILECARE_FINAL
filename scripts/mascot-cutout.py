"""Cut the SMILE mascot sheet (transparent background) into separate poses and drop off-brand effects.

Usage: python3 -I cutout.py <sheet image> <output dir>
- yellow burst lines / sparkles (and their outline remnants) are removed
- a detached bubble that is mostly pink (the heart) is removed; the navy '?' thought bubble is kept
"""
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image

NAMES = ['wave', 'hello', 'think', 'love', 'explain']  # sheet order: top row L->R, bottom row L->R

src, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
out_dir.mkdir(parents=True, exist_ok=True)
rgba = np.asarray(Image.open(src).convert('RGBA')).copy()
R, G, B, A = (rgba[..., i].astype(np.int16) for i in range(4))
ink = A > 40
yellow = ink & (R > 170) & (G > 130) & (B < 130) & (R - B > 80)
pink = ink & (R > 190) & (G < 160) & (R - G > 60) & (B > 90)


def label(mask):
    lab = np.zeros(mask.shape, np.int32)
    n, (h, w) = 0, mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if lab[y0, x0]:
            continue
        n += 1
        lab[y0, x0] = n
        q = deque([(y0, x0)])
        while q:
            y, x = q.popleft()
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = n
                    q.append((yy, xx))
    return lab, n


def dilate(mask, r):
    out = mask.copy()
    p = np.pad(mask, r)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out |= p[r + dy : r + dy + mask.shape[0], r + dx : r + dx + mask.shape[1]]
    return out


# 1) locate figures on a 1/4-scale map (ink without yellow), gaps closed so a pose is one blob
s = 4
small = dilate((ink & ~yellow)[::s, ::s], 3)
lab, n = label(small)
boxes = []
for i in range(1, n + 1):
    ys, xs = np.nonzero(lab == i)
    if len(ys) > 2500:
        boxes.append([xs.min() * s, ys.min() * s, (xs.max() + 1) * s, (ys.max() + 1) * s])
boxes.sort(key=lambda b: (b[1] > rgba.shape[0] * 0.4, b[0]))
print(f'{len(boxes)} figures found')

yellow_zone = dilate(yellow, 4)
for name, (x0, y0, x1, y1) in zip(NAMES, boxes):
    m = 8
    x0, y0 = max(0, x0 - m), max(0, y0 - m)
    x1, y1 = min(rgba.shape[1], x1 + m), min(rgba.shape[0], y1 + m)
    crop = rgba[y0:y1, x0:x1].copy()
    c_ink = ink[y0:y1, x0:x1] & ~yellow[y0:y1, x0:x1]
    clab, cn = label(c_ink)
    sizes = np.bincount(clab.ravel())
    sizes[0] = 0
    main = int(sizes.argmax())
    keep = np.zeros_like(c_ink)
    report = []
    for i in range(1, cn + 1):
        comp = clab == i
        area = int(sizes[i])
        if i == main:
            keep |= comp
            continue
        near_yellow = (comp & yellow_zone[y0:y1, x0:x1]).sum() / area
        pinkish = (comp & pink[y0:y1, x0:x1]).sum() / area
        if area < 40 or near_yellow > 0.25 or pinkish > 0.04:
            report.append(f'drop {area}px (yellow-adjacent {near_yellow:.0%}, pink {pinkish:.0%})' if area >= 40 else '')
            continue
        keep |= comp
        report.append(f'keep {area}px')
    # soft edge: keep the original alpha on kept pixels, clear everything else
    alpha = np.where(dilate(keep, 1), crop[..., 3], 0).astype(np.uint8)
    # yellow that belongs to the figure itself (e.g. the pointer stick) is recoloured to brand light blue,
    # loose yellow effects are dropped
    cy = yellow[y0:y1, x0:x1]
    attached = cy & dilate(keep, 2)
    grown = attached.copy()
    for _ in range(40):  # spread through the connected yellow fill
        grown = dilate(grown, 1) & cy
    crop[grown, 0], crop[grown, 1], crop[grown, 2] = 0x8A, 0xD0, 0xF2   # --blue-300
    alpha[grown] = crop[..., 3][grown]
    alpha[cy & ~grown] = 0
    crop[..., 3] = alpha
    ys, xs = np.nonzero(alpha > 20)
    crop = crop[max(0, ys.min() - 4) : ys.max() + 5, max(0, xs.min() - 4) : xs.max() + 5]
    im = Image.fromarray(crop, 'RGBA')
    im.save(out_dir / f'smile-{name}.png', optimize=True)
    print(f'{name:8s} {im.size}  ' + '; '.join(r for r in report if r))
