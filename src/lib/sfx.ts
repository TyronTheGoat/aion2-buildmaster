import { useSyncExternalStore } from "react";

/**
 * Short menu sounds (Tyron 2026-12-21): one sound per area, the same everywhere that area is opened.
 * Every sound is synthesised here with Web Audio: no audio files, nothing taken from the game, works in the offline file too.
 * Muted state lives in localStorage "bm:sound" ("off" = muted). On iPhone the ring/silent switch also silences them.
 */
export type Sfx =
  | "gear"     // equipment: metal clink
  | "arcana"   // Arcana cards: card swish + shimmer
  | "guide"    // class guide: book page
  | "planner"  // skill planner: rising rune chime
  | "chars"    // character selection: soft deep gong
  | "open"     // open a character: portal swell
  | "pets"     // pets: bright two-note chirp
  | "skins"    // skins: cloth swish + sparkle
  | "patch"    // patch notes: parchment unroll + small bell
  | "back";    // back: soft wooden tick

const KEY = "bm:sound";
const listeners = new Set<() => void>();
let ctx: AudioContext | undefined;
let out: AudioNode | undefined;

export function soundOn(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}

export function setSoundOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode: only this session */ }
  listeners.forEach((f) => f());
  if (on) play("back");
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    soundOn,
    () => true,
  );
}

function audio(): { c: AudioContext; o: AudioNode } | undefined {
  if (typeof window === "undefined") return undefined;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return undefined;
    ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0.32;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    out = master;
  }
  if (ctx.state === "suspended") void ctx.resume();
  return { c: ctx, o: out! };
}

let noiseBuf: AudioBuffer | undefined;
function noise(c: AudioContext): AudioBufferSourceNode {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = c.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

/** Envelope: quick attack to peak, exponential fade over dur. */
function env(c: AudioContext, t: number, peak: number, dur: number, attack = 0.005): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  return g;
}

function tone(c: AudioContext, o: AudioNode, t: number, freq: number, peak: number, dur: number, type: OscillatorType = "sine", attack?: number, glideTo?: number) {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  osc.connect(env(c, t, peak, dur, attack)).connect(o);
  osc.start(t); osc.stop(t + dur + 0.05);
}

function swish(c: AudioContext, o: AudioNode, t: number, from: number, to: number, peak: number, dur: number, q = 1.2, attack = 0.03) {
  const n = noise(c);
  const f = c.createBiquadFilter();
  f.type = "bandpass"; f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  n.connect(f).connect(env(c, t, peak, dur, attack)).connect(o);
  n.start(t, Math.random() * 0.5); n.stop(t + dur + 0.05);
}

const SOUNDS: Record<Sfx, (c: AudioContext, o: AudioNode, t: number) => void> = {
  gear(c, o, t) {
    // struck metal: inharmonic partials with a short bright transient
    const base = 1320;
    [[1, 0.5, 0.35], [2.76, 0.28, 0.22], [5.4, 0.16, 0.12], [8.93, 0.08, 0.07]].forEach(([r, p, d]) => tone(c, o, t, base * r, p, d, "sine", 0.002));
    swish(c, o, t, 6000, 4000, 0.25, 0.04, 0.8, 0.001);
    tone(c, o, t + 0.07, base * 1.5, 0.18, 0.25, "sine", 0.002);
  },
  arcana(c, o, t) {
    // card slides out, then a soft magical shimmer
    swish(c, o, t, 900, 4500, 0.5, 0.14, 1.5, 0.01);
    [1318.5, 1975.5, 2637].forEach((f, i) => tone(c, o, t + 0.08 + i * 0.05, f, 0.12, 0.6, "sine", 0.01));
  },
  guide(c, o, t) {
    // a book page turns
    swish(c, o, t, 500, 2200, 0.45, 0.22, 0.9, 0.04);
    swish(c, o, t + 0.12, 1800, 700, 0.2, 0.15, 0.9, 0.02);
    tone(c, o, t + 0.2, 140, 0.25, 0.12, "sine", 0.004);
  },
  planner(c, o, t) {
    // rune stones light up one after another (pentatonic)
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, o, t + i * 0.06, f, 0.22, 0.45, "triangle", 0.006));
  },
  chars(c, o, t) {
    // a soft, deep temple gong
    [[110, 0.35, 1.2], [220.5, 0.18, 0.9], [331, 0.1, 0.7], [497, 0.05, 0.5]].forEach(([f, p, d]) => tone(c, o, t, f, p, d, "sine", 0.01));
  },
  open(c, o, t) {
    // portal swell: rising tone with a whoosh and a bright chord on top
    tone(c, o, t, 220, 0.2, 0.35, "sine", 0.08, 660);
    swish(c, o, t, 300, 3000, 0.3, 0.35, 0.7, 0.15);
    [659.25, 987.77, 1318.5].forEach((f) => tone(c, o, t + 0.26, f, 0.1, 0.7, "sine", 0.02));
  },
  pets(c, o, t) {
    // small creature chirp
    tone(c, o, t, 880, 0.22, 0.09, "triangle", 0.004, 1320);
    tone(c, o, t + 0.1, 1175, 0.2, 0.14, "triangle", 0.004, 1760);
  },
  skins(c, o, t) {
    // cloth swish, then sparkles
    swish(c, o, t, 2500, 1200, 0.35, 0.18, 0.6, 0.03);
    [2093, 2637, 3136].forEach((f, i) => tone(c, o, t + 0.12 + i * 0.045, f, 0.08, 0.3, "sine", 0.003));
  },
  patch(c, o, t) {
    // parchment unrolls (crackly noise) and a small bell
    for (let i = 0; i < 5; i++) swish(c, o, t + i * 0.03, 1500 + i * 300, 2500, 0.18, 0.05, 2.5, 0.004);
    tone(c, o, t + 0.17, 1567.98, 0.16, 0.5, "sine", 0.003);
    tone(c, o, t + 0.17, 1567.98 * 2.01, 0.04, 0.3, "sine", 0.003);
  },
  back(c, o, t) {
    tone(c, o, t, 420, 0.2, 0.07, "triangle", 0.002, 300);
  },
};

/** Play one menu sound (call from a click/tap so iPhone allows audio). Silent when muted or without Web Audio. */
export function play(s: Sfx) {
  if (!soundOn()) return;
  try {
    const a = audio();
    if (!a) return;
    SOUNDS[s](a.c, a.o, a.c.currentTime + 0.01);
  } catch { /* audio is a nice-to-have */ }
}
