"""Small offline sound-design engine (numpy). Stereo arrays shape (2, n) at SR."""
import numpy as np
from scipy import signal

SR = 48000
RNG = np.random.default_rng(7)


def n_of(d): return int(round(d * SR))
def tt(d): return np.arange(n_of(d)) / SR


def buf(d): return np.zeros((2, n_of(d)))


def add(dst, src, at=0.0, gain=1.0):
    """Mix src (mono or stereo) into dst starting at time `at` (s)."""
    i = n_of(at)
    if src.ndim == 1:
        src = np.vstack([src, src])
    n = min(src.shape[1], dst.shape[1] - i)
    if n > 0:
        dst[:, i:i + n] += gain * src[:, :n]
    return dst


def pan(mono, p):
    """Equal-power pan; p in [-1, 1] scalar or array."""
    a = (np.asarray(p) + 1) * np.pi / 4
    return np.vstack([mono * np.cos(a), mono * np.sin(a)])


def env_exp(d, attack=0.004, decay=0.5, hold=0.0, curve=2.0):
    """Smooth attack (sine-shaped), optional hold, exponential decay (decay = time to -60 dB)."""
    t = tt(d)
    e = np.ones_like(t)
    a = t < attack
    e[a] = np.sin(0.5 * np.pi * t[a] / max(attack, 1e-6)) ** curve
    r = t >= attack + hold
    e[r] = np.exp(-6.91 * (t[r] - attack - hold) / decay)
    return e


def env_ar(d, attack, release, shape=2.0):
    """Swell up over `attack`, then sustain, then release over the last `release` seconds (cosine)."""
    t = tt(d)
    e = np.ones_like(t)
    a = t < attack
    e[a] = (0.5 - 0.5 * np.cos(np.pi * t[a] / attack)) ** (shape / 2)
    r = t > d - release
    e[r] *= 0.5 + 0.5 * np.cos(np.pi * (t[r] - (d - release)) / release)
    return e


def osc(freq, d, phase=None, vib_rate=0.0, vib_cents=0.0, glide_to=None, glide_time=None, drift_cents=0.0):
    """Sine with optional vibrato, exponential glide and slow random drift. freq may be an array."""
    n = n_of(d)
    t = np.arange(n) / SR
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, float)[:n]
    if glide_to is not None:
        gt = glide_time or d
        k = np.clip(t / gt, 0, 1)
        f = f * (glide_to / freq) ** k
    if vib_cents:
        f = f * 2 ** (vib_cents / 1200 * np.sin(2 * np.pi * vib_rate * t + RNG.uniform(0, 6.28)))
    if drift_cents:
        dr = signal.sosfiltfilt(signal.butter(1, 3, fs=SR, output="sos"), RNG.standard_normal(n))
        dr /= np.max(np.abs(dr)) + 1e-9
        f = f * 2 ** (drift_cents / 1200 * dr)
    ph = 2 * np.pi * np.cumsum(f) / SR + (RNG.uniform(0, 6.28) if phase is None else phase)
    return np.sin(ph)


# ---------- instruments ----------

def bell(f0, d, amp=1.0, partials=None, decay=2.0, bright=1.0, beat=0.6, attack=0.002):
    """Bell from (ratio, amp, decay-factor) partials; every partial is a slightly beating pair."""
    if partials is None:  # warm church-bell spectrum: hum, prime, minor third, fifth, nominal, ...
        partials = [(0.5, 0.45, 1.3), (1.0, 1.0, 1.0), (1.19, 0.5, 0.75), (1.5, 0.35, 0.6), (2.0, 0.6, 0.5),
                    (2.51, 0.25, 0.35), (3.01, 0.18, 0.28), (4.07, 0.1, 0.2), (5.3, 0.05, 0.14)]
    out = np.zeros(n_of(d))
    for r, a, k in partials:
        f = f0 * r
        if f > 15000:
            continue
        a = a * (bright ** np.log2(max(r, 0.25)))
        e = env_exp(d, attack, decay * k)
        out += a * e * (0.5 * osc(f, d) + 0.5 * osc(f + beat * r ** 0.5, d))
    return amp * out


def crystal(f0, d, amp=1.0, decay=1.6):
    """Celesta / glass: strong fundamental, faint 2-octave and 10x partials, quick bright tick."""
    return bell(f0, d, amp, partials=[(1, 1.0, 1.0), (2.0, 0.18, 0.5), (4.0, 0.22, 0.3), (6.9, 0.06, 0.15), (10.1, 0.04, 0.08)],
                decay=decay, beat=0.8, attack=0.0015)


def metal(f0, d, amp=1.0, decay=1.4):
    """Free metal bar modes (Euler-Bernoulli ratios) for a ringing blade / silver."""
    return bell(f0, d, amp, partials=[(1, 1.0, 1.0), (2.756, 0.7, 0.7), (5.404, 0.45, 0.5), (8.933, 0.28, 0.33), (13.34, 0.12, 0.22)],
                decay=decay, beat=1.6, attack=0.001)


def harp(f0, d, amp=1.0, decay=2.2, pluck=0.18, bright=1.0):
    """Plucked string, additive: sin(k pi p)/k^2 spectrum, higher partials die faster, tiny inharmonicity."""
    out = np.zeros(n_of(d))
    k = 1
    while f0 * k < min(12000, 14 * f0 + 1):
        f = f0 * k * np.sqrt(1 + 0.00012 * k * k)
        a = abs(np.sin(k * np.pi * pluck)) / k ** (1.6 / bright)
        out += a * env_exp(d, 0.0015, decay / (1 + 0.45 * (k - 1))) * osc(f, d)
        k += 1
    return amp * out / 1.2


VOWELS = {  # (F, bandwidth, gain dB)
    "a": [(800, 80, 0), (1150, 90, -6), (2900, 120, -32), (3900, 130, -20), (4950, 140, -50)],
    "o": [(400, 70, 0), (800, 80, -10), (2830, 100, -28), (3500, 130, -32), (4950, 135, -40)],
    "u": [(325, 50, 0), (700, 60, -16), (2530, 170, -35), (3500, 180, -40), (4950, 200, -60)],
    "e": [(400, 60, 0), (1700, 90, -9), (2600, 100, -14), (3200, 120, -12), (4950, 120, -22)],
}


def formant_gain(freqs, vowel, tilt=0.0):
    g = np.zeros_like(freqs, dtype=float) + 1e-4
    for F, bw, db in VOWELS[vowel]:
        g += 10 ** (db / 20) / (1 + ((freqs - F) / (bw * 1.6)) ** 2)
    return g * (freqs / 300.0) ** tilt


def choir(freqs, d, vowel="a", voices=6, attack=0.25, release=0.8, amp=1.0, spread=0.8, breath=0.08):
    """Ensemble 'ah/oo' voices: additive harmonics weighted by a vowel envelope, detuned voices, vibrato, breath."""
    out = buf(d)
    e = env_ar(d, attack, release)
    for f0 in freqs:
        for v in range(voices):
            det = f0 * 2 ** (RNG.uniform(-9, 9) / 1200)
            nh = int(min(5500, SR / 2 - 100) // det)
            ks = np.arange(1, nh + 1)
            amps = formant_gain(ks * det, vowel) / ks ** 0.35
            amps /= np.sqrt(np.sum(amps ** 2))
            vr, vc = RNG.uniform(4.6, 5.8), RNG.uniform(10, 22)
            # one shared vibrato curve per voice so harmonics stay locked
            n = n_of(d)
            t = np.arange(n) / SR
            vib = 2 ** (vc / 1200 * np.sin(2 * np.pi * vr * t + RNG.uniform(0, 6.28)) * np.clip(t / 0.35, 0, 1))
            ph = 2 * np.pi * np.cumsum(det * vib) / SR
            s = np.zeros(n)
            for k, a in zip(ks, amps):
                s += a * np.sin(k * ph + RNG.uniform(0, 6.28))
            out += pan(s * e, RNG.uniform(-spread, spread))
        if breath:
            nz = noise_band(d, lambda t: np.full_like(t, VOWELS[vowel][1][0]), 1.2)
            out += pan(nz * e * breath * 3, RNG.uniform(-spread, spread))
    return amp * out / (len(freqs) * voices) ** 0.5


def noise_band(d, fc_fn, bw_oct=1.0, seed=None, tilt=0.0):
    """White noise through a time-varying band (fc_fn(t) -> Hz), done by STFT masking."""
    r = np.random.default_rng(seed) if seed is not None else RNG
    n = n_of(d) + 2048
    x = r.standard_normal(n)
    f, t, Z = signal.stft(x, SR, nperseg=1024, noverlap=768)
    fc = np.maximum(fc_fn(t), 20)
    lf = np.log2(np.maximum(f, 1))[:, None]
    m = np.exp(-0.5 * ((lf - np.log2(fc)[None, :]) / (bw_oct / 2.355 * 2)) ** 2)
    m *= (np.maximum(f, 1)[:, None] / 1000) ** tilt
    _, y = signal.istft(Z * m, SR, nperseg=1024, noverlap=768)
    y = y[:n_of(d)]
    return y / (np.std(y) + 1e-9) * 0.25


def sub(d, f_from=62, f_to=38, decay=0.9, amp=1.0, drive=1.6):
    """Cinematic low boom: gliding sine with soft saturation (adds harmonics so phones can hint it)."""
    s = osc(f_from, d, phase=0.0, glide_to=f_to, glide_time=min(d, 0.6)) * env_exp(d, 0.006, decay)
    return amp * np.tanh(drive * s) / np.tanh(drive)


def lowpass(x, fc, order=2):
    return signal.sosfilt(signal.butter(order, fc, fs=SR, output="sos"), x, axis=-1)


def highpass(x, fc, order=2):
    return signal.sosfilt(signal.butter(order, fc, "hp", fs=SR, output="sos"), x, axis=-1)


# ---------- space ----------

_IR = {}


def ir(rt_low=2.8, rt_high=0.9, predelay=0.018, seed=11, width=1.0):
    key = (rt_low, rt_high, predelay, seed, width)
    if key in _IR:
        return _IR[key]
    r = np.random.default_rng(seed)
    L = n_of(rt_low * 1.25)
    chans = []
    for c in range(2):
        x = r.standard_normal(L + 2048)
        f, t, Z = signal.stft(x, SR, nperseg=1024, noverlap=768)
        lf = np.clip((np.log2(np.maximum(f, 50)) - np.log2(200)) / (np.log2(9000) - np.log2(200)), 0, 1)
        rt = rt_low * (rt_high / rt_low) ** lf
        E = np.exp(-6.91 * t[None, :] / rt[:, None])
        E *= np.clip(t / 0.03, 0, 1)[None, :] ** 0.5  # diffusion build-up
        _, y = signal.istft(Z * E, SR, nperseg=1024, noverlap=768)
        y = y[:L]
        # early reflections
        er = np.zeros(L)
        for _ in range(14):
            k = n_of(r.uniform(0.004, 0.07))
            er[k] += r.choice([-1, 1]) * r.uniform(0.3, 1.0) * np.exp(-k / SR / 0.05)
        y = y / np.sqrt(np.sum(y ** 2)) + 0.35 * er / np.sqrt(np.sum(er ** 2))
        y = np.concatenate([np.zeros(n_of(predelay)), y])
        chans.append(y)
    h = np.vstack(chans)
    # width: blend towards mid
    mid = h.mean(0)
    h = mid + width * (h - mid)
    h = lowpass(h, 9000, 2)
    h /= np.sqrt(np.sum(h ** 2) / 2)
    _IR[key] = h
    return h


def reverb(x, wet=0.35, dry=1.0, **kw):
    h = ir(**kw)
    if x.ndim == 1:
        x = np.vstack([x, x])
    w = np.vstack([signal.fftconvolve(x[0], h[0]), signal.fftconvolve(x[1], h[1])])
    out = np.zeros((2, w.shape[1]))
    out[:, :x.shape[1]] += dry * x
    out += wet * w
    return out


# ---------- master ----------

def master(x, lufs=-20.0, ceiling_db=-1.0, tail_db=-62, fade=0.12):
    import pyloudnorm as pyln
    x = highpass(x, 28, 2)
    x = lowpass(x, 15000, 2)
    # trim tail where the signal is below tail_db of peak
    pk = np.max(np.abs(x))
    a = np.max(np.abs(x), axis=0)
    above = np.where(a > pk * 10 ** (tail_db / 20))[0]
    end = min(x.shape[1], above[-1] + n_of(0.02)) if len(above) else x.shape[1]
    x = x[:, :end]
    fn = min(n_of(fade), x.shape[1] // 3)
    x[:, -fn:] *= np.cos(np.linspace(0, np.pi / 2, fn)) ** 2
    meter = pyln.Meter(SR, block_size=0.2)
    pad = x if x.shape[1] > n_of(0.45) else np.hstack([x, np.zeros((2, n_of(0.45)))])
    cur = meter.integrated_loudness(pad.T)
    x = x * 10 ** ((lufs - cur) / 20)
    # soft limiter (gentle tanh above ceiling)
    c = 10 ** (ceiling_db / 20)
    pk = np.max(np.abs(x))
    if pk > c * 0.8:
        k = c * 0.8
        over = np.abs(x) > k
        x = np.where(over, np.sign(x) * (k + (c - k) * np.tanh((np.abs(x) - k) / (c - k))), x)
    return x
