#!/usr/bin/env python3
"""
Bake ultra-compact 160x160 wall-cling (peeking) sprite strips for Sena Mobile IME.

Reads v2.2.0 desktop WebP sprite strips (360x440 per frame) across all 5 skins:
  - classic (root sprites/)
  - qingci, jinli, shanhai, patissier (sprites/skins/<id>/)

Extracts ONLY the 5 wall-cling clips:
  - peeking_start.webp        (all 8 frames)
  - peeking_loop.webp         (stride 2 -> 16 frames)
  - peeking_listen_loop.webp  (stride 2 -> 16 frames)
  - peeking_rest_loop.webp    (stride 2 -> 16 frames)
  - peeking_magic_loop.webp   (stride 2 -> 16 frames)

Crops each 360x440 cell at (x=48, y=76, w=264, h=264) so Sena's fox ears, upper body,
and ledge-gripping paws sit flush against the bottom rim of the 48dp IME bar, then
area-downsamples to 160x160 per cell and encodes with cwebp.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SRC_FRAME_W = 360
SRC_FRAME_H = 440
CROP_X = 48
CROP_Y = 76
CROP_W = 264
CROP_H = 264
DST_CELL = 160

SKINS = ["classic", "qingci", "jinli", "shanhai", "patissier"]

CLIPS = [
    ("peeking_start.webp", 1),
    ("peeking_loop.webp", 2),
    ("peeking_listen_loop.webp", 2),
    ("peeking_rest_loop.webp", 2),
    ("peeking_magic_loop.webp", 2),
]


def parse_pam(pam_bytes: bytes) -> tuple[int, int, int, bytes]:
    end_marker = b"ENDHDR\n"
    idx = pam_bytes.find(end_marker)
    if idx < 0:
        raise ValueError("Invalid PAM header: missing ENDHDR")
    header_text = pam_bytes[:idx].decode("ascii")
    pixel_data = pam_bytes[idx + len(end_marker) :]
    width = height = depth = 0
    for line in header_text.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            if parts[0] == "WIDTH":
                width = int(parts[1])
            elif parts[0] == "HEIGHT":
                height = int(parts[1])
            elif parts[0] == "DEPTH":
                depth = int(parts[1])
    if width <= 0 or height <= 0 or depth != 4:
        raise ValueError(f"Unexpected PAM format: {width}x{height} depth={depth}")
    expected = width * height * 4
    if len(pixel_data) < expected:
        raise ValueError(f"Truncated PAM payload: {len(pixel_data)} < {expected}")
    return width, height, depth, pixel_data[:expected]


def build_pam(width: int, height: int, rgba: bytearray) -> bytes:
    header = (
        f"P7\nWIDTH {width}\nHEIGHT {height}\nDEPTH 4\nMAXVAL 255\n"
        f"TUPLTYPE RGB_ALPHA\nENDHDR\n"
    ).encode("ascii")
    return header + bytes(rgba)


def downsample_crop_strip(
    src_rgba: bytes,
    src_w: int,
    src_h: int,
    stride: int,
) -> tuple[int, int, bytearray]:
    total_frames = max(1, src_w // SRC_FRAME_W)
    selected_indices = list(range(0, total_frames, stride))
    out_frames = len(selected_indices)
    out_w = out_frames * DST_CELL
    out_h = DST_CELL
    out_rgba = bytearray(out_w * out_h * 4)

    # Precompute bilinear sampling coordinates from 264x264 -> 160x160
    scale = CROP_W / DST_CELL
    coords = []
    for d in range(DST_CELL):
        src_pos = (d + 0.5) * scale - 0.5
        i0 = max(0, min(CROP_W - 1, int(src_pos)))
        i1 = max(0, min(CROP_W - 1, i0 + 1))
        frac = max(0.0, min(1.0, src_pos - i0))
        w0 = int(round((1.0 - frac) * 256))
        w1 = 256 - w0
        coords.append((i0, i1, w0, w1))

    src_row_stride = src_w * 4
    out_row_stride = out_w * 4

    for out_f_idx, src_f_idx in enumerate(selected_indices):
        base_x = src_f_idx * SRC_FRAME_W + CROP_X
        dst_x_offset = out_f_idx * DST_CELL

        for dy in range(DST_CELL):
            sy0, sy1, wy0, wy1 = coords[dy]
            row0_off = (CROP_Y + sy0) * src_row_stride
            row1_off = (CROP_Y + sy1) * src_row_stride
            out_row_off = dy * out_row_stride

            for dx in range(DST_CELL):
                sx0, sx1, wx0, wx1 = coords[dx]
                p00 = row0_off + (base_x + sx0) * 4
                p01 = row0_off + (base_x + sx1) * 4
                p10 = row1_off + (base_x + sx0) * 4
                p11 = row1_off + (base_x + sx1) * 4

                w00 = wx0 * wy0
                w01 = wx1 * wy0
                w10 = wx0 * wy1
                w11 = wx1 * wy1

                # Premultiplied-alpha aware interpolation prevents dark fringes on hair/ears
                a00 = src_rgba[p00 + 3]
                a01 = src_rgba[p01 + 3]
                a10 = src_rgba[p10 + 3]
                a11 = src_rgba[p11 + 3]
                a_sum = a00 * w00 + a01 * w01 + a10 * w10 + a11 * w11
                out_a = (a_sum + 32768) >> 16

                dst_px = out_row_off + (dst_x_offset + dx) * 4
                if out_a <= 1:
                    out_rgba[dst_px : dst_px + 4] = b"\x00\x00\x00\x00"
                else:
                    for c in range(3):
                        c_prem = (
                            src_rgba[p00 + c] * a00 * w00
                            + src_rgba[p01 + c] * a01 * w01
                            + src_rgba[p10 + c] * a10 * w10
                            + src_rgba[p11 + c] * a11 * w11
                        )
                        val = (c_prem + (a_sum >> 1)) // a_sum
                        out_rgba[dst_px + c] = 255 if val > 255 else (0 if val < 0 else val)
                    out_rgba[dst_px + 3] = 255 if out_a > 255 else out_a

    return out_w, out_h, out_rgba


def resolve_source_sprites_root(worktree_root: Path) -> Path:
    parent_main = worktree_root.parent / "public" / "sprites"
    if (parent_main / "skins" / "patissier" / "peeking_loop.webp").is_file():
        return parent_main
    return worktree_root / "public" / "sprites"


def main() -> int:
    dwebp = shutil.which("dwebp")
    cwebp = shutil.which("cwebp")
    if not dwebp or not cwebp:
        print("Error: dwebp and cwebp are required on PATH.", file=sys.stderr)
        return 1

    worktree_root = Path(__file__).resolve().parent.parent
    src_root = resolve_source_sprites_root(worktree_root)
    out_root = worktree_root / "android" / "app" / "src" / "main" / "assets" / "sprites_cling"

    if out_root.exists():
        shutil.rmtree(out_root)
    out_root.mkdir(parents=True, exist_ok=True)

    print(f"✦ Source sprites root: {src_root}")
    total_bytes = 0
    baked_count = 0

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        for skin in SKINS:
            skin_src_dir = src_root if skin == "classic" else (src_root / "skins" / skin)
            if not skin_src_dir.is_dir():
                print(f"  [skip] skin directory not found: {skin_src_dir}")
                continue

            skin_out_dir = out_root / skin
            skin_out_dir.mkdir(parents=True, exist_ok=True)
            skin_bytes = 0

            for clip_name, stride in CLIPS:
                src_file = skin_src_dir / clip_name
                if not src_file.is_file():
                    continue
                pam_in = tmp / "in.pam"
                pam_out = tmp / "out.pam"
                dst_file = skin_out_dir / clip_name

                subprocess.run(
                    [dwebp, str(src_file), "-pam", "-o", str(pam_in)],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                w, h, _, rgba = parse_pam(pam_in.read_bytes())
                if h < CROP_Y + CROP_H or w < SRC_FRAME_W:
                    raise RuntimeError(f"Unexpected dimensions {w}x{h} for {src_file}")

                out_w, out_h, cropped_rgba = downsample_crop_strip(rgba, w, h, stride)
                pam_out.write_bytes(build_pam(out_w, out_h, cropped_rgba))

                # Convert PAM -> PNG via sips or ffmpeg? Wait: cwebp reads PNG/TIFF/PPM!
                # Let's write uncompressed 32-bit PNG directly in 15 lines of stdlib zlib+struct!
                png_out = tmp / "out.png"
                write_rgba_png(png_out, out_w, out_h, cropped_rgba)

                subprocess.run(
                    [cwebp, "-q", "84", "-alpha_q", "92", "-m", "4", str(png_out), "-o", str(dst_file)],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                sz = dst_file.stat().st_size
                skin_bytes += sz
                total_bytes += sz
                baked_count += 1

            print(f"  ✓ {skin:10s}: {skin_bytes / 1024:6.1f} KB")

    print(f"✦ Baked {baked_count} wall-cling strips across {len(SKINS)} skins -> {total_bytes / 1024:.1f} KB total!")
    return 0


def write_rgba_png(path: Path, width: int, height: int, rgba: bytearray) -> None:
    import struct
    import zlib

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw_rows = bytearray()
    row_bytes = width * 4
    for y in range(height):
        raw_rows.append(0)  # Filter type 0 (None)
        start = y * row_bytes
        raw_rows.extend(rgba[start : start + row_bytes])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=6)
    png_bytes = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    path.write_bytes(png_bytes)


if __name__ == "__main__":
    raise SystemExit(main())
