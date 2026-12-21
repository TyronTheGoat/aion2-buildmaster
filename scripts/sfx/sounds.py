import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from engine import *

def hz(n):  # note name -> Hz, e.g. "D4", "F#5"
    names = {"C": -9, "C#": -8, "D": -7, "D#": -6, "E": -5, "F": -4, "F#": -3, "G": -2, "G#": -1, "A": 0, "A#": 1, "B": 2}
    return 440 * 2 ** ((names[n[:-1]] + 12 * (int(n[-1]) - 4)) / 12)


def whoosh(d, f_from, f_to, pan_from=-0.6, pan_to=0.6, bw=1.4, attack=0.4, seed=None, tilt=0.0):
    t = tt(d)
    k = t / d
    nz = noise_band(d, lambda s: f_from * (f_to / f_from) ** np.clip(s / d, 0, 1), bw, seed=seed, tilt=tilt)
    e = np.sin(np.pi * np.clip(k, 0, 1) ** attack) ** 2
    return pan(nz * e, pan_from + (pan_to - pan_from) * k)


def gliss(notes, start_gap, d_each=2.0, amp=0.5, decay=1.8, spread=0.7, accel=0.85):
    """Harp glissando: notes spaced start_gap apart (accelerating), panned across."""
    out = buf(len(notes) * start_gap + d_each)
    at, gap = 0.0, start_gap
    for i, n in enumerate(notes):
        p = -spread + 2 * spread * i / max(1, len(notes) - 1)
        add(out, pan(harp(hz(n), d_each, amp * (0.75 + 0.25 * i / len(notes)), decay=decay), p), at)
        at += gap
        gap *= accel
    return out


def dust(d, count, notes, amp=0.1, spread=0.9, decay=0.6, density_curve=1.5, seed=0):
    """Magic dust: many tiny crystal grains, denser at the start, random pitches from `notes`."""
    r = np.random.default_rng(seed)
    out = buf(d + decay * 1.2)
    for _ in range(count):
        at = d * r.random() ** density_curve
        n = notes[r.integers(len(notes))]
        g = crystal(hz(n) * (2 if r.random() < 0.3 else 1), decay * 1.2, amp * r.uniform(0.3, 1.0), decay=decay * r.uniform(0.6, 1.2))
        add(out, pan(g, r.uniform(-spread, spread)), at)
    return out


def reverse_swell(dry, length, **rv):
    """Reverb of `dry`, wet only, reversed: a tail that sucks in and ends right at `length`."""
    w = reverb(dry, wet=1.0, dry=0.0, **rv)[:, ::-1]
    # keep the last part (the loudest end) of the reversed tail
    w = w[:, -n_of(length) - n_of(0.002):]
    w = w[:, :n_of(length)]
    w *= (np.linspace(0, 1, w.shape[1]) ** 1.5)[None, :]
    return w


# ---------------- the sounds ----------------

def portal():
    """Open a character: a magic gate opens. Light is drawn in, boom, choir and crystal light, big hall."""
    D = 3.6
    hit = 0.34
    x = buf(D)
    # 1 gathering: the gate's light chord, reversed out of its own reverb, plus rising air
    seed_chord = buf(0.8)
    for i, n in enumerate(["D5", "A5", "E6", "A6"]):
        add(seed_chord, pan(crystal(hz(n), 0.8, 0.5), (i - 1.5) * 0.4))
    add(x, reverse_swell(seed_chord, hit + 0.02, rt_low=2.2, rt_high=1.4) * 2.4)
    add(x, whoosh(hit + 0.06, 250, 4000, -0.3, 0.3, bw=1.6, attack=0.25, seed=1) * np.linspace(0.1, 1, n_of(hit + 0.06)) ** 2 * 1.1)
    # 2 impact: sub boom + soft low thump body
    add(x, sub(1.9, 72, 36, decay=1.5, amp=1.2), hit)
    add(x, pan(lowpass(noise_band(0.3, lambda t: np.full_like(t, 110), 2.0, seed=3), 380) * env_exp(0.3, 0.003, 0.26) * 2.2, 0), hit)
    # 3 the gate: low choir swells and breathes out, a higher choir above
    add(x, choir([hz("D2"), hz("A2"), hz("D3")], 2.5, "o", voices=5, attack=0.16, release=1.7, amp=1.0), hit - 0.04)
    add(x, choir([hz("A3"), hz("D4"), hz("F#4")], 2.4, "a", voices=4, attack=0.22, release=1.6, amp=0.45, breath=0.05), hit)
    add(x, choir([hz("A4"), hz("E5")], 2.2, "u", voices=4, attack=0.4, release=1.4, amp=0.28, breath=0.03), hit + 0.1)
    # 4 light: crystal chord with beating shimmer, rising harp run, magic dust
    for i, (n, a) in enumerate([("D5", 0.5), ("A5", 0.42), ("E6", 0.32), ("F#6", 0.26), ("A6", 0.2), ("C#7", 0.12)]):
        add(x, pan(crystal(hz(n), 2.8, a, decay=2.6), [-0.5, 0.5, -0.25, 0.25, -0.7, 0.7][i]), hit + 0.012 * i)
    add(x, gliss(["D4", "E4", "F#4", "G#4", "A4", "B4", "C#5", "D5", "E5", "F#5", "A5", "D6"], 0.04, amp=0.2, decay=1.5), hit + 0.06)
    add(x, dust(1.4, 40, ["D6", "E6", "F#6", "A6", "B6"], amp=0.07, seed=2), hit + 0.08)
    # 5 release: wide outward air, a high airy shimmer that fades
    add(x, whoosh(1.4, 4000, 900, 0.0, 0.0, bw=2.2, attack=0.15, seed=4) * 0.4, hit)
    add(x, whoosh(2.2, 7000, 9000, -0.8, 0.8, bw=0.8, attack=0.3, seed=9) * 0.12, hit)
    return master(reverb(x, wet=0.55, rt_low=3.4, rt_high=1.3, predelay=0.025), lufs=-17)


def gear():
    """Equipment: a noble blade is drawn and rings like silver, armour settles with weight."""
    D = 2.0
    x = buf(D)
    # unsheath: noise scraping along the blade, coloured by the blade's own resonances
    from scipy.signal import fftconvolve
    scr = whoosh(0.22, 1800, 7000, -0.2, 0.25, bw=1.4, attack=0.75, seed=5)
    res = metal(hz("D6"), 0.25, 1.0, decay=0.25) + metal(hz("A6") * 1.01, 0.25, 0.7, decay=0.2)
    scr = np.vstack([fftconvolve(c, res)[:scr.shape[1]] for c in scr])
    scr /= np.max(np.abs(scr)) + 1e-9
    add(x, scr * 0.35)
    # silver ring (two blades, slightly apart) at the end of the scrape
    add(x, pan(metal(hz("D5") * 1.002, 1.9, 0.55, decay=1.6), -0.25), 0.17)
    add(x, pan(metal(hz("A5"), 1.6, 0.32, decay=1.2), 0.3), 0.175)
    add(x, pan(crystal(hz("D6"), 1.6, 0.25, decay=1.4), 0.0), 0.18)
    # weight: low warm tone + soft thump
    add(x, pan(harp(hz("D2"), 1.4, 0.8, decay=1.2, pluck=0.4, bright=0.6), 0), 0.17)
    add(x, sub(0.6, 90, 60, decay=0.35, amp=0.55), 0.17)
    return master(reverb(x, wet=0.38, rt_low=2.0, rt_high=0.7, predelay=0.015), lufs=-20)


def arcana():
    """Arcana: a card of light slides out; a glass arpeggio and a quiet high choir."""
    D = 2.2
    x = buf(D)
    add(x, whoosh(0.26, 900, 5500, -0.7, 0.6, bw=1.2, attack=0.5, seed=6) * 0.65)
    for i, n in enumerate(["A5", "D6", "E6", "A6", "D7"]):
        add(x, pan(crystal(hz(n), 1.8, 0.5 - 0.06 * i, decay=1.7), -0.6 + 0.3 * i), 0.16 + 0.05 * i + 0.004 * i * i)
    add(x, choir([hz("D5"), hz("A5")], 1.4, "u", voices=4, attack=0.25, release=0.9, amp=0.35, breath=0.03), 0.12)
    add(x, sub(0.8, 110, 72, decay=0.6, amp=0.22, drive=1.0), 0.16)
    add(x, dust(0.7, 16, ["A6", "D7", "E7"], amp=0.05, seed=12), 0.2)
    return master(reverb(x, wet=0.6, rt_low=2.8, rt_high=1.3, predelay=0.03), lufs=-20.5)


def guide():
    """Class guide: an old tome opens: soft heavy cover, a few pages, a warm low voice and a deep bell."""
    D = 2.2
    x = buf(D)
    add(x, pan(lowpass(noise_band(0.3, lambda t: np.full_like(t, 180), 2.2, seed=8), 600) * env_exp(0.3, 0.012, 0.28) * 1.6, 0))
    add(x, sub(0.5, 85, 60, decay=0.35, amp=0.45))
    for i in range(4):
        p = noise_band(0.07, lambda t: np.full_like(t, 3200), 1.6, seed=20 + i) * env_exp(0.07, 0.006, 0.06)
        add(x, pan(p * 0.35, -0.4 + 0.25 * i), 0.08 + 0.045 * i)
    add(x, choir([hz("D3"), hz("A3"), hz("F#4")], 1.6, "o", voices=4, attack=0.12, release=1.1, amp=0.75), 0.03)
    add(x, pan(bell(hz("D4"), 2.0, 0.32, decay=2.0, bright=0.7), 0.1), 0.05)
    return master(reverb(x, wet=0.42, rt_low=2.4, rt_high=0.8), lufs=-21)


def planner():
    """Skill planner: three runes ignite one after another (stacked fifths), power rises."""
    D = 2.2
    x = buf(D)
    for i, (n, at) in enumerate([("D4", 0.0), ("A4", 0.13), ("E5", 0.26)]):
        glow = noise_band(0.32, lambda t, f=hz(n): f * 2 * (1 + 2 * t), 0.7, seed=30 + i) * env_ar(0.32, 0.05, 0.25)
        add(x, pan(glow * 0.35, -0.4 + 0.4 * i), at)
        add(x, pan(crystal(hz(n), 1.6, 0.55, decay=1.3), -0.4 + 0.4 * i), at + 0.02)
        add(x, pan(bell(hz(n) / 2, 1.2, 0.18, decay=1.0, bright=0.5), -0.4 + 0.4 * i), at + 0.02)
    add(x, choir([hz("D4"), hz("A4"), hz("E5")], 1.2, "a", voices=3, attack=0.3, release=0.8, amp=0.3, breath=0.02), 0.22)
    add(x, sub(1.0, 55, 73, decay=0.8, amp=0.3, drive=1.0), 0.24)
    return master(reverb(x, wet=0.45, rt_low=2.6, rt_high=1.0), lufs=-20.5)


def chars():
    """Character selection: a large temple bell far away with a low humming choir."""
    D = 3.2
    x = buf(D)
    add(x, pan(bell(hz("D3"), 3.0, 0.9, decay=3.0, bright=0.8), -0.1))
    add(x, pan(bell(hz("A3"), 2.4, 0.25, decay=2.2, bright=0.7), 0.25), 0.01)
    add(x, choir([hz("D2"), hz("A2"), hz("D3")], 2.4, "u", voices=4, attack=0.35, release=1.5, amp=0.55), 0.0)
    add(x, sub(1.2, 60, 48, decay=0.9, amp=0.3, drive=1.0))
    add(x, whoosh(1.6, 5000, 2500, -0.5, 0.5, bw=1.6, attack=0.2, seed=80) * 0.12)
    add(x, pan(crystal(hz("D6"), 2.4, 0.08, decay=2.2), 0.4), 0.02)
    return master(reverb(x, wet=0.5, rt_low=3.4, rt_high=1.0, predelay=0.035), lufs=-21)


def pets():
    """Pets: a little light spirit flutters past: fast celesta trill, airy wings."""
    D = 1.6
    x = buf(D)
    add(x, whoosh(0.35, 2500, 6000, 0.6, -0.5, bw=1.0, attack=0.5, seed=40) * 0.35)
    for i, n in enumerate(["D6", "F#6", "A6", "D7", "A6", "D7"]):
        add(x, pan(crystal(hz(n), 1.1, 0.34, decay=0.9), 0.5 - 0.2 * i), 0.03 + 0.042 * i)
    add(x, pan(harp(hz("D5"), 1.2, 0.3, decay=1.2), 0), 0.03)
    return master(reverb(x, wet=0.5, rt_low=2.2, rt_high=1.1), lufs=-22)


def skins():
    """Skins: silk slides over, a harp glissando and a final sparkle."""
    D = 2.2
    x = buf(D)
    add(x, whoosh(0.45, 1800, 4500, -0.6, 0.6, bw=1.6, attack=0.45, seed=50, tilt=-0.3) * 0.5)
    add(x, gliss(["D4", "E4", "F#4", "A4", "B4", "D5", "E5", "F#5", "A5", "B5", "D6"], 0.032, amp=0.5, decay=1.7, accel=0.97))
    for i, n in enumerate(["A6", "D7", "F#7"]):
        add(x, pan(crystal(hz(n), 1.2, 0.18, decay=1.0), -0.5 + 0.5 * i), 0.34 + 0.03 * i)
    add(x, dust(0.6, 14, ["D7", "E7", "F#7", "A7"], amp=0.04, seed=13), 0.35)
    return master(reverb(x, wet=0.45, rt_low=2.4, rt_high=1.1), lufs=-21)


def patch():
    """Patch notes: a royal scroll unrolls, a herald chord on harp and bell."""
    D = 2.4
    x = buf(D)
    for i in range(9):
        g = noise_band(0.05, lambda t: np.full_like(t, 1500 + 250 * i), 1.0, seed=60 + i) * env_exp(0.05, 0.002, 0.045)
        add(x, pan(g * (0.3 + 0.04 * i), -0.5 + 0.12 * i), 0.022 * i)
    for i, n in enumerate(["D3", "A3", "D4", "F#4", "A4", "D5"]):
        add(x, pan(harp(hz(n), 2.0, 0.5, decay=2.0), -0.5 + 0.2 * i), 0.2 + 0.018 * i)
    add(x, pan(bell(hz("A5"), 1.8, 0.2, decay=1.6, bright=0.8), 0.3), 0.24)
    add(x, choir([hz("D3"), hz("A3")], 1.3, "o", voices=3, attack=0.2, release=0.9, amp=0.3), 0.2)
    return master(reverb(x, wet=0.4, rt_low=2.4, rt_high=0.9), lufs=-21)


def back():
    """Back: a soft reversed breath that lands on a quiet low harp note."""
    D = 1.0
    x = buf(D)
    add(x, whoosh(0.16, 3000, 900, 0.3, -0.3, bw=1.4, attack=1.6, seed=70) * 0.3)
    add(x, pan(harp(hz("A3"), 0.8, 0.45, decay=0.7, pluck=0.3, bright=0.7), 0), 0.12)
    add(x, pan(harp(hz("D3"), 0.8, 0.35, decay=0.7, pluck=0.3, bright=0.7), 0), 0.12)
    return master(reverb(x, wet=0.3, rt_low=1.6, rt_high=0.7), lufs=-26)


def toggle():
    """Sound switched on: one small crystal chime."""
    x = buf(1.2)
    add(x, pan(crystal(hz("A5"), 1.1, 0.5, decay=1.0), 0))
    add(x, pan(crystal(hz("D6"), 1.1, 0.3, decay=0.9), 0.2), 0.05)
    return master(reverb(x, wet=0.4, rt_low=1.8, rt_high=0.9), lufs=-25)


ALL = dict(portal=portal, gear=gear, arcana=arcana, guide=guide, planner=planner, chars=chars,
           pets=pets, skins=skins, patch=patch, back=back, toggle=toggle)

if __name__ == "__main__":
    import soundfile as sf, os, time
    os.makedirs("out", exist_ok=True)
    names = sys.argv[1:] or list(ALL)
    for nm in names:
        t0 = time.time()
        y = ALL[nm]()
        sf.write(f"out/{nm}.wav", y.T, SR, subtype="PCM_24")
        print(f"{nm:8s} {y.shape[1]/SR:5.2f}s peak {20*np.log10(np.max(np.abs(y))):6.1f} dB  ({time.time()-t0:.1f}s)")
