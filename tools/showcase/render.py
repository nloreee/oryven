"""
Oryven Showcase Trailer v2 — 60fps Cinematic Compositor, Captioner & Audio Mastering Engine

Produces:
  - tools/showcase/output/oryven-showcase-trailer.mp4  (1920x1080, 60fps, ~58.0s, -14 LUFS)
  - tools/showcase/output/oryven-showcase-poster.png   (1920x1080 poster = end card without captions)
  - tools/showcase/output/oryven-showcase-trailer.srt  (word/phrase synced subtitles)
  - tools/showcase/output/qa_frames/                   (frames every 0.5s + spaced contact sheets)

Usage:
  python tools/showcase/render.py
"""

from __future__ import annotations

import bisect
import json
import math
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent
REPO_ROOT = ROOT.parent.parent
ASSETS_DIR = ROOT / "assets"
WORK_DIR = ROOT / "work"
RAW_DIR = WORK_DIR / "raw"
POSTERS_DIR = WORK_DIR / "posters"
OUT_DIR = ROOT / "output"
QA_DIR = OUT_DIR / "qa_frames"

W, H = 1920, 1080
FPS = 60
TOTAL_DURATION = 58.0
TOTAL_FRAMES = int(round(TOTAL_DURATION * FPS))

# Oryven Brand Palette (from apps/web/src/index.css)
BG_OBSIDIAN = (11, 10, 9)        # #0b0a09
SURFACE = (25, 23, 20)           # #191714
INK = (242, 237, 228)            # #f2ede4
INK_SUBTLE = (214, 207, 195)     # #d6cfc3
INK_SECONDARY = (168, 160, 147)  # #a8a093
ACCENT = (229, 160, 13)          # #e5a00d
ACCENT_GOLD = (255, 204, 42)     # #ffcc2a (high-luminance full-opacity active caption gold)
ACCENT_HOVER = (242, 182, 50)    # #f2b632

# v2 Storyboard Timeline (strictly inside 45-60s hard limit; total = 58.00s)
SCENES = [
    {"id": "00_intro",     "start": 0.00,  "end": 2.50,  "kind": "intro",   "vo_idx": None, "vo_start": None},
    {"id": "01_hook",      "start": 2.50,  "end": 6.80,  "kind": "desktop", "vo_idx": 0,    "vo_start": 2.80},
    {"id": "02_discover",  "start": 6.80,  "end": 14.00, "kind": "desktop", "vo_idx": 1,    "vo_start": 7.10},
    {"id": "03_library",   "start": 14.00, "end": 21.50, "kind": "desktop", "vo_idx": 2,    "vo_start": 14.35},
    {"id": "04_calendar",  "start": 21.50, "end": 27.80, "kind": "desktop", "vo_idx": 3,    "vo_start": 21.85},
    {"id": "05_community", "start": 27.80, "end": 34.80, "kind": "desktop", "vo_idx": 4,    "vo_start": 28.20},
    {"id": "06_plugins",   "start": 34.80, "end": 41.00, "kind": "desktop", "vo_idx": 5,    "vo_start": 35.15},
    {"id": "07_mobile",    "start": 41.00, "end": 48.20, "kind": "mobile",  "vo_idx": 6,    "vo_start": 41.45},
    {"id": "08_stats",     "start": 48.20, "end": 52.30, "kind": "desktop", "vo_idx": None, "vo_start": None},
    {"id": "09_endcard",   "start": 52.30, "end": 58.00, "kind": "endcard", "vo_idx": 7,    "vo_start": 51.85},
]

# Phrase groupings (4-6 words max per TikTok caption block) per VO sentence index
SENTENCE_CHUNKS = [
    [["Your", "library.", "Your", "rules."]],
    [["Track", "movies,", "shows,"], ["and", "anime", "in", "seconds."]],
    [["Every", "episode.", "Every", "season."], ["Under", "control."]],
    [["Never", "miss", "a", "premiere", "again."]],
    [["See", "what", "your", "friends", "are", "watching."]],
    [["Extend", "it", "with", "plugins."]],
    [["Beautiful", "on", "your", "phone", "too."]],
    [["Oryven.", "Self-host", "now,"], ["and", "own", "your", "library."]],
]


def load_font(name: str, size: int) -> ImageFont.FreeTypeFont:
    p = ASSETS_DIR / name
    if p.exists():
        return ImageFont.truetype(str(p), size)
    for cand in [
        Path(r"C:\Windows\Fonts\segoeuib.ttf"),
        Path(r"C:\Windows\Fonts\arialbd.ttf"),
    ]:
        if cand.exists():
            return ImageFont.truetype(str(cand), size)
    return ImageFont.load_default()


def load_mono_font(size: int) -> ImageFont.FreeTypeFont:
    for cand in [
        Path(r"C:\Windows\Fonts\CascadiaMono.ttf"),
        Path(r"C:\Windows\Fonts\consolab.ttf"),
        Path(r"C:\Windows\Fonts\consola.ttf"),
        Path(r"C:\Windows\Fonts\lucon.ttf"),
    ]:
        if cand.exists():
            return ImageFont.truetype(str(cand), size)
    return load_font("DMSans-SemiBold.ttf", size)


@dataclass
class WordTiming:
    text: str
    start: float
    end: float


@dataclass
class CaptionChunk:
    words: list[WordTiming]
    start: float
    end: float


def parse_voiceover_sentences() -> list[dict[str, Any]]:
    meta = json.loads((ASSETS_DIR / "voiceover_words.json").read_text(encoding="utf-8"))
    raw_words = meta["words"]

    sentences: list[list[dict[str, Any]]] = []
    cur: list[dict[str, Any]] = []
    for w in raw_words:
        txt = w["text"].strip()
        if txt.startswith("[") or txt.endswith("]"):
            if cur:
                sentences.append(cur)
                cur = []
            continue
        cur.append(w)
    if cur:
        sentences.append(cur)

    if len(sentences) != 8:
        raise RuntimeError(f"Expected 8 voiceover sentences, found {len(sentences)}")

    result = []
    for i, s_words in enumerate(sentences):
        t0 = max(0.0, float(s_words[0]["start"]) - 0.04)
        t1 = float(s_words[-1]["end"]) + 0.08
        result.append({"idx": i, "raw_start": t0, "raw_end": t1, "words": s_words})
    return result


def build_audio_and_captions() -> tuple[Path, list[CaptionChunk]]:
    """
    Slice ElevenLabs voiceover sentences cleanly (using IPA-verified o-RAY-ven closing take),
    mix royalty-free music ('Cloud Dancer', CC BY 4.0) with sidechain ducking, and apply
    two-pass EBU R128 loudnorm (-14 LUFS, true peak < -1 dBTP).
    """
    sentences = parse_voiceover_sentences()
    voice_raw = ASSETS_DIR / "voiceover_raw.mp3"
    closing_override = ASSETS_DIR / "voiceover_closing.mp3"
    closing_override_words = ASSETS_DIR / "voiceover_closing_words.json"
    has_closing_override = closing_override.exists() and closing_override_words.exists()
    music_raw = ASSETS_DIR / "music_cloud_dancer.mp3"

    audio_work = WORK_DIR / "audio"
    audio_work.mkdir(parents=True, exist_ok=True)

    placement: dict[int, float] = {}
    scene_end_by_vo: dict[int, float] = {}
    for sc in SCENES:
        if sc["vo_idx"] is not None:
            placement[sc["vo_idx"]] = sc["vo_start"]
            scene_end_by_vo[sc["vo_idx"]] = sc["end"]

    filter_parts = []
    amix_inputs = []
    caption_chunks: list[CaptionChunk] = []

    for s in sentences:
        idx = s["idx"]
        place_at = placement[idx]
        delay_ms = int(round(place_at * 1000))
        lbl = f"v{idx}"

        if idx == 7 and has_closing_override:
            c_meta = json.loads(closing_override_words.read_text(encoding="utf-8"))
            s_words = c_meta["words"]
            t0 = max(0.0, float(s_words[0]["start"]) - 0.04)
            t1 = float(c_meta.get("duration_secs", float(s_words[-1]["end"])))
            dur = max(0.1, t1 - t0)
            filter_parts.append(
                f"[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start={t0:.4f}:end={t1:.4f},asetpts=PTS-STARTPTS,"
                f"afade=t=in:st=0:d=0.015,afade=t=out:st={max(0.0, dur-0.025):.4f}:d=0.025,"
                f"adelay={delay_ms}|{delay_ms}[{lbl}]"
            )
        else:
            s_words = s["words"]
            t0 = s["raw_start"]
            t1 = s["raw_end"]
            dur = max(0.1, t1 - t0)
            filter_parts.append(
                f"[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start={t0:.4f}:end={t1:.4f},asetpts=PTS-STARTPTS,"
                f"afade=t=in:st=0:d=0.015,afade=t=out:st={max(0.0, dur-0.025):.4f}:d=0.025,"
                f"adelay={delay_ms}|{delay_ms}[{lbl}]"
            )
        amix_inputs.append(f"[{lbl}]")

        # Keep closing end card clean without burned-in/SRT caption for sentence 7 ("Oryven. Self-host now...")
        if idx == 7:
            continue

        shifted_words: list[WordTiming] = []
        for w in s_words:
            ws = place_at + (float(w["start"]) - t0)
            we = place_at + (float(w["end"]) - t0)
            shifted_words.append(WordTiming(text=w["text"], start=ws, end=we))

        expected_groups = SENTENCE_CHUNKS[idx]
        cursor_w = 0
        for g_idx, grp in enumerate(expected_groups):
            count = len(grp)
            chunk_words = shifted_words[cursor_w : cursor_w + count]
            cursor_w += count
            if not chunk_words:
                continue
            c_start = max(0.0, chunk_words[0].start - 0.07)
            is_last_chunk = g_idx == len(expected_groups) - 1
            tail = 0.42 if is_last_chunk else 0.04
            c_end = chunk_words[-1].end + tail
            if idx != 7:
                c_end = min(c_end, scene_end_by_vo[idx] - 0.14)
            else:
                # Leave final 1.8s on clean poster end card without caption
                c_end = min(c_end, TOTAL_DURATION - 1.65)
            caption_chunks.append(CaptionChunk(words=chunk_words, start=c_start, end=c_end))

    for i in range(len(caption_chunks) - 1):
        if caption_chunks[i].end > caption_chunks[i + 1].start - 0.02:
            caption_chunks[i].end = max(
                caption_chunks[i].start + 0.25, caption_chunks[i + 1].start - 0.02
            )

    vo_timeline = audio_work / "voiceover_timeline.wav"
    fc_vo = (
        f"anullsrc=r=48000:cl=stereo:d={TOTAL_DURATION:.3f}[bed];"
        + ";".join(filter_parts)
        + f";[bed]{''.join(amix_inputs)}amix=inputs={len(amix_inputs) + 1}:duration=first:normalize=0,"
        f"atrim=0:{TOTAL_DURATION:.3f}[out]"
    )
    vo_cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(voice_raw)]
    if has_closing_override:
        vo_cmd += ["-i", str(closing_override)]
    vo_cmd += [
        "-filter_complex", fc_vo,
        "-map", "[out]",
        "-ar", "48000", "-ac", "2",
        str(vo_timeline),
    ]
    subprocess.run(vo_cmd, check=True)

    pre_master = audio_work / "mix_premaster.wav"
    fc_mix = (
        f"[0:a]aresample=48000,highpass=f=75,acompressor=threshold=-18dB:ratio=2.5:attack=5:release=60,volume=1.18,asplit=2[vo_mix][vo_sc];"
        f"[1:a]aresample=48000,atrim=start=15.5:duration={TOTAL_DURATION:.3f},asetpts=PTS-STARTPTS,"
        f"afade=t=in:st=0:d=0.35,afade=t=out:st={TOTAL_DURATION-1.8:.3f}:d=1.8,"
        f"lowpass=f=15000,volume=0.23[mus_bed];"
        f"[mus_bed][vo_sc]sidechaincompress=threshold=0.015:ratio=6:attack=20:release=250:makeup=1[mus_duck];"
        f"[vo_mix][mus_duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.92[mix]"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(vo_timeline),
            "-i", str(music_raw),
            "-filter_complex", fc_mix,
            "-map", "[mix]",
            "-ar", "48000", "-ac", "2",
            str(pre_master),
        ],
        check=True,
    )

    # Two-pass EBU R128 loudnorm: I=-14.0 LUFS, TP=-1.2 dBTP (< -1 dBTP!)
    pass1 = subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(pre_master),
            "-af", "loudnorm=I=-14.0:TP=-1.2:LRA=7:print_format=json",
            "-f", "null", "NUL" if os.name == "nt" else "/dev/null",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    stderr = pass1.stderr
    stats = json.loads(stderr[stderr.rfind("{") : stderr.rfind("}") + 1])

    master_wav = audio_work / "master_audio.wav"
    ln_filter = (
        f"loudnorm=I=-14.0:TP=-1.2:LRA=7:linear=true:"
        f"measured_I={stats['input_i']}:measured_LRA={stats['input_lra']}:"
        f"measured_TP={stats['input_tp']}:measured_thresh={stats['input_thresh']}:"
        f"offset={stats['target_offset']}"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(pre_master),
            "-af", ln_filter,
            "-ar", "48000", "-ac", "2",
            str(master_wav),
        ],
        check=True,
    )

    verify = subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(master_wav),
            "-af", "loudnorm=I=-14.0:TP=-1.2:LRA=7:print_format=json",
            "-f", "null", "NUL" if os.name == "nt" else "/dev/null",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    vs = verify.stderr
    vstats = json.loads(vs[vs.rfind("{") : vs.rfind("}") + 1])
    print(
        f"[audio] Mastered audio: Integrated={vstats['input_i']} LUFS, "
        f"TruePeak={vstats['input_tp']} dBTP, LRA={vstats['input_lra']} LU"
    )
    return master_wav, caption_chunks


def format_srt_time(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    hh = ms // 3600000
    mm = (ms % 3600000) // 60000
    ss = (ms % 60000) // 1000
    rem = ms % 1000
    return f"{hh:02d}:{mm:02d}:{ss:02d},{rem:03d}"


def write_srt(chunks: list[CaptionChunk], out_path: Path) -> None:
    lines = []
    for i, ch in enumerate(chunks, 1):
        text = " ".join(w.text for w in ch.words)
        lines.append(f"{i}\n{format_srt_time(ch.start)} --> {format_srt_time(ch.end)}\n{text}\n")
    out_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"[srt] Wrote {len(chunks)} cues to {out_path}")


def create_rounded_mask(w: int, h: int, radius: int) -> Image.Image:
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=255)
    return mask


def build_rich_poster_backdrop(blur_radius: int = 34, richness: float = 0.62, center_darken: float = 0.36) -> Image.Image:
    """
    Build a vibrant, characterful blurred Oryven poster collage backdrop (never near-black empty void!)
    with warm amber cinema aura and smooth center readability vignette.
    """
    bw, bh = W + 180, H + 110
    canvas = Image.new("RGB", (bw, bh), BG_OBSIDIAN)
    posters = sorted(POSTERS_DIR.glob("poster_*.jpg"))
    if posters:
        cols, rows = 6, 2
        cw = bw // cols
        ch = bh // rows
        for idx in range(cols * rows):
            p = posters[idx % len(posters)]
            try:
                im = Image.open(p).convert("RGB")
                ir = im.width / im.height
                tr = cw / ch
                if ir > tr:
                    nw = int(im.height * tr)
                    im = im.crop(((im.width - nw) // 2, 0, (im.width + nw) // 2, im.height))
                else:
                    nh = int(im.width / tr)
                    im = im.crop((0, (im.height - nh) // 2, im.width, (im.height + nh) // 2))
                im = im.resize((cw + 2, ch + 2), Image.Resampling.LANCZOS)
                canvas.paste(im, ((idx % cols) * cw, (idx // cols) * ch))
            except Exception:
                pass
        canvas = canvas.filter(ImageFilter.GaussianBlur(radius=blur_radius))

    arr = np.asarray(canvas, dtype=np.float32)
    # Boost saturation slightly so cinema poster colors stay rich through blur
    gray = arr.mean(axis=2, keepdims=True)
    arr = np.clip(gray + (arr - gray) * 1.28, 0, 255)

    yy, xx = np.mgrid[0:bh, 0:bw]
    nx = (xx - bw * 0.5) / (bw * 0.5)
    ny = (yy - bh * 0.5) / (bh * 0.5)
    dist = np.sqrt((nx * 0.92) ** 2 + (ny * 1.05) ** 2)

    # Rich edge glow + controlled center dark plate for AAA typography contrast
    center_mask = np.exp(-((nx * 1.35) ** 2 + (ny * 1.45) ** 2))
    edge_vignette = np.clip(1.0 - 0.38 * (dist ** 1.7), 0.36, 1.0)
    brightness = richness * edge_vignette * (1.0 - center_darken * center_mask)
    arr = arr * brightness[..., None] + np.array(BG_OBSIDIAN, dtype=np.float32) * (1.0 - brightness[..., None])

    # Subtle warm 35mm amber projection glow in center
    halo = np.exp(-((nx * 1.8) ** 2 + (ny * 1.6) ** 2)) * 28.0
    arr[..., 0] = np.clip(arr[..., 0] + halo * 1.0, 0, 255)
    arr[..., 1] = np.clip(arr[..., 1] + halo * 0.68, 0, 255)
    arr[..., 2] = np.clip(arr[..., 2] + halo * 0.12, 0, 255)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


class IntroRenderer:
    """
    2.50s Animated Brand Intro:
      - Frame 0 (t=0.00s) is ALREADY a recognizable, high-contrast brand frame (never black!),
        so it works cleanly as a first-frame thumbnail if shared without a separate poster.
      - Smooth kinetic entrance of emblem ring, Oryven wordmark, and subtle subline into Home.
    """

    def __init__(self):
        self.bg = build_rich_poster_backdrop(blur_radius=30, richness=0.64, center_darken=0.40)
        logo_path = REPO_ROOT / "apps" / "web" / "public" / "icons" / "icon-512.png"
        self.logo_src = Image.open(logo_path).convert("RGBA")
        self.f_title = load_font("DMSans-ExtraBold.ttf", 112)
        self.f_tag = load_font("DMSans-Medium.ttf", 34)

    def render_frame(self, t_local: float, dur: float) -> Image.Image:
        u = min(1.0, max(0.0, t_local / max(0.01, dur)))
        # Continuous gentle push-in across blurred poster collage
        zoom = 1.0 + 0.08 * (1.0 - (1.0 - u) ** 2)
        bw, bh = self.bg.size
        cw, ch = bw / zoom, bh / zoom
        left = (bw - cw) * 0.5 + 14.0 * math.sin(u * math.pi)
        top = (bh - ch) * 0.5
        base = self.bg.resize(
            (W, H), Image.Resampling.LANCZOS, box=(left, top, left + cw, top + ch)
        ).convert("RGBA")

        # Animated warm amber light burst behind emblem
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        pulse = 0.85 + 0.15 * math.sin(u * math.pi)
        gd.ellipse((W // 2 - 420, H // 2 - 260, W // 2 + 420, H // 2 + 260), fill=(*ACCENT, int(44 * pulse)))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=90))
        base = Image.alpha_composite(base, glow)

        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)

        # Frame 0 starts at 88% visibility & slight scale so t=0.00s is ALREADY iconic (no cold black!)
        settle = min(1.0, t_local / 0.72)
        ease = 1.0 - (1.0 - settle) ** 3
        alpha_main = 0.90 + 0.10 * ease

        # Emblem smoothly scales from 124px -> 144px and centers above wordmark
        logo_sz = int(round(128 + 16 * ease))
        logo = self.logo_src.resize((logo_sz, logo_sz), Image.Resampling.LANCZOS)
        logo.putalpha(create_rounded_mask(logo_sz, logo_sz, int(logo_sz * 0.24)))
        if alpha_main < 0.999:
            logo.putalpha(logo.getchannel("A").point(lambda p: int(p * alpha_main)))

        lx = (W - logo_sz) // 2
        ly = int(round(290 - 12 * ease))
        # Subtle expanding amber halo ring
        ring_pad = int(round(6 + 22 * ease))
        ring_a = int(max(0, 150 * (1.0 - min(1.0, t_local / 1.1))))
        if ring_a > 4:
            d.rounded_rectangle(
                (lx - ring_pad, ly - ring_pad, lx + logo_sz + ring_pad, ly + logo_sz + ring_pad),
                radius=int((logo_sz + ring_pad * 2) * 0.25),
                outline=(*ACCENT_GOLD, ring_a),
                width=3,
            )

        ov.alpha_composite(logo, (lx, ly))
        d.rounded_rectangle(
            (lx - 2, ly - 2, lx + logo_sz + 2, ly + logo_sz + 2),
            radius=int(logo_sz * 0.24) + 2,
            outline=(*ACCENT, int(190 * alpha_main)),
            width=3,
        )

        # "Oryven" wordmark glides cleanly into position
        title = "Oryven"
        tb0 = d.textbbox((0, 0), title, font=self.f_title)
        tw = tb0[2] - tb0[0]
        tx = int(round((W - tw) * 0.5 - tb0[0]))
        ty = int(round(458 + (1.0 - ease) * 16))
        d.text((tx + 2, ty + 4), title, font=self.f_title, fill=(0, 0, 0, int(155 * alpha_main)))
        d.text((tx, ty), title, font=self.f_title, fill=(*INK, int(255 * alpha_main)))

        # Exact visual bottom of "Oryven" (including the descender of 'y') — amber rule sits clearly BELOW!
        tb_actual = d.textbbox((tx, ty), title, font=self.f_title)
        rule_y = tb_actual[3] + 24
        rule_w = int(round(96 + 168 * ease))
        rx0 = (W - rule_w) // 2
        d.rounded_rectangle((rx0, rule_y, rx0 + rule_w, rule_y + 6), radius=3, fill=(*ACCENT, int(245 * alpha_main)))

        # Subtle tagline fades cleanly underneath with generous spacing
        tag_u = min(1.0, max(0.0, (t_local - 0.22) / 0.55))
        tag_e = 1.0 - (1.0 - tag_u) ** 3
        tag = "Self-hosted cinema tracker"
        sb0 = d.textbbox((0, 0), tag, font=self.f_tag)
        sw = sb0[2] - sb0[0]
        sx = int(round((W - sw) * 0.5 - sb0[0]))
        sy = int(round(rule_y + 34 + (1.0 - tag_e) * 10))
        d.text((sx, sy), tag, font=self.f_tag, fill=(*INK_SUBTLE, int(235 * (0.45 + 0.55 * tag_e))))

        return Image.alpha_composite(base, ov).convert("RGB")


class ScenePlayer:
    """
    Maps a recorded scene manifest onto an exact target output duration with:
      - Speed ramps on typing
      - Exact single-frame selection (zero ghosting / zero frame blending)
      - Critically damped spring camera (1.0x - 1.36x) with clean sidebar-safe framing!
    """

    def __init__(self, scene_id: str, target_dur: float):
        self.scene_id = scene_id
        self.dir = RAW_DIR / scene_id
        self.manifest = json.loads((self.dir / "manifest.json").read_text(encoding="utf-8"))
        self.target_dur = target_dur

        self.vw = float(self.manifest["viewport"]["width"])
        self.vh = float(self.manifest["viewport"]["height"])
        self.dpr = float(self.manifest["dpr"])
        self.src_dur = float(self.manifest["durationSec"])
        self.frames = self.manifest["frames"]
        self.frame_ts = [float(f["t"]) for f in self.frames]
        self.cursor = self.manifest["cursor"]
        self.cursor_ts = [float(c["t"]) for c in self.cursor]
        self.clicks = self.manifest["clicks"]
        self.hints = self.manifest["cameraHints"]
        self.speed_segments = self.manifest.get("speedSegments", [])

        self._build_time_warp()
        self._build_camera_track()
        self._cached_idx = -1
        self._cached_img: Image.Image | None = None

    def _speed_at_src(self, t_src: float) -> float:
        rate = 1.0
        for seg in self.speed_segments:
            if seg["t0"] <= t_src <= seg["t1"]:
                rate = max(rate, float(seg["rate"]))
        return rate

    def _build_time_warp(self) -> None:
        n = 400
        dt_src = self.src_dur / n
        out_cum = [0.0]
        src_pts = [0.0]
        acc = 0.0
        for i in range(1, n + 1):
            t_mid = (i - 0.5) * dt_src
            rate = self._speed_at_src(t_mid)
            acc += dt_src / rate
            out_cum.append(acc)
            src_pts.append(i * dt_src)
        total_warped = max(0.001, acc)
        self.warp_out = [v * (self.target_dur / total_warped) for v in out_cum]
        self.warp_src = src_pts

    def out_to_src_time(self, t_out: float) -> float:
        if t_out <= 0.0:
            return 0.0
        if t_out >= self.target_dur:
            return self.src_dur
        idx = bisect.bisect_right(self.warp_out, t_out) - 1
        idx = max(0, min(idx, len(self.warp_out) - 2))
        o0, o1 = self.warp_out[idx], self.warp_out[idx + 1]
        s0, s1 = self.warp_src[idx], self.warp_src[idx + 1]
        u = (t_out - o0) / max(1e-6, o1 - o0)
        return s0 + (s1 - s0) * u

    def sample_cursor(self, t_src: float) -> tuple[float, float, bool, bool]:
        if not self.cursor:
            return self.vw * 0.5, self.vh * 0.5, False, False
        idx = bisect.bisect_right(self.cursor_ts, t_src) - 1
        if idx < 0:
            c = self.cursor[0]
            return float(c["x"]), float(c["y"]), bool(c["pressed"]), bool(c["visible"])
        if idx >= len(self.cursor) - 1:
            c = self.cursor[-1]
            return float(c["x"]), float(c["y"]), bool(c["pressed"]), bool(c["visible"])
        c0, c1 = self.cursor[idx], self.cursor[idx + 1]
        dt = max(1e-6, float(c1["t"]) - float(c0["t"]))
        u = max(0.0, min(1.0, (t_src - float(c0["t"])) / dt))
        x = float(c0["x"]) + (float(c1["x"]) - float(c0["x"])) * u
        y = float(c0["y"]) + (float(c1["y"]) - float(c0["y"])) * u
        return x, y, bool(c0["pressed"]), bool(c0["visible"])

    def _hint_at_src(self, t_src: float) -> tuple[float, float, float]:
        if not self.hints:
            return self.vw * 0.5, self.vh * 0.5, 1.0
        chosen = self.hints[0]
        for h in self.hints:
            if float(h["t"]) <= t_src:
                chosen = h
            else:
                break
        # Smooth conservative max zoom (1.28x) so framing stays rock-solid with zero layout jumps
        return float(chosen["x"]), float(chosen["y"]), min(1.28, max(1.0, float(chosen["zoom"])))

    def _build_camera_track(self) -> None:
        steps = int(round(self.target_dur * FPS)) + 2
        dt = 1.0 / FPS
        omega = 4.5  # Silky C2-continuous critically damped spring
        zeta = 1.0

        hx0, hy0, hz0 = self._hint_at_src(0.0)
        x, vx = self.vw * 0.5, 0.0
        y, vy = self.vh * 0.5, 0.0
        z, vz = 1.0, 0.0

        self.cam_track: list[tuple[float, float, float]] = []
        for i in range(steps):
            t_out = i * dt
            t_src = self.out_to_src_time(t_out)
            hx, hy, hz = self._hint_at_src(t_src)
            cx, cy, _, vis = self.sample_cursor(t_src)

            # Always smoothly blend targets into the spring (zero discontinuous branch jumps!)
            if hz <= 1.02:
                tx = self.vw * 0.5
                ty = self.vh * 0.5
                tz = 1.0 + 0.022 * (t_out / max(1.0, self.target_dur))
            else:
                if vis:
                    tx = hx * 0.65 + cx * 0.35
                    ty = hy * 0.65 + cy * 0.35
                else:
                    tx, ty = hx, hy
                tz = min(1.28, hz + 0.010 * math.sin(t_out * 1.15))

            ax = omega * omega * (tx - x) - 2.0 * zeta * omega * vx
            ay = omega * omega * (ty - y) - 2.0 * zeta * omega * vy
            az = omega * omega * (tz - z) - 2.0 * zeta * omega * vz
            vx += ax * dt
            vy += ay * dt
            vz += az * dt
            x += vx * dt
            y += vy * dt
            z += vz * dt
            self.cam_track.append((x, y, min(1.28, max(1.0, z))))

    def get_source_image(self, t_src: float) -> Image.Image:
        idx = bisect.bisect_right(self.frame_ts, t_src) - 1
        idx = max(0, min(idx, len(self.frames) - 1))
        if idx != self._cached_idx or self._cached_img is None:
            fpath = self.dir / self.frames[idx]["file"]
            img = Image.open(fpath).convert("RGB")
            self._cached_img = img
            self._cached_idx = idx
        return self._cached_img

    def active_clicks(self, t_src: float) -> list[tuple[float, float, float]]:
        out = []
        for cl in self.clicks:
            age = t_src - float(cl["t"])
            if 0.0 <= age <= 0.40:
                out.append((float(cl["x"]), float(cl["y"]), age / 0.40))
        return out

    def render_desktop_frame(self, local_frame: int, t_local: float) -> Image.Image:
        t_src = self.out_to_src_time(t_local)
        src_img = self.get_source_image(t_src)
        sw, sh = src_img.size

        cam_idx = min(local_frame, len(self.cam_track) - 1)
        cam_x, cam_y, zoom = self.cam_track[cam_idx]

        px_x = (cam_x / self.vw) * sw
        px_y = (cam_y / self.vh) * sh

        crop_w = sw / zoom
        crop_h = sh / zoom
        # Pure continuous clamped crop — ZERO discontinuous sidebar snapping or layout jumps!
        left = max(0.0, min(sw - crop_w, px_x - crop_w * 0.5))
        top = max(0.0, min(sh - crop_h, px_y - crop_h * 0.5))

        frame = src_img.resize(
            (W, H),
            resample=Image.Resampling.LANCZOS,
            box=(left, top, left + crop_w, top + crop_h),
        )

        def proj(lx: float, ly: float) -> tuple[float, float]:
            sx = (lx / self.vw) * sw
            sy = (ly / self.vh) * sh
            ox = ((sx - left) / crop_w) * W
            oy = ((sy - top) / crop_h) * H
            return ox, oy

        clicks = self.active_clicks(t_src)
        cx, cy, pressed, visible = self.sample_cursor(t_src)
        if clicks or visible:
            overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            draw = ImageDraw.Draw(overlay)

            for clx, cly, p in clicks:
                ox, oy = proj(clx, cly)
                ease = 1.0 - (1.0 - p) ** 3
                r = 8.0 + 38.0 * ease
                alpha = int(235 * (1.0 - p))
                draw.ellipse((ox - r, oy - r, ox + r, oy + r), outline=(*ACCENT_GOLD, alpha), width=3)
                if p < 0.35:
                    r2 = 5.0 + 14.0 * (p / 0.35)
                    a2 = int(130 * (1.0 - p / 0.35))
                    draw.ellipse((ox - r2, oy - r2, ox + r2, oy + r2), fill=(*ACCENT, a2))

            if visible:
                ox, oy = proj(cx, cy)
                draw_cinema_cursor(draw, ox, oy, scale=0.92 if pressed else 1.0)

            frame = Image.alpha_composite(frame.convert("RGBA"), overlay).convert("RGB")

        return frame


def draw_cinema_cursor(draw: ImageDraw.ImageDraw, x: float, y: float, scale: float = 1.0) -> None:
    pts = [
        (0.0, 0.0),
        (0.0, 26.5),
        (6.4, 20.8),
        (11.4, 30.8),
        (15.2, 29.0),
        (10.3, 19.2),
        (18.6, 19.0),
    ]
    s = 1.18 * scale
    shadow = [(x + px * s + 2.5, y + py * s + 3.5) for px, py in pts]
    poly = [(x + px * s, y + py * s) for px, py in pts]
    draw.polygon(shadow, fill=(0, 0, 0, 130))
    draw.polygon(poly, fill=(252, 250, 245, 255), outline=(14, 13, 12, 255))
    draw.line(poly + [poly[0]], fill=(14, 13, 12, 255), width=2)


class MobileCompositor:
    """
    v4.1 Real iPhone 16 Pro Geometry (393x852 pt) with Authentic Safe Areas:
      - Physical logical dimensions: 393 x 852 pt -> scaled cleanly at 1.1807x to 464 x 1006 px OLED screen
      - Outer titanium chassis: 492 x 1034 px (occupies ~95.7% of 1080p height, minimal 23px top/bottom margins)
      - Top Safe Area (59 pt = 70 px): solid Oryven site background (#0b0a09), holds Dynamic Island exclusively
        so scrolled headers/text NEVER collide with Dynamic Island!
      - Live App Safe Viewport (393 x 759 pt = 464 x 896 px): exact 1:1 aspect ratio, zero distortion
      - Bottom Safe Area (34 pt = 40 px): solid Oryven site background (#0b0a09), holds iOS Home Indicator exclusively
        so it NEVER touches the floating bottom dock!
    """

    def __init__(self, player: ScenePlayer):
        self.player = player
        self.backdrop = build_rich_poster_backdrop(blur_radius=44, richness=0.46, center_darken=0.32)
        # Real iPhone 16 Pro Max (440x956 pt) scaled cleanly at 1.0545x to 464x1008 px OLED screen
        self.screen_w = 464
        self.safe_top = 65       # 62 pt * (464/440)
        self.safe_bottom = 36    # 34 pt * (464/440)
        self.app_h = 907         # 860 pt * (464/440)
        self.screen_h = self.safe_top + self.app_h + self.safe_bottom  # 1008 px (exact 440:956 ratio!)
        self.bezel = 14
        self.phone_w = self.screen_w + self.bezel * 2  # 492 px
        self.phone_h = self.screen_h + self.bezel * 2  # 1036 px
        self.pad = 60
        self.screen_mask = create_rounded_mask(self.screen_w, self.screen_h, 58)
        self.frame_layer = self._build_iphone_shell()
        self.glass_sheen = self._build_glass_sheen()
        self.top_seam_fade = self._build_top_seam_fade()

    def _build_top_seam_fade(self) -> Image.Image:
        """Soft 12px gradient from #0b0a09 to transparent right below the 59pt top safe area so scrolled text dissolves cleanly."""
        h = 14
        arr = np.zeros((h, self.screen_w, 4), dtype=np.uint8)
        arr[..., 0] = BG_OBSIDIAN[0]
        arr[..., 1] = BG_OBSIDIAN[1]
        arr[..., 2] = BG_OBSIDIAN[2]
        grad = np.linspace(255, 0, h, dtype=np.float32) ** 1.4
        grad = np.clip(grad / (255.0 ** 0.4), 0, 255).astype(np.uint8)
        arr[..., 3] = grad[:, None]
        return Image.fromarray(arr, "RGBA")

    def _build_iphone_shell(self) -> Image.Image:
        """Render a 2x supersampled photorealistic iPhone 16 Pro titanium frame with side buttons & specular edge."""
        s = 2
        pw, ph, pad = self.phone_w * s, self.phone_h * s, self.pad * s
        cw, ch = pw + pad * 2, ph + pad * 2
        layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))

        # 1. Deep multi-stage studio drop shadow
        shadow = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        sd = ImageDraw.Draw(shadow)
        sd.rounded_rectangle(
            (pad - 12, pad + 26, pad + pw + 12, pad + ph + 34),
            radius=76 * s,
            fill=(0, 0, 0, 215),
        )
        shadow = shadow.filter(ImageFilter.GaussianBlur(radius=34))
        layer = Image.alpha_composite(layer, shadow)

        # 2. Hardware side buttons (extruded brushed titanium rails)
        btn_layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        bd = ImageDraw.Draw(btn_layer)
        btn_ext = 5 * s
        left_buttons = [
            (196 * s, 238 * s),
            (268 * s, 344 * s),
            (364 * s, 440 * s),
        ]
        for y0, y1 in left_buttons:
            bd.rounded_rectangle((pad - btn_ext, pad + y0, pad + 6, pad + y1), radius=4, fill=(72, 68, 63, 255))
            bd.line([(pad - btn_ext + 2, pad + y0 + 5), (pad - btn_ext + 2, pad + y1 - 5)], fill=(175, 168, 158, 220), width=3)
        py0, py1 = 286 * s, 398 * s
        bd.rounded_rectangle((pad + pw - 6, pad + py0, pad + pw + btn_ext, pad + py1), radius=4, fill=(72, 68, 63, 255))
        bd.line([(pad + pw + btn_ext - 2, pad + py0 + 5), (pad + pw + btn_ext - 2, pad + py1 - 5)], fill=(168, 160, 150, 210), width=3)
        layer = Image.alpha_composite(layer, btn_layer)

        # 3. Brushed titanium metallic outer shell gradient
        yy, xx = np.mgrid[0:ch, 0:cw]
        nx = (xx - cw * 0.5) / (pw * 0.5)
        ny = (yy - ch * 0.5) / (ph * 0.5)
        sheen = 0.5 + 0.5 * np.sin((nx * 1.4 + ny * 0.9) * math.pi)
        r_ch = np.clip(54 + 58 * sheen, 0, 255)
        g_ch = np.clip(51 + 54 * sheen, 0, 255)
        b_ch = np.clip(47 + 48 * sheen, 0, 255)
        metal_rgb = np.stack([r_ch, g_ch, b_ch], axis=-1).astype(np.uint8)
        metal_img = Image.fromarray(metal_rgb, "RGB").convert("RGBA")

        outer_mask = Image.new("L", (cw, ch), 0)
        omd = ImageDraw.Draw(outer_mask)
        omd.rounded_rectangle((pad, pad, pad + pw, pad + ph), radius=72 * s, fill=255)
        metal_img.putalpha(outer_mask)
        layer = Image.alpha_composite(layer, metal_img)

        # 4. Specular outer edge, antenna seams, and jet-black OLED front bezel
        d = ImageDraw.Draw(layer)
        d.rounded_rectangle(
            (pad + 2, pad + 2, pad + pw - 2, pad + ph - 2),
            radius=71 * s,
            outline=(210, 202, 190, 155),
            width=3,
        )
        for ay in (106 * s, ph - 106 * s):
            d.rectangle((pad, pad + ay, pad + 7 * s, pad + ay + 5 * s), fill=(26, 25, 24, 210))
            d.rectangle((pad + pw - 7 * s, pad + ay, pad + pw, pad + ay + 5 * s), fill=(26, 25, 24, 210))

        inset = 6 * s
        d.rounded_rectangle(
            (pad + inset, pad + inset, pad + pw - inset, pad + ph - inset),
            radius=65 * s,
            fill=(8, 8, 9, 255),
            outline=(18, 17, 16, 255),
            width=3,
        )
        scr_inset = self.bezel * s - 2
        d.rounded_rectangle(
            (pad + scr_inset, pad + scr_inset, pad + pw - scr_inset, pad + ph - scr_inset),
            radius=59 * s,
            outline=(242, 237, 228, 36),
            width=2,
        )

        return layer.resize((self.phone_w + self.pad * 2, self.phone_h + self.pad * 2), Image.Resampling.LANCZOS)

    def _build_glass_sheen(self) -> Image.Image:
        """Delicate diagonal OLED glass reflection overlay."""
        yy, xx = np.mgrid[0 : self.screen_h, 0 : self.screen_w]
        nx = xx / float(self.screen_w)
        ny = yy / float(self.screen_h)
        diag = nx * 0.72 + ny * 0.42
        band = np.exp(-((diag - 0.34) / 0.16) ** 2) * 18.0
        top_edge = np.exp(-((ny / 0.035) ** 2)) * 12.0
        alpha = np.clip(band + top_edge, 0, 26).astype(np.uint8)
        sheen = np.zeros((self.screen_h, self.screen_w, 4), dtype=np.uint8)
        sheen[..., 0] = 255
        sheen[..., 1] = 252
        sheen[..., 2] = 246
        sheen[..., 3] = alpha
        img = Image.fromarray(sheen, "RGBA")
        clipped_a = Image.fromarray(
            np.minimum(np.asarray(img.getchannel("A")), np.asarray(self.screen_mask)), "L"
        )
        img.putalpha(clipped_a)
        return img

    def render_frame(self, t_local: float, dur: float) -> Image.Image:
        t_src = self.player.out_to_src_time(t_local)
        src_img = self.player.get_source_image(t_src)

        u = t_local / max(0.01, dur)
        bg_zoom = 1.0 + 0.055 * u
        bw, bh = self.backdrop.size
        cw, ch = bw / bg_zoom, bh / bg_zoom
        left = (bw - cw) * 0.5 + 14.0 * math.sin(u * math.pi)
        top = (bh - ch) * 0.5
        base = self.backdrop.resize(
            (W, H), Image.Resampling.LANCZOS, box=(left, top, left + cw, top + ch)
        ).convert("RGBA")

        enter = min(1.0, t_local / 0.38)
        enter_ease = 1.0 - (1.0 - enter) ** 3
        float_y = math.sin(t_local * 1.15) * 1.8 + (1.0 - enter_ease) * 16.0
        px = (W - self.phone_w) // 2
        py = int(round((H - self.phone_h) * 0.5 + float_y))

        base.alpha_composite(self.frame_layer, (px - self.pad, py - self.pad))

        # Build authentic full OLED canvas filled with exact Oryven background (#0b0a09) in top (59pt) & bottom (34pt) safe areas
        oled = Image.new("RGBA", (self.screen_w, self.screen_h), (*BG_OBSIDIAN, 255))
        app_view = src_img.resize((self.screen_w, self.app_h), Image.Resampling.LANCZOS).convert("RGBA")
        oled.paste(app_view, (0, self.safe_top))

        # Subtle top safe-area dissolve seam so scrolled content glides seamlessly under the Dynamic Island safe zone
        oled.alpha_composite(self.top_seam_fade, (0, self.safe_top))

        # Project touch ripples strictly inside the live app safe viewport
        clicks = self.player.active_clicks(t_src)
        if clicks:
            ov = Image.new("RGBA", (self.screen_w, self.screen_h), (0, 0, 0, 0))
            od = ImageDraw.Draw(ov)
            for clx, cly, p in clicks:
                tx = (clx / self.player.vw) * self.screen_w
                ty = self.safe_top + (cly / self.player.vh) * self.app_h
                r = 14 + 32 * (1 - (1 - p) ** 2)
                alpha = int(235 * (1 - p))
                od.ellipse((tx - r, ty - r, tx + r, ty + r), outline=(*ACCENT_GOLD, alpha), width=3)
                od.ellipse((tx - 11, ty - 11, tx + 11, ty + 11), fill=(*ACCENT, int(135 * (1 - p))))
            oled = Image.alpha_composite(oled, ov)

        sx = px + self.bezel
        sy = py + self.bezel
        base.paste(oled.convert("RGB"), (sx, sy), self.screen_mask)

        # Light diagonal OLED glass reflection
        base.alpha_composite(self.glass_sheen, (sx, sy))

        # Dynamic Island seated cleanly inside the 70px (59pt) top safe area (NEVER overlaps app UI!)
        d = ImageDraw.Draw(base)
        di_w, di_h = 132, 36
        di_x = sx + (self.screen_w - di_w) // 2
        di_y = sy + (self.safe_top - di_h) // 2 - 2
        d.rounded_rectangle((di_x, di_y, di_x + di_w, di_y + di_h), radius=18, fill=(5, 5, 6, 255))
        cam_cx, cam_cy = di_x + di_w - 22, di_y + di_h // 2
        d.ellipse((cam_cx - 7, cam_cy - 7, cam_cx + 7, cam_cy + 7), fill=(16, 19, 28, 255), outline=(36, 42, 62, 180), width=1)
        d.ellipse((cam_cx - 3, cam_cy - 3, cam_cx + 1, cam_cy + 1), fill=(82, 118, 182, 175))

        # iOS Home Indicator seated cleanly inside the 40px (34pt) bottom safe area (NEVER touches dock!)
        hb_w, hb_h = 152, 5
        hb_x = sx + (self.screen_w - hb_w) // 2
        hb_y = sy + self.safe_top + self.app_h + (self.safe_bottom - hb_h) // 2 + 4
        d.rounded_rectangle((hb_x, hb_y, hb_x + hb_w, hb_y + hb_h), radius=3, fill=(242, 237, 228, 160))

        return base.convert("RGB")


class EndCardRenderer:
    """
    v3 Clean End Card = Standalone Poster Image (1920x1080):
      - NO terminal/docker compose snippet (clean flagship lockup!)
      - Rich warm blurred poster collage backdrop
      - Larger centered Oryven logo + wordmark above
      - Dominant 'Self-host now' headline with vibrant amber underline strictly BELOW text baseline
      - Crisp readable subline: 'Docker-ready. Your data stays yours.'
      - Safe social-crop margins; bottom y=845..1080 open for closing caption!
      - Identical poster PNG rendered without captions.
    """

    def __init__(self):
        self.bg_rich = build_rich_poster_backdrop(blur_radius=32, richness=0.60, center_darken=0.40)
        logo_path = REPO_ROOT / "apps" / "web" / "public" / "icons" / "icon-512.png"
        self.logo = Image.open(logo_path).convert("RGBA").resize((132, 132), Image.Resampling.LANCZOS)
        self.logo.putalpha(create_rounded_mask(132, 132, 30))

        self.f_brand = load_font("DMSans-ExtraBold.ttf", 78)
        self.f_cta = load_font("DMSans-ExtraBold.ttf", 124)
        self.f_sub = load_font("DMSans-Medium.ttf", 40)

    def render_frame(self, t_local: float, dur: float, is_poster: bool = False) -> Image.Image:
        if is_poster:
            t_local = dur * 0.72
        u = min(1.0, max(0.0, t_local / max(0.01, dur)))
        zoom = 1.0 + 0.055 * u
        bw, bh = self.bg_rich.size
        cw, ch = bw / zoom, bh / zoom
        left, top = (bw - cw) * 0.5, (bh - ch) * 0.5
        base = self.bg_rich.resize(
            (W, H), Image.Resampling.LANCZOS, box=(left, top, left + cw, top + ch)
        ).convert("RGBA")

        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        pulse = 1.0 if is_poster else (0.88 + 0.12 * math.sin(t_local * 2.2))
        gd.ellipse((W // 2 - 580, 140, W // 2 + 580, 760), fill=(*ACCENT, int(40 * pulse)))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=95))
        base = Image.alpha_composite(base, glow)

        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)

        # 1. Larger Centered Oryven Logo + Wordmark (optically centered vertically for clean no-terminal lockup)
        a_logo = 1.0 if is_poster else min(1.0, t_local / 0.38)
        e_logo = 1.0 - (1.0 - a_logo) ** 3
        y_logo = int(206 + (1.0 - e_logo) * 18)

        brand_txt = "Oryven"
        bb0 = d.textbbox((0, 0), brand_txt, font=self.f_brand)
        bw_txt = bb0[2] - bb0[0]
        bh_cap = d.textbbox((0, 0), "H", font=self.f_brand)
        gap = 28
        total_w = 132 + gap + bw_txt
        x_start = int(round((W - total_w) * 0.5))

        logo_cp = self.logo.copy()
        if e_logo < 0.999:
            logo_cp.putalpha(logo_cp.getchannel("A").point(lambda p: int(p * e_logo)))
        ov.alpha_composite(logo_cp, (x_start, y_logo))
        d.rounded_rectangle(
            (x_start - 2, y_logo - 2, x_start + 134, y_logo + 134),
            radius=32,
            outline=(*ACCENT_GOLD, int(190 * e_logo)),
            width=3,
        )
        # Optically center "Oryven" cap-height vertically alongside the 132px emblem
        brand_x = int(round(x_start + 132 + gap - bb0[0]))
        brand_y = int(round(y_logo + 66 - (bh_cap[1] + bh_cap[3]) * 0.5))
        d.text((brand_x + 2, brand_y + 3), brand_txt, font=self.f_brand, fill=(0, 0, 0, int(150 * e_logo)))
        d.text((brand_x, brand_y), brand_txt, font=self.f_brand, fill=(*INK, int(255 * e_logo)))

        # 2. Dominant Headline: "Self-host now"
        a_cta = 1.0 if is_poster else min(1.0, max(0.0, (t_local - 0.14) / 0.42))
        e_cta = 1.0 - (1.0 - a_cta) ** 3
        cta_txt = "Self-host now"
        cb0 = d.textbbox((0, 0), cta_txt, font=self.f_cta)
        cw_txt = cb0[2] - cb0[0]
        cx = int(round((W - cw_txt) * 0.5 - cb0[0]))
        y_cta = int(round(388 + (1.0 - e_cta) * 22))
        d.text((cx + 3, y_cta + 5), cta_txt, font=self.f_cta, fill=(0, 0, 0, int(170 * e_cta)))
        d.text((cx, y_cta), cta_txt, font=self.f_cta, fill=(*INK, int(255 * e_cta)))

        # Crisp amber accent rule clearly BELOW headline bounding box (never touches letters!)
        cb_actual = d.textbbox((cx, y_cta), cta_txt, font=self.f_cta)
        rule_y = cb_actual[3] + 28
        rule_w = int(320 * e_cta)
        if rule_w > 4:
            rx0 = (W - rule_w) // 2
            d.rounded_rectangle(
                (rx0, rule_y, rx0 + rule_w, rule_y + 7),
                radius=4,
                fill=(*ACCENT_GOLD, int(250 * e_cta)),
            )

        # 3. Clean Readable Subline: "Docker-ready. Your data stays yours."
        a_sub = 1.0 if is_poster else min(1.0, max(0.0, (t_local - 0.30) / 0.42))
        e_sub = 1.0 - (1.0 - a_sub) ** 3
        sub_txt = "Docker-ready. Your data stays yours."
        sb0 = d.textbbox((0, 0), sub_txt, font=self.f_sub)
        sw_txt = sb0[2] - sb0[0]
        sx = int(round((W - sw_txt) * 0.5 - sb0[0]))
        y_sub = int(round(rule_y + 42 + (1.0 - e_sub) * 14))
        d.text((sx + 2, y_sub + 3), sub_txt, font=self.f_sub, fill=(0, 0, 0, int(145 * e_sub)))
        d.text((sx, y_sub), sub_txt, font=self.f_sub, fill=(*INK_SUBTLE, int(255 * e_sub)))

        return Image.alpha_composite(base, ov).convert("RGB")


class CaptionRenderer:
    """
    v3 Pixel-Symmetrical High-Contrast TikTok-Style Captions (58px DM Sans ExtraBold, bottom-center ~82.8% height):
      - Exact visual ink measurement via textbbox(..., stroke_width=2) for pixel-perfect horizontal centering
        and symmetrical left/right padding on every phrase (never oversized or shifted!)
      - Optical cap-height vertical centering with symmetrical top/bottom padding so descenders sit neatly
        without pushing the line upward!
      - Active spoken word: 100% SOLID, bright Oryven Gold (#ffcc2a) with crisp dark outline
      - Inactive words: clean readable secondary white (#d6d2cc at ~76% opacity)
    """

    def __init__(self, chunks: list[CaptionChunk]):
        self.chunks = chunks
        self.font = load_font("DMSans-ExtraBold.ttf", 58)
        self.space_w = self.font.getlength(" ")
        # Reference optical cap-height metrics for rock-solid vertical alignment across ALL phrases
        cap_box = self.font.getbbox("H", stroke_width=2)
        self.cap_top = cap_box[1]
        self.cap_bot = cap_box[3]
        self.cap_h = self.cap_bot - self.cap_top
        self.cap_mid = (self.cap_top + self.cap_bot) * 0.5

    def active_chunk(self, t: float) -> CaptionChunk | None:
        for ch in self.chunks:
            if ch.start <= t <= ch.end:
                return ch
        return None

    def composite(self, frame: Image.Image, t: float) -> Image.Image:
        ch = self.active_chunk(t)
        if ch is None:
            return frame

        alpha_in = min(1.0, (t - ch.start) / 0.09)
        alpha_out = min(1.0, (ch.end - t) / 0.11)
        alpha = max(0.0, min(1.0, min(alpha_in, alpha_out)))
        if alpha <= 0.01:
            return frame

        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)

        # Active spoken word index
        active_idx = -1
        for i, w in enumerate(ch.words):
            if w.start - 0.03 <= t <= w.end + 0.06:
                active_idx = i
                break
        if active_idx == -1:
            for i, w in enumerate(ch.words):
                if t >= w.start - 0.03:
                    active_idx = i

        # During the full-height centered iPhone segment (41.0-48.2s), place the caption cleanly
        # OUTSIDE the phone in the lower-left safe zone (2 crisp centered lines, zero overlap with phone/dock!)
        if 41.0 <= t < 48.2:
            # Split into 2 balanced lines: ["Beautiful", "on"] and ["your", "phone", "too."]
            split_at = max(1, len(ch.words) // 2)
            lines = [ch.words[:split_at], ch.words[split_at:]]
            line_gap = 18
            line_h = self.cap_h

            line_layouts = []
            max_line_w = 0.0
            for ln in lines:
                wx_raw = []
                cx = 0.0
                mn_x, mx_x = 1e9, -1e9
                for w in ln:
                    wx_raw.append(cx)
                    wb = d.textbbox((cx, 0), w.text, font=self.font, stroke_width=2)
                    mn_x = min(mn_x, wb[0])
                    mx_x = max(mx_x, wb[2])
                    cx += self.font.getlength(w.text) + self.space_w
                lw = max(1.0, mx_x - mn_x)
                max_line_w = max(max_line_w, lw)
                line_layouts.append((ln, wx_raw, (mn_x + mx_x) * 0.5))

            # Center cleanly in the 714px space to the left of the centered full-height iPhone (x=357)
            box_cx = 357.0
            box_cy = 886.0
            pad_x, pad_y = 34, 26
            total_text_h = line_h * len(lines) + line_gap * (len(lines) - 1)
            pill_w = max_line_w + pad_x * 2
            pill_h = total_text_h + pad_y * 2

            px0 = int(round(box_cx - pill_w * 0.5))
            py0 = int(round(box_cy - pill_h * 0.5))
            px1 = int(round(box_cx + pill_w * 0.5))
            py1 = int(round(box_cy + pill_h * 0.5))

            d.rounded_rectangle(
                (px0, py0, px1, py1),
                radius=22,
                fill=(11, 10, 9, int(232 * alpha)),
                outline=(242, 237, 228, int(46 * alpha)),
                width=2,
            )

            word_global_i = 0
            first_line_cy = box_cy - total_text_h * 0.5 + line_h * 0.5
            for li, (ln, wx_raw, mid_x) in enumerate(line_layouts):
                l_cy = first_line_cy + li * (line_h + line_gap)
                shift_x = box_cx - mid_x
                text_y = l_cy - self.cap_mid
                for wi, w in enumerate(ln):
                    wx = wx_raw[wi] + shift_x
                    is_active = word_global_i == active_idx
                    fill = (*ACCENT_GOLD, int(255 * alpha)) if is_active else (214, 210, 204, int(192 * alpha))
                    stroke_fill = (11, 10, 9, int(255 * alpha)) if is_active else (11, 10, 9, int(220 * alpha))
                    d.text((wx + 2, text_y + 3), w.text, font=self.font, fill=(0, 0, 0, int(185 * alpha)))
                    d.text(
                        (wx, text_y),
                        w.text,
                        font=self.font,
                        fill=fill,
                        stroke_width=2,
                        stroke_fill=stroke_fill,
                    )
                    word_global_i += 1
            return Image.alpha_composite(frame.convert("RGBA"), ov).convert("RGB")

        # Standard desktop/endcard bottom-center single-line symmetrical pill
        word_x_raw: list[float] = []
        cursor_x = 0.0
        min_ink_x = 1e9
        max_ink_x = -1e9
        for i, w in enumerate(ch.words):
            word_x_raw.append(cursor_x)
            wb = d.textbbox((cursor_x, 0), w.text, font=self.font, stroke_width=2)
            min_ink_x = min(min_ink_x, wb[0])
            max_ink_x = max(max_ink_x, wb[2])
            cursor_x += self.font.getlength(w.text) + self.space_w

        ink_w = max(1.0, max_ink_x - min_ink_x)
        ink_mid_x = (min_ink_x + max_ink_x) * 0.5

        center_y = 896
        pad_x = 34
        pad_y = 26
        pill_w = ink_w + pad_x * 2
        pill_h = self.cap_h + pad_y * 2

        px0 = int(round(W * 0.5 - pill_w * 0.5))
        py0 = int(round(center_y - pill_h * 0.5))
        px1 = int(round(W * 0.5 + pill_w * 0.5))
        py1 = int(round(center_y + pill_h * 0.5))

        shift_x = W * 0.5 - ink_mid_x
        text_y = center_y - self.cap_mid

        d.rounded_rectangle(
            (px0, py0, px1, py1),
            radius=20,
            fill=(11, 10, 9, int(232 * alpha)),
            outline=(242, 237, 228, int(46 * alpha)),
            width=2,
        )

        for i, w in enumerate(ch.words):
            wx = word_x_raw[i] + shift_x
            is_active = i == active_idx
            fill = (*ACCENT_GOLD, int(255 * alpha)) if is_active else (214, 210, 204, int(192 * alpha))
            stroke_fill = (11, 10, 9, int(255 * alpha)) if is_active else (11, 10, 9, int(220 * alpha))

            d.text((wx + 2, text_y + 3), w.text, font=self.font, fill=(0, 0, 0, int(185 * alpha)))
            d.text(
                (wx, text_y),
                w.text,
                font=self.font,
                fill=fill,
                stroke_width=2,
                stroke_fill=stroke_fill,
            )

        return Image.alpha_composite(frame.convert("RGBA"), ov).convert("RGB")


def apply_obsidian_dip(frame: Image.Image, factor: float) -> Image.Image:
    """Clean dip to obsidian (#0b0a09) — strictly one sharp UI per frame, zero double exposure."""
    if factor >= 0.999:
        return frame
    arr = np.asarray(frame, dtype=np.float32)
    bg = np.array(BG_OBSIDIAN, dtype=np.float32)
    out = bg + (arr - bg) * factor
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")


def render_video(master_audio: Path, caption_chunks: list[CaptionChunk]) -> tuple[Path, Path]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_mp4 = OUT_DIR / "oryven-showcase-trailer.mp4"
    poster_png = OUT_DIR / "oryven-showcase-poster.png"

    players: dict[str, ScenePlayer] = {}
    for sc in SCENES:
        if sc["kind"] in ("desktop", "mobile"):
            players[sc["id"]] = ScenePlayer(sc["id"], sc["end"] - sc["start"])

    intro = IntroRenderer()
    mobile_comp = MobileCompositor(players["07_mobile"])
    endcard = EndCardRenderer()
    captioner = CaptionRenderer(caption_chunks)

    # Save standalone 1920x1080 poster PNG (identical to End Card without captions!)
    endcard.render_frame(0.0, 5.7, is_poster=True).save(poster_png, optimize=True)
    print(f"[render] Saved standalone poster PNG: {poster_png}")

    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}",
        "-r", str(FPS),
        "-i", "-",
        "-i", str(master_audio),
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-r", str(FPS),
        "-movflags", "+faststart",
        "-c:a", "aac",
        "-b:a", "192k",
        "-ar", "48000",
        "-shortest",
        str(out_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    dip_sec = 0.11  # 7-frame crisp dip to solid obsidian at scene cuts (zero ghosting/double UI!)
    print(f"[render] Rendering {TOTAL_FRAMES} frames ({TOTAL_DURATION:.2f}s @ {FPS}fps)...")
    try:
        for f_idx in range(TOTAL_FRAMES):
            t = f_idx / FPS
            sc = SCENES[-1]
            for cand in SCENES:
                if cand["start"] <= t < cand["end"]:
                    sc = cand
                    break

            t_local = t - sc["start"]
            dur = sc["end"] - sc["start"]
            local_frame = int(round(t_local * FPS))

            if sc["kind"] == "intro":
                frame = intro.render_frame(t_local, dur)
            elif sc["kind"] == "desktop":
                frame = players[sc["id"]].render_desktop_frame(local_frame, t_local)
            elif sc["kind"] == "mobile":
                frame = mobile_comp.render_frame(t_local, dur)
            else:
                frame = endcard.render_frame(t_local, dur)

            # Frame 0 starts bright & recognizable (NO fade from black on intro!)
            dip = 1.0
            if sc["start"] > 0.0 and t_local < dip_sec:
                dip = min(dip, t_local / dip_sec)
            if sc["end"] < TOTAL_DURATION and (dur - t_local) < dip_sec:
                dip = min(dip, (dur - t_local) / dip_sec)
            if (TOTAL_DURATION - t) < 0.30:
                dip = min(dip, (TOTAL_DURATION - t) / 0.30)

            if dip < 0.999:
                frame = apply_obsidian_dip(frame, max(0.0, dip))

            frame = captioner.composite(frame, t)
            proc.stdin.write(frame.tobytes())

            if (f_idx + 1) % 300 == 0 or f_idx == TOTAL_FRAMES - 1:
                pct = ((f_idx + 1) / TOTAL_FRAMES) * 100.0
                print(f"[render] Progress: {f_idx + 1}/{TOTAL_FRAMES} ({pct:.1f}%)", flush=True)
    finally:
        proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg encoding failed with exit code {ret}")

    print(f"[render] Done! Video: {out_mp4} | Poster: {poster_png}")
    return out_mp4, poster_png


def run_qa_extraction(mp4_path: Path) -> None:
    """Extract frames every 0.5s, run ffprobe verification, and generate spaced contact sheets."""
    if QA_DIR.exists():
        shutil.rmtree(QA_DIR)
    QA_DIR.mkdir(parents=True, exist_ok=True)

    probe = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,pix_fmt,sample_rate,channels",
            "-of", "json",
            str(mp4_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    info = json.loads(probe.stdout)
    (OUT_DIR / "ffprobe.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    dur = float(info["format"]["duration"])
    print(f"[qa] ffprobe duration={dur:.3f}s (budget: 45-60s)")
    if not (45.0 <= dur <= 60.0):
        raise RuntimeError(f"Duration {dur:.3f}s violates 45-60s hard limit!")

    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(mp4_path),
            "-vf", "fps=2",
            "-q:v", "2",
            str(QA_DIR / "frame_%03d.jpg"),
        ],
        check=True,
    )
    extracted = sorted(QA_DIR.glob("frame_*.jpg"))
    print(f"[qa] Extracted {len(extracted)} QA frames (every 0.5s) to {QA_DIR}")

    # Spaced contact sheets with dedicated header strip ABOVE each thumbnail (never occludes sidebar/titles!)
    f_ts = load_font("DMSans-Bold.ttf", 20)
    cols, rows = 4, 5
    per_sheet = cols * rows
    tw, th, gap, hdr_h = 472, 266, 10, 28
    cell_h = th + hdr_h
    sheet_w = cols * tw + (cols + 1) * gap
    sheet_h = rows * cell_h + (rows + 1) * gap
    for s_idx in range(0, len(extracted), per_sheet):
        batch = extracted[s_idx : s_idx + per_sheet]
        sheet = Image.new("RGB", (sheet_w, sheet_h), (22, 22, 24))
        sd = ImageDraw.Draw(sheet)
        for i, fp in enumerate(batch):
            im = Image.open(fp).resize((tw, th), Image.Resampling.LANCZOS)
            gx = gap + (i % cols) * (tw + gap)
            gy = gap + (i // cols) * (cell_h + gap)
            t_sec = (s_idx + i) * 0.5
            sd.rectangle((gx, gy, gx + tw, gy + hdr_h), fill=(12, 12, 14))
            sd.text((gx + 10, gy + 3), f"{t_sec:04.1f}s", font=f_ts, fill=ACCENT_GOLD)
            sheet.paste(im, (gx, gy + hdr_h))
        sheet_num = s_idx // per_sheet + 1
        sheet.save(QA_DIR / f"contact_sheet_{sheet_num:02d}.jpg", quality=92)
    print(f"[qa] Generated spaced contact sheets in {QA_DIR}")


def patch_tail_fast(master_audio: Path, caption_chunks: list[CaptionChunk]) -> Path:
    """Fast-patch the clean 51.50s..58.00s tail (no closing caption) onto existing 0..51.50s MP4."""
    out_mp4 = OUT_DIR / "oryven-showcase-trailer.mp4"
    split_sec = 51.50
    split_frame = int(round(split_sec * FPS))
    tmp_dir = WORK_DIR / "tail_patch"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    head_mp4 = tmp_dir / "head.mp4"
    tail_mp4 = tmp_dir / "tail.mp4"
    merged_mp4 = tmp_dir / "merged.mp4"

    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(out_mp4),
            "-t", f"{split_sec:.4f}",
            "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", str(FPS),
            str(head_mp4),
        ],
        check=True,
    )

    stats_player = ScenePlayer("08_stats", 52.30 - 48.20)
    endcard = EndCardRenderer()
    captioner = CaptionRenderer(caption_chunks)
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-vcodec", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", str(FPS),
        str(tail_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    dip_sec = 0.11
    try:
        for f_idx in range(split_frame, TOTAL_FRAMES):
            t = f_idx / FPS
            if t < 52.30:
                t_local = t - 48.20
                dur = 52.30 - 48.20
                frame = stats_player.render_desktop_frame(int(round(t_local * FPS)), t_local)
                dip = 1.0 if (dur - t_local) >= dip_sec else max(0.0, (dur - t_local) / dip_sec)
            else:
                t_local = t - 52.30
                dur = TOTAL_DURATION - 52.30
                frame = endcard.render_frame(t_local, dur)
                dip = 1.0
                if t_local < dip_sec:
                    dip = min(dip, t_local / dip_sec)
                if (TOTAL_DURATION - t) < 0.30:
                    dip = min(dip, (TOTAL_DURATION - t) / 0.30)
            if dip < 0.999:
                frame = apply_obsidian_dip(frame, max(0.0, dip))
            frame = captioner.composite(frame, t)
            proc.stdin.write(frame.tobytes())
    finally:
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError("FFmpeg tail render failed")

    concat_txt = tmp_dir / "concat.txt"
    concat_txt.write_text(f"file '{head_mp4.as_posix()}'\nfile '{tail_mp4.as_posix()}'\n", encoding="utf-8")
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-i", str(master_audio),
            "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-movflags", "+faststart",
            "-shortest",
            str(merged_mp4),
        ],
        check=True,
    )
    shutil.move(str(merged_mp4), str(out_mp4))
    print(f"[render] Patched full 58.00s audio + end card into {out_mp4}")
    return out_mp4


def patch_mobile_fast(master_audio: Path, caption_chunks: list[CaptionChunk]) -> Path:
    """Fast-patch ONLY the mobile segment (41.00s..48.20s) cleanly into the existing 58.00s MP4."""
    out_mp4 = OUT_DIR / "oryven-showcase-trailer.mp4"
    m_start = 41.00
    m_end = 48.20
    f_start = int(round(m_start * FPS))
    f_end = int(round(m_end * FPS))

    tmp_dir = WORK_DIR / "mobile_patch"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    part1 = tmp_dir / "part1.mp4"
    part2 = tmp_dir / "part2_mobile.mp4"
    part3 = tmp_dir / "part3.mp4"
    merged = tmp_dir / "merged.mp4"

    # Extract 0..41.00s and 48.20..58.00s video cleanly with frame-accurate boundaries
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(out_mp4),
            "-t", f"{m_start:.4f}",
            "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", str(FPS),
            str(part1),
        ],
        check=True,
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-ss", f"{m_end:.4f}",
            "-i", str(out_mp4),
            "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", str(FPS),
            str(part3),
        ],
        check=True,
    )

    # Render ONLY the 432 frames of the upgraded full-height realistic iPhone segment
    m_player = ScenePlayer("07_mobile", m_end - m_start)
    mobile_comp = MobileCompositor(m_player)
    captioner = CaptionRenderer(caption_chunks)

    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-vcodec", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", str(FPS),
        str(part2),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    dip_sec = 0.11
    dur = m_end - m_start
    try:
        for f_idx in range(f_start, f_end):
            t = f_idx / FPS
            t_local = t - m_start
            frame = mobile_comp.render_frame(t_local, dur)
            dip = 1.0
            if t_local < dip_sec:
                dip = min(dip, t_local / dip_sec)
            if (dur - t_local) < dip_sec:
                dip = min(dip, (dur - t_local) / dip_sec)
            if dip < 0.999:
                frame = apply_obsidian_dip(frame, max(0.0, dip))
            frame = captioner.composite(frame, t)
            proc.stdin.write(frame.tobytes())
    finally:
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError("FFmpeg mobile patch failed")

    concat_txt = tmp_dir / "concat.txt"
    concat_txt.write_text(
        f"file '{part1.as_posix()}'\nfile '{part2.as_posix()}'\nfile '{part3.as_posix()}'\n",
        encoding="utf-8",
    )
    # Single continuous H.264 High@4.2 re-encode with clean 2s GOP so iOS/Android hardware players never stutter!
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-i", str(master_audio),
            "-c:v", "libx264",
            "-profile:v", "high",
            "-level:v", "4.2",
            "-preset", "fast",
            "-crf", "17",
            "-g", "120",
            "-pix_fmt", "yuv420p",
            "-r", str(FPS),
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-movflags", "+faststart",
            "-shortest",
            str(merged),
        ],
        check=True,
    )
    shutil.move(str(merged), str(out_mp4))
    print(f"[render] Patched full-height iPhone mobile segment into {out_mp4}")
    return out_mp4


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    master_audio, caption_chunks = build_audio_and_captions()
    write_srt(caption_chunks, OUT_DIR / "oryven-showcase-trailer.srt")
    if "--patch-mobile" in sys.argv:
        out_mp4 = patch_mobile_fast(master_audio, caption_chunks)
    elif "--patch-tail" in sys.argv:
        out_mp4 = patch_tail_fast(master_audio, caption_chunks)
    else:
        out_mp4, _ = render_video(master_audio, caption_chunks)
    run_qa_extraction(out_mp4)


if __name__ == "__main__":
    main()
