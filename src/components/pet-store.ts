"use client";
/**
 * Finished pets per character (Tyron 2026-12-21): { [charKey]: petId[] }.
 * Kept in localStorage and, on the live site, in the account's cloud doc "pets".
 */
import { useSyncExternalStore } from "react";

export const PETS_DONE_KEY = "bm:pets-done";
/** The character last picked on the pets page (this device only). */
const PETS_CHAR_KEY = "bm:pets-char";

type Done = Record<string, string[]>;
const listeners = new Set<() => void>();
let raw: string | null = null;
let cache: Done = {};
const read = (): Done => {
  if (typeof window === "undefined") return cache;
  const r = localStorage.getItem(PETS_DONE_KEY);
  if (r !== raw) {
    raw = r;
    try {
      const v = JSON.parse(r ?? "{}");
      cache = v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).filter(([, ids]) => Array.isArray(ids)).map(([k, ids]) => [k, (ids as unknown[]).filter((x): x is string => typeof x === "string")]))
        : {};
    } catch { cache = {}; }
  }
  return cache;
};
const subscribe = (cb: () => void) => { listeners.add(cb); window.addEventListener("storage", cb); return () => { listeners.delete(cb); window.removeEventListener("storage", cb); }; };

/** The finished pets of one character, and a toggle for them. */
export function usePetsDone(char: string | undefined) {
  const all = useSyncExternalStore(subscribe, read, () => cache);
  const done = new Set(char ? all[char] ?? [] : []);
  return {
    done,
    toggle(petId: string) {
      if (!char) return;
      const cur = read();
      const ids = cur[char] ?? [];
      const next = ids.includes(petId) ? ids.filter((x) => x !== petId) : [...ids, petId];
      const out = { ...cur };
      if (next.length) out[char] = next; else delete out[char];
      localStorage.setItem(PETS_DONE_KEY, JSON.stringify(out));
      listeners.forEach((l) => l());
    },
  };
}

export const lastPetsChar = () => (typeof window === "undefined" ? undefined : localStorage.getItem(PETS_CHAR_KEY) ?? undefined);
export const rememberPetsChar = (k: string) => { try { localStorage.setItem(PETS_CHAR_KEY, k); } catch { /* full */ } };
