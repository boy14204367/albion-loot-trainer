# -*- coding: utf-8 -*-
"""
生成《吸血鬼爬行者 Vampire Crawlers》风格暗黑哥特爆箱 / 连击评级立体声 WAV (48kHz)
特点：重击宝箱低频 Sub-Kick + 非谐波物理金属刀锋 + 加速宝石金币连击瀑布 + 失真强力和弦 & 低音管风琴 + 地牢立体声混响
"""

from __future__ import annotations

import wave
from pathlib import Path
import numpy as np

SR = 48000
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "audio"


def make_buf(sec: float) -> np.ndarray:
    return np.zeros((2, int(SR * sec)), dtype=np.float64)


def one_pole_lp(sig: np.ndarray, cutoff_hz: float) -> np.ndarray:
    rc = 1.0 / (2.0 * np.pi * cutoff_hz)
    dt = 1.0 / SR
    a = dt / (rc + dt)
    out = np.empty_like(sig)
    y = 0.0
    for i in range(len(sig)):
        y += a * (sig[i] - y)
        out[i] = y
    return out


def one_pole_hp(sig: np.ndarray, cutoff_hz: float) -> np.ndarray:
    return sig - one_pole_lp(sig, cutoff_hz)


def add_mono(buf: np.ndarray, t0: float, sig: np.ndarray, pan: float = 0.0, amp: float = 1.0) -> None:
    s0 = max(0, int(t0 * SR))
    n = min(len(sig), buf.shape[1] - s0)
    if n <= 0:
        return
    p = max(-1.0, min(1.0, pan))
    gL = np.sqrt(0.5 * (1.0 - p)) * amp
    gR = np.sqrt(0.5 * (1.0 + p)) * amp
    buf[0, s0 : s0 + n] += sig[:n] * gL
    buf[1, s0 : s0 + n] += sig[:n] * gR


def tight_punch_kick(
    buf: np.ndarray,
    t0: float,
    freq_hi: float = 195.0,
    freq_lo: float = 64.0,
    dur: float = 0.13,
    amp: float = 0.34,
    pan: float = 0.0,
) -> None:
    """轻巧紧致的点缀底鼓（64Hz 短收尾，给节奏加弹性但不沉重咚耳）"""
    t = np.arange(int(SR * dur)) / SR
    f = freq_lo + (freq_hi - freq_lo) * np.exp(-t / 0.014)
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    sig = np.sin(ph) * np.exp(-t / 0.042)
    raw = np.tanh(1.35 * sig) * np.minimum(1.0, t / 0.0012)
    add_mono(buf, t0, raw, pan=pan, amp=amp)


def latch_snap(
    buf: np.ndarray,
    t0: float,
    click_hz: float = 1850.0,
    dur: float = 0.055,
    amp: float = 0.42,
    pan: float = 0.0,
    rng: np.random.Generator | None = None,
) -> None:
    """清脆老虎机滚轮锁扣/金属卡榫声（彻底移除咚咚低频正弦扫频）"""
    if rng is None:
        rng = np.random.default_rng(7)
    t = np.arange(int(SR * dur)) / SR
    # 短促高频瞬态木铁卡嗒声（> 380 Hz 高通，绝无沉闷咚声）
    snap_noise = rng.standard_normal(len(t))
    snap = one_pole_lp(one_pole_hp(snap_noise, 680.0), 6200.0) * np.exp(-t / 0.0055)
    # 极短机械棘轮清脆金属泛音
    pin = (
        np.sin(2.0 * np.pi * click_hz * t) * 0.55
        + np.sin(2.0 * np.pi * (click_hz * 1.62) * t + 0.5) * 0.35
    ) * np.exp(-t / 0.011)
    raw = np.tanh(1.15 * (snap * 0.95 + pin * 0.65))
    fade = np.minimum(1.0, t / 0.0005)
    add_mono(buf, t0, raw * fade, pan=pan, amp=amp)


def modal_blade(
    buf: np.ndarray,
    t0: float,
    base_hz: float = 640.0,
    dur: float = 0.52,
    pan: float = 0.0,
    amp: float = 0.55,
    bright: float = 1.0,
    rng: np.random.Generator | None = None,
) -> None:
    """非谐波钢板/利刃模态共振 + 刀光扫频"""
    if rng is None:
        rng = np.random.default_rng(19)
    t = np.arange(int(SR * dur)) / SR
    ratios = [1.0, 1.593, 2.135, 2.295, 2.917, 3.598, 4.24, 5.08, 6.17, 7.31]
    sigL = np.zeros_like(t)
    sigR = np.zeros_like(t)
    for k, r in enumerate(ratios):
        freq = base_hz * r
        if freq > 15500:
            continue
        decay = dur * (0.55 / (1.0 + 0.42 * k))
        env = np.exp(-t / decay) * (1.0 / (1.0 + 0.35 * k)) * (bright if k > 2 else 1.0)
        sigL += np.sin(2.0 * np.pi * freq * t + k * 0.41) * env
        sigR += np.sin(2.0 * np.pi * (freq * 1.0035) * t + k * 0.67) * env

    # 利刃摩擦空气扫频
    shimmer_len = min(len(t), int(SR * 0.24))
    ts = t[:shimmer_len]
    noise = rng.standard_normal(shimmer_len)
    f_sweep = 1400.0 + 4200.0 * (1.0 - np.exp(-ts / 0.06))
    blade_noise = one_pole_hp(noise, 1300.0) * np.exp(-ts / 0.075) * np.sin(2.0 * np.pi * np.cumsum(f_sweep) / SR) * 0.22
    sigL[:shimmer_len] += blade_noise * 0.42
    sigR[:shimmer_len] += blade_noise * 0.38

    fade = np.minimum(1.0, t / 0.0018) * (1.0 - np.clip((t - (dur - 0.04)) / 0.04, 0.0, 1.0))
    s0 = max(0, int(t0 * SR))
    n = min(len(t), buf.shape[1] - s0)
    if n > 0:
        p = max(-1.0, min(1.0, pan))
        gL = np.sqrt(0.5 * (1.0 - p)) * amp * 0.45
        gR = np.sqrt(0.5 * (1.0 + p)) * amp * 0.45
        buf[0, s0 : s0 + n] += (sigL[:n] * fade[:n]) * gL
        buf[1, s0 : s0 + n] += (sigR[:n] * fade[:n]) * gR


def gem_coin_ping(buf: np.ndarray, t0: float, freq: float, pan: float, amp: float = 0.34) -> None:
    """高脆银币/老虎机金币清脆碰撞晶粒 + 轻回弹"""
    dur = 0.24
    t = np.arange(int(SR * dur)) / SR
    ratios = [1.0, 1.506, 2.34, 3.12, 4.28]
    sig = np.zeros_like(t)
    for idx, r in enumerate(ratios):
        f = freq * r
        if f > 17500:
            continue
        decay = 0.11 / (1.0 + 0.48 * idx)
        sig += np.sin(2.0 * np.pi * f * t + idx * 0.7) * np.exp(-t / decay) / (1.0 + 0.48 * idx)
    # 轻微二次金属弹跳模拟多枚银币相互碰撞
    bounce_t = 0.016
    b_idx = int(bounce_t * SR)
    if b_idx < len(t):
        tb = t[:-b_idx]
        sig[b_idx:] += 0.42 * np.sin(2.0 * np.pi * (freq * 1.189) * tb) * np.exp(-tb / 0.075)
    fade = np.minimum(1.0, t / 0.0006)
    add_mono(buf, t0, np.tanh(1.25 * sig) * fade, pan=pan, amp=amp)


def casino_bell_chime(buf: np.ndarray, t0: float, freq: float, dur: float = 0.75, pan: float = 0.0, amp: float = 0.36) -> None:
    """老虎机/大奖金属钟铃（真实管钟物理模态比，清亮通透但不卡通）"""
    t = np.arange(int(SR * dur)) / SR
    ratios = [1.0, 2.0, 2.756, 4.07, 5.404]
    weights = [1.0, 0.58, 0.34, 0.22, 0.14]
    sigL = np.zeros_like(t)
    sigR = np.zeros_like(t)
    for r, w in zip(ratios, weights):
        f = freq * r
        if f > 17500:
            continue
        decay = dur * (0.62 / (1.0 + 0.32 * r))
        env = np.exp(-t / decay) * w
        sigL += np.sin(2.0 * np.pi * f * t) * env
        sigR += np.sin(2.0 * np.pi * (f * 1.0022) * t + 0.35) * env
    fade = np.minimum(1.0, t / 0.0012) * (1.0 - np.clip((t - (dur - 0.05)) / 0.05, 0.0, 1.0))
    s0 = max(0, int(t0 * SR))
    n = min(len(t), buf.shape[1] - s0)
    if n > 0:
        p = max(-1.0, min(1.0, pan))
        buf[0, s0 : s0 + n] += sigL[:n] * fade[:n] * np.sqrt(0.5 * (1.0 - p)) * amp * 0.65
        buf[1, s0 : s0 + n] += sigR[:n] * fade[:n] * np.sqrt(0.5 * (1.0 + p)) * amp * 0.65


def power_chord_organ(
    buf: np.ndarray,
    t0: float,
    dur: float,
    root_hz: float,
    drive: float = 2.7,
    amp: float = 0.52,
    organ_mix: float = 0.48,
    bass_mix: float = 0.38,
) -> None:
    """亮通五度强力和弦 + 泛音管风琴 + 平滑铺底低音音色（零咚咚鼓点起拍）"""
    t = np.arange(int(SR * dur)) / SR
    # Root, 5th, Octave, 5th+Oct
    ratios = [1.0, 1.4983, 2.0, 2.9966]
    gtrL = np.zeros_like(t)
    gtrR = np.zeros_like(t)
    for i, r in enumerate(ratios):
        fL = root_hz * r * (1.0 - 0.0022 * (i + 1))
        fR = root_hz * r * (1.0 + 0.0025 * (i + 1))
        w = 1.0 / (1.0 + 0.25 * i)
        for h in (1, 2, 3, 4):
            gtrL += (w / h) * np.sin(2.0 * np.pi * fL * h * t)
            gtrR += (w / h) * np.sin(2.0 * np.pi * fR * h * t + 0.3)

    satL = one_pole_hp(one_pole_lp(np.tanh(drive * gtrL + 0.12 * gtrL * gtrL), 6400.0), 95.0)
    satR = one_pole_hp(one_pole_lp(np.tanh(drive * gtrR + 0.12 * gtrR * gtrR), 6400.0), 95.0)

    org = (
        0.52 * np.sin(2.0 * np.pi * root_hz * t)
        + 0.42 * np.sin(2.0 * np.pi * (root_hz * 1.4983) * t)
        + 0.36 * np.sin(2.0 * np.pi * (root_hz * 2.0) * t)
        + 0.22 * np.sin(2.0 * np.pi * (root_hz * 2.9966) * t)
    )
    org = one_pole_lp(np.tanh(1.1 * org), 4800.0)

    # 饱满平滑的固定音高贝斯/低音管弦音色（38ms 缓起，完全避免咚咚敲击感）
    sub_f = root_hz * 0.5
    bass_raw = (
        0.78 * np.sin(2.0 * np.pi * sub_f * t)
        + 0.42 * np.sin(2.0 * np.pi * (sub_f * 2.0) * t)
        + 0.18 * np.sin(2.0 * np.pi * (sub_f * 3.0) * t)
    )
    bass = one_pole_lp(np.tanh(1.45 * bass_raw), 460.0)
    bass_attack = np.minimum(1.0, t / 0.038)
    bass_decay = np.exp(-t / (dur * 0.52)) * (1.0 - np.clip((t - (dur - 0.09)) / 0.09, 0.0, 1.0))

    attack = np.minimum(1.0, t / 0.022)
    decay = np.exp(-t / (dur * 0.44)) * (1.0 - np.clip((t - (dur - 0.08)) / 0.08, 0.0, 1.0))
    env = attack * decay

    s0 = max(0, int(t0 * SR))
    n = min(len(t), buf.shape[1] - s0)
    if n > 0:
        b_sig = bass[:n] * bass_attack[:n] * bass_decay[:n] * bass_mix * amp
        buf[0, s0 : s0 + n] += (satL[:n] * 0.42 + org[:n] * (organ_mix * 0.62)) * env[:n] * amp + b_sig
        buf[1, s0 : s0 + n] += (satR[:n] * 0.42 + org[:n] * (organ_mix * 0.62)) * env[:n] * amp + b_sig


def dark_riser(buf: np.ndarray, t0: float, dur: float, f0: float, f1: float, amp: float = 0.4, rng=None) -> None:
    if rng is None:
        rng = np.random.default_rng(91)
    t = np.arange(int(SR * dur)) / SR
    progress = t / max(0.01, dur)
    f = f0 * ((f1 / f0) ** (progress ** 1.35))
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    osc = np.tanh(2.2 * (np.sin(ph) + 0.5 * np.sin(2.0 * ph) + 0.25 * rng.standard_normal(len(t)) * progress))
    osc = one_pole_lp(osc, 3800.0)
    env = (progress ** 1.7) * (1.0 - np.clip((t - (dur - 0.01)) / 0.01, 0.0, 1.0))
    add_mono(buf, t0, osc * env, pan=0.0, amp=amp)


def apply_dungeon_reverb(buf: np.ndarray, wet: float = 0.28) -> np.ndarray:
    taps_ms_L = [(11, 0.42), (23, 0.30), (41, 0.22), (67, 0.16), (103, 0.11), (157, 0.07)]
    taps_ms_R = [(14, 0.40), (29, 0.29), (47, 0.21), (73, 0.15), (113, 0.10), (167, 0.06)]
    revL = np.zeros_like(buf[0])
    revR = np.zeros_like(buf[1])
    for ms, g in taps_ms_L:
        d = int(ms * SR / 1000)
        if d < buf.shape[1]:
            revL[d:] += buf[1, :-d] * g * 0.6 + buf[0, :-d] * g * 0.4
    for ms, g in taps_ms_R:
        d = int(ms * SR / 1000)
        if d < buf.shape[1]:
            revR[d:] += buf[0, :-d] * g * 0.6 + buf[1, :-d] * g * 0.4
    revL = one_pole_lp(one_pole_hp(revL, 210.0), 7800.0)
    revR = one_pole_lp(one_pole_hp(revR, 210.0), 7800.0)
    out = buf.copy()
    out[0] += revL * wet
    out[1] += revR * wet
    return out


def master_and_save(buf: np.ndarray, path: Path) -> None:
    buf = apply_dungeon_reverb(buf, wet=0.26)
    # Soft analog limiter
    buf = np.tanh(buf * 0.92) / np.tanh(0.92)
    peak = float(np.max(np.abs(buf)))
    if peak > 1e-6:
        buf *= 0.891 / peak  # -1.0 dBFS

    # Final 18ms smooth tail fade-out to avoid click
    tail_n = min(buf.shape[1], int(SR * 0.02))
    buf[:, -tail_n:] *= np.linspace(1.0, 0.0, tail_n)

    pcm = np.clip(np.round(buf.T * 32767.0), -32768, 32767).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

    rms = float(np.sqrt(np.mean(buf ** 2)))
    peak_db = 20.0 * np.log10(float(np.max(np.abs(buf))) + 1e-9)
    rms_db = 20.0 * np.log10(rms + 1e-9)
    print(f"[GradeAudio] {path.name:16s} | {buf.shape[1]/SR:.2f}s | peak={peak_db:5.2f} dBFS | rms={rms_db:6.2f} dBFS | {path.stat().st_size:,} B")


def build_s(rng: np.random.Generator) -> np.ndarray:
    buf = make_buf(0.52)
    # 1 声定音（紧凑版）：轻巧底鼓 + 卡榫 + 刀锋 + 单和弦 + 钟铃 + 2枚银币
    tight_punch_kick(buf, 0.0, freq_hi=195, freq_lo=68, amp=0.30)
    latch_snap(buf, 0.0, click_hz=1800.0, amp=0.45, rng=rng)
    modal_blade(buf, 0.003, base_hz=587.33, dur=0.40, pan=-0.12, amp=0.68, bright=1.28, rng=rng)
    power_chord_organ(buf, 0.008, dur=0.44, root_hz=220.0, drive=2.0, amp=0.40, organ_mix=0.28, bass_mix=0.34)
    casino_bell_chime(buf, 0.018, 1174.66, dur=0.44, pan=0.0, amp=0.40)
    gem_coin_ping(buf, 0.045, 2637.02, pan=0.38, amp=0.44)
    gem_coin_ping(buf, 0.085, 3322.44, pan=-0.32, amp=0.42)
    return buf


def build_ss(variant: int, rng: np.random.Generator) -> np.ndarray:
    buf = make_buf(0.80)
    presets = [
        # v0: 紧凑两连升 (G -> C)
        {"roots": [196.00, 261.63], "blade": [659.25, 987.77], "bell": [1174.66, 1760.0], "gems": [2637, 3322, 3951, 4699, 5274], "step": 0.098, "drive": 2.15},
        # v1: 沉稳两连跳 (G# -> C#)
        {"roots": [207.65, 277.18], "blade": [622.25, 932.33], "bell": [1244.51, 1864.66], "gems": [2794, 3520, 4186, 4978, 5588], "step": 0.108, "drive": 2.35},
        # v2: 疾速两连爆 (A -> D)
        {"roots": [220.00, 293.66], "blade": [739.99, 1108.73], "bell": [1318.51, 1975.53], "gems": [2960, 3729, 4435, 5274, 5920], "step": 0.088, "drive": 2.25},
    ]
    p = presets[variant]
    t1, t2 = 0.0, p["step"]

    # 第 1 声：短促起手
    tight_punch_kick(buf, t1, freq_hi=185, freq_lo=68, amp=0.28, pan=-0.1)
    latch_snap(buf, t1, click_hz=1720.0, amp=0.44, pan=-0.22, rng=rng)
    modal_blade(buf, t1 + 0.002, base_hz=p["blade"][0], dur=0.18, pan=-0.35, amp=0.58, bright=1.24, rng=rng)
    power_chord_organ(buf, t1 + 0.003, dur=max(0.072, p["step"] - 0.012), root_hz=p["roots"][0], drive=p["drive"], amp=0.38, organ_mix=0.26, bass_mix=0.30)
    casino_bell_chime(buf, t1 + 0.008, p["bell"][0], dur=0.20, pan=-0.22, amp=0.30)

    # 第 2 声：紧接拉高爆亮收尾
    tight_punch_kick(buf, t2, freq_hi=202, freq_lo=62, amp=0.36, pan=0.1)
    latch_snap(buf, t2, click_hz=2220.0, amp=0.52, pan=0.22, rng=rng)
    modal_blade(buf, t2 + 0.002, base_hz=p["blade"][1], dur=0.52, pan=0.32, amp=0.72, bright=1.38, rng=rng)
    power_chord_organ(buf, t2 + 0.005, dur=0.60, root_hz=p["roots"][1], drive=p["drive"] + 0.2, amp=0.50, organ_mix=0.34, bass_mix=0.44)
    casino_bell_chime(buf, t2 + 0.010, p["bell"][1], dur=0.56, pan=0.18, amp=0.46)

    for i, gf in enumerate(p["gems"]):
        pan = -0.58 if i % 2 == 0 else 0.58
        gem_coin_ping(buf, t2 + 0.025 + i * 0.042, gf, pan=pan, amp=0.42 + 0.02 * i)
    return buf


def build_sss(variant: int, rng: np.random.Generator) -> np.ndarray:
    buf = make_buf(1.18)
    presets = [
        # v0: 紧凑三连冲顶 (F -> G# -> C)
        {"riser": (220, 740), "roots": [174.61, 207.65, 261.63], "blades": [659.25, 880.0, 1318.51], "bells": [1174.66, 1567.98, 2349.32], "step": 0.084, "gem_base": 2637.02, "drive": 2.35},
        # v1: 狂猎紧促三连 (G -> A -> D)
        {"riser": (245, 820), "roots": [196.00, 220.00, 293.66], "blades": [739.99, 987.77, 1479.98], "bells": [1318.51, 1760.00, 2637.02], "step": 0.092, "gem_base": 2959.96, "drive": 2.50},
        # v2: 极速贴脸三响 (G# -> B -> D#)
        {"riser": (275, 920), "roots": [207.65, 246.94, 311.13], "blades": [830.61, 1108.73, 1661.22], "bells": [1479.98, 1975.53, 2959.96], "step": 0.076, "gem_base": 3135.96, "drive": 2.45},
    ]
    p = presets[variant]

    dark_riser(buf, 0.0, 0.036, p["riser"][0], p["riser"][1], amp=0.18, rng=rng)
    t1 = 0.030
    t2 = t1 + p["step"]
    t3 = t2 + p["step"] * 1.10
    hits = [t1, t2, t3]

    for idx, th in enumerate(hits):
        is_last = idx == 2
        tight_punch_kick(buf, th, freq_hi=188 + idx * 12, freq_lo=66 - idx * 3, amp=0.26 + idx * 0.06, pan=(idx - 1) * 0.15)
        latch_snap(buf, th, click_hz=1700.0 + idx * 440.0, amp=0.44 + idx * 0.06, pan=(idx - 1) * 0.32, rng=rng)
        modal_blade(
            buf,
            th + 0.002,
            base_hz=p["blades"][idx],
            dur=0.16 if not is_last else 0.64,
            pan=(idx - 1) * 0.40,
            amp=0.58 + idx * 0.10,
            bright=1.24 + idx * 0.10,
            rng=rng,
        )
        chord_dur = 0.068 if idx == 0 else (0.076 if idx == 1 else 0.84)
        power_chord_organ(
            buf,
            th + 0.003,
            dur=chord_dur,
            root_hz=p["roots"][idx],
            drive=p["drive"] + idx * 0.15,
            amp=0.38 + idx * 0.08,
            organ_mix=0.26 + idx * 0.05,
            bass_mix=0.30 + idx * 0.10,
        )
        casino_bell_chime(
            buf,
            th + 0.008,
            p["bells"][idx],
            dur=0.20 if not is_last else 0.72,
            pan=(idx - 1) * 0.28,
            amp=0.32 + idx * 0.10,
        )

    # 第 3 声引爆 11 颗紧凑高速银币瀑布（刚好收敛在 1.0s 窗口内）
    ratios = [1.0, 1.122, 1.26, 1.414, 1.498, 1.682, 1.888, 2.0, 2.245, 2.52, 2.997]
    t_gem = t3 + 0.020
    for i, r in enumerate(ratios):
        pan = (-0.78 if i % 2 == 0 else 0.78) * (0.62 + 0.38 * (i / len(ratios)))
        gem_coin_ping(buf, t_gem, p["gem_base"] * r, pan=pan, amp=0.45 + 0.02 * i)
        t_gem += max(0.023, 0.043 - i * 0.002)
    return buf


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(20261220)
    master_and_save(build_s(rng), OUT_DIR / "grade_s.wav")
    for v in (0, 1, 2):
        master_and_save(build_ss(v, rng), OUT_DIR / f"grade_ss_{v}.wav")
    for v in (0, 1, 2):
        master_and_save(build_sss(v, rng), OUT_DIR / f"grade_sss_{v}.wav")


if __name__ == "__main__":
    main()
