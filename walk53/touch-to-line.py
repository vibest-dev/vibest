#!/usr/bin/env python3
"""Time from the finger on the row to the last line, from one film. Prints one line:
touch <s> line <s> delta_ms <n>
"""
import subprocess
import sys
import tempfile
from pathlib import Path

video = sys.argv[1]
marker = sys.argv[2] if len(sys.argv) > 2 else "Batch 530 packed"
fps = 20

def run(args, **kw):
    return subprocess.run(args, check=True, **kw)

with tempfile.TemporaryDirectory() as tmp:
    raw = run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-i", video, "-vf", f"fps={fps},scale=270:-1,format=gray", "-f", "rawvideo", "-"],
        capture_output=True,
    ).stdout
    width = 270
    # height from the first decoded size: probe
    probe = run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", video],
        capture_output=True,
        text=True,
    ).stdout.strip()
    src_w, src_h = (int(x) for x in probe.split(","))
    height = round(src_h * width / src_w)
    # even height from the scale filter
    frame_bytes = width * height
    if len(raw) % frame_bytes != 0:
        height -= 1
        frame_bytes = width * height
    count = len(raw) // frame_bytes
    touch_i = None
    for i in range(1, count):
        prev = raw[(i - 1) * frame_bytes : i * frame_bytes]
        cur = raw[i * frame_bytes : (i + 1) * frame_bytes]
        total = 0
        row = [0] * height
        for p in range(frame_bytes):
            d = abs(prev[p] - cur[p])
            total += d
            row[p // width] += d
        mean = total / frame_bytes
        best = max(row) / width
        if 12 <= best <= 80 and mean < 5:
            touch_i = i
            break
    if touch_i is None:
        print("touch missing")
        sys.exit(2)
    touch = touch_i / fps
    line = None
    # One frame every tenth of a second, large enough to read.
    t = touch
    while t < count / fps:
        png = Path(tmp) / "o.png"
        gray = Path(tmp) / "g.png"
        run(["ffmpeg", "-y", "-nostdin", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", video, "-frames:v", "1", "-vf", "scale=540:-1", str(png)])
        run(["magick", str(png), "-colorspace", "Gray", str(gray)])
        text = subprocess.run(["tesseract", str(gray), "stdout", "--psm", "6"], capture_output=True, text=True).stdout
        if marker in text:
            line = t
            break
        t += 0.1
    if line is None:
        print(f"touch {touch:.3f} marker missing")
        sys.exit(3)
    print(f"touch {touch:.3f} line {line:.3f} delta_ms {round((line - touch) * 1000)}")
