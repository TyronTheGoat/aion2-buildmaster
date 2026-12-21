import { useSyncExternalStore } from "react";
import { SFX_DATA } from "./sfx-data";

/**
 * Menu sounds (Tyron 2026-12-21): one sound per area, the same everywhere that area is opened.
 * Rendered offline by scripts/sfx (choir, crystal bells, harp, metal, hall reverb; nothing from the game),
 * embedded as MP3 so the single-file build works too. Muted state: localStorage "bm:sound" ("off" = muted).
 * On iPhone the ring/silent switch also silences them.
 */
export type Sfx = keyof typeof SFX_DATA;

const KEY = "bm:sound";
const listeners = new Set<() => void>();
let ctx: AudioContext | undefined;
let out: GainNode | undefined;
const buffers = new Map<Sfx, Promise<AudioBuffer | undefined>>();
let current: { src: AudioBufferSourceNode; gain: GainNode } | undefined;

export function soundOn(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}

export function setSoundOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode: only this session */ }
  listeners.forEach((f) => f());
  if (on) play("toggle");
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    soundOn,
    () => true,
  );
}

function audio(): AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return undefined;
    ctx = new AC({ latencyHint: "interactive" });
    out = ctx.createGain();
    // overall level: rather a bit quiet than too loud (Tyron 2026-12-21)
    out.gain.value = 0.5;
    out.connect(ctx.destination);
    // decode everything once, in the background
    (Object.keys(SFX_DATA) as Sfx[]).forEach((k) => void decode(k));
  }
  if (ctx.state !== "running") void ctx.resume();
  return ctx;
}

function decode(k: Sfx): Promise<AudioBuffer | undefined> {
  let p = buffers.get(k);
  if (!p) {
    const bin = atob(SFX_DATA[k]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    p = new Promise<AudioBuffer | undefined>((res) => {
      try { void ctx!.decodeAudioData(bytes.buffer, res, () => res(undefined))?.catch?.(() => res(undefined)); } catch { res(undefined); }
    });
    buffers.set(k, p);
  }
  return p;
}

/** Play one menu sound (call from a click/tap so iPhone allows audio). The previous one fades out. Silent when muted. */
export function play(s: Sfx) {
  if (!soundOn()) return;
  try {
    const c = audio();
    if (!c || !out) return;
    const asked = performance.now();
    void decode(s).then((b) => {
      if (!b || performance.now() - asked > 600) return; // too late to still fit the tap
      const now = c.currentTime;
      if (current) {
        const g = current.gain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(0, now + 0.12);
        current.src.stop(now + 0.13);
      }
      const src = c.createBufferSource();
      const gain = c.createGain();
      src.buffer = b;
      src.connect(gain).connect(out!);
      src.start();
      current = { src, gain };
      src.onended = () => { if (current?.src === src) current = undefined; };
    });
  } catch { /* audio is a nice-to-have */ }
}
