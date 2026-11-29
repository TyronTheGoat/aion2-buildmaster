"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLang, useT, type Lang, type T } from "@/lib/i18n";
import data from "../../data/skins.json";

/**
 * All skins from NCSOFT's official lookbooks (Tyron 2026-11-29): scroll through them like a closet,
 * with the release in Korea and in Global (EU). Pictures are embedded in the offline file (skin-*.webp,
 * scripts/fetch-skin-images.mjs); without them they load from the official lookbook page.
 * Lookbook outfits are the same for both factions, so there is nothing to filter for Asmodians.
 */
interface Img { src: string; w: number; h: number; file: string }
interface Look { id: string; name: string; globalName?: string; kind: "outfit" | "artifact" | "cover" | "event"; collection: string; book: string; kr: string | null; global: string | null; page: string; images: Img[] }
/** One skin in the gallery: the same outfit from a Korean and a Global lookbook is shown once. */
interface Skin { key: string; name: string; globalName?: string; kind: Look["kind"]; kr: string | null; global: string | null; books: { collection: string; page: string }[]; images: Img[] }

function merge(looks: Look[]): Skin[] {
  const map = new Map<string, Skin>();
  for (const l of looks) {
    const key = l.kind === "outfit" ? `o:${l.name.toLowerCase()}` : l.id;
    const s = map.get(key) ?? { key, name: l.name, kind: l.kind, kr: null, global: null, books: [], images: [] };
    if (l.kr && (!s.kr || l.kr < s.kr)) s.kr = l.kr;
    if (l.global && (!s.global || l.global < s.global)) s.global = l.global;
    if (l.globalName) s.globalName = l.globalName;
    s.books.push({ collection: l.collection, page: l.page });
    s.images.push(...l.images);
    map.set(key, s);
  }
  return [...map.values()].filter((s) => s.images.length);
}
const SKINS = merge(data.looks as Look[]);
const latest = (s: Skin) => [s.kr, s.global].filter(Boolean).sort().pop() ?? "";

type Region = "all" | "global" | "kr";
type Kind = "outfit" | "artifact" | "cover" | "all";
type Sort = "new" | "kr" | "global" | "name";

function pic(img: Img): string { return globalThis.__BM_ICONS__?.[img.file] ?? img.src; }

function fmtDate(d: string | null, lang: Lang): string {
  if (!d) return "—";
  const [y, m, day] = d.split("-").map(Number);
  const loc = lang === "en" ? "en-GB" : "de-DE";
  return day ? new Date(Date.UTC(y, m - 1, day)).toLocaleDateString(loc, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
    : new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(loc, { month: "short", year: "numeric", timeZone: "UTC" });
}

function kindLabel(s: Skin, t: T): string | undefined {
  if (s.kind === "artifact") return t(`Artefakt · ${s.books[0].collection}`, `Artifact · ${s.books[0].collection}`);
  if (s.kind === "event") return `Event · ${s.books[0].collection}`;
  if (s.kind === "cover") return t("Kollektion", "Collection");
  return undefined;
}
const title = (s: Skin, t: T) => (s.kind === "artifact" ? t("Artefakt", "Artifact") : s.kind === "event" ? s.books[0].collection : s.name);

function SkinPic({ img, alt, className }: { img: Img; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  if (bad) return <span className={`flex items-center justify-center text-2xl text-[#d9c58f]/40 ${className ?? ""}`}>?</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={pic(img)} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} className={className} />;
}

function Dates({ s, lang, t, small }: { s: Skin; lang: Lang; t: T; small?: boolean }) {
  const cls = small ? "text-[10px]" : "text-xs";
  return (
    <span className={`flex flex-col leading-tight ${cls}`}>
      <span className="text-zinc-400"><span className="text-zinc-500">KR</span> {fmtDate(s.kr, lang)}</span>
      <span className={s.global ? "text-[#5fbf8a]" : "text-zinc-600"}><span className="text-zinc-500">Global</span> {s.global ? fmtDate(s.global, lang) : t("noch nicht", "not yet")}</span>
    </span>
  );
}

const SEL = "w-full appearance-none rounded-lg border border-[#d9c58f]/30 bg-[#14151b] py-2 pl-3 pr-8 text-sm font-medium text-[#f4eed7] hover:border-[#d9c58f]/60 focus:outline-none focus:ring-1 focus:ring-[#d9c58f]/50";
function Select<V extends string>({ label, value, set, opts }: { label: string; value: V; set: (v: V) => void; opts: [V, string][] }) {
  return (
    <label className="relative min-w-0 flex-1 sm:flex-none">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => set(e.target.value as V)} className={SEL}>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#d9c58f]">▾</span>
    </label>
  );
}

export function SkinGallery({ onBack }: { onBack: () => void }) {
  const t = useT();
  const lang = useLang();
  const [region, setRegion] = useState<Region>("all");
  const [kind, setKind] = useState<Kind>("outfit");
  const [sort, setSort] = useState<Sort>("new");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Skin>();

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const by: Record<Sort, (a: Skin, b: Skin) => number> = {
      new: (a, b) => latest(b).localeCompare(latest(a)),
      kr: (a, b) => (b.kr ?? "").localeCompare(a.kr ?? ""),
      global: (a, b) => (b.global ?? "").localeCompare(a.global ?? "") || (b.kr ?? "").localeCompare(a.kr ?? ""),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return SKINS.filter((s) => (kind === "all" || s.kind === kind || (kind === "artifact" && s.kind === "event"))
      && (region === "all" || (region === "global" ? !!s.global : !s.global))
      && words.every((w) => [s.name, s.globalName ?? "", ...s.books.map((b) => b.collection)].some((x) => x.toLowerCase().includes(w))))
      .sort(by[sort]);
  }, [region, kind, sort, q]);

  return (
    <div className="space-y-5">
      <div className="bm-backdrop pointer-events-none fixed inset-0 -z-10" aria-hidden />
      <div className="pt-4">
        <button onClick={onBack} className="rounded-lg border border-[#d9c58f]/25 bg-white/[0.04] px-3 py-1.5 text-sm text-[#efe6cc] hover:border-[#d9c58f]/50">‹ {t("Zurück", "Back")}</button>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#f4eed7]">Skins</h1>
        <p className="mt-1 text-sm text-[#efe6cc]/50">{t("Alle Outfits aus den offiziellen Lookbooks, mit Release in Korea und Global. Skin antippen für alle Bilder.", "All outfits from the official lookbooks, with the release in Korea and Global. Tap a skin for all pictures.")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select label={t("Region", "Region")} value={region} set={setRegion} opts={[["all", t("Alle Regionen", "All regions")], ["global", t("Schon in Global", "Out in Global")], ["kr", t("Nur Korea (kommt noch)", "Korea only (still to come)")]]} />
        <Select label={t("Art", "Type")} value={kind} set={setKind} opts={[["outfit", "Outfits"], ["artifact", t("Artefakte & Events", "Artifacts & events")], ["cover", t("Kollektionsbilder", "Collection pictures")], ["all", t("Alles", "Everything")]]} />
        <Select label={t("Sortierung", "Sort")} value={sort} set={setSort} opts={[["new", t("Neueste zuerst", "Newest first")], ["global", t("Nach Global-Release", "By Global release")], ["kr", t("Nach Korea-Release", "By Korea release")], ["name", "A–Z"]]} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Skin oder Kollektion suchen", "Search skin or collection")}
          className="w-full min-w-0 flex-1 basis-full rounded-lg border border-[#d9c58f]/20 bg-white/[0.04] px-3 py-2 text-sm text-[#f4eed7] placeholder:text-zinc-500 focus:border-[#d9c58f]/50 focus:outline-none sm:max-w-xs sm:basis-auto" />
        <span className="text-xs text-zinc-500">{list.length} Skins</span>
      </div>

      {list.length === 0 && <p className="text-sm text-zinc-500">{t("Kein Skin gefunden.", "No skin found.")}</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {list.map((s) => (
          <li key={s.key}>
            <button type="button" onClick={() => setOpen(s)} className="group flex w-full flex-col gap-1.5 rounded-xl p-1 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-[#d9c58f]/60">
              <span className="relative block aspect-[3/4] w-full overflow-hidden rounded-xl border border-[#d9c58f]/20 bg-[radial-gradient(circle_at_50%_40%,rgba(217,197,143,0.18),rgba(255,255,255,0.02)_72%)]">
                <SkinPic img={s.images[0]} alt={s.name} className="h-full w-full object-contain object-bottom transition-transform duration-300 group-hover:scale-[1.04]" />
                {s.images.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] text-[#efe6cc]/80">{s.images.length} {t("Bilder", "pics")}</span>}
                {!s.global && <span className="absolute left-1.5 top-1.5 rounded-md bg-[#d9c58f]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#d9c58f]">{t("nur KR", "KR only")}</span>}
              </span>
              <span className="line-clamp-2 px-0.5 text-[13px] font-medium leading-tight text-[#f4eed7]">{title(s, t)}</span>
              {s.globalName && <span className="-mt-1 truncate px-0.5 text-[10px] text-zinc-500">Global: {s.globalName}</span>}
              {kindLabel(s, t) && s.kind !== "cover" && <span className="-mt-1 truncate px-0.5 text-[10px] text-zinc-500">{kindLabel(s, t)}</span>}
              <span className="px-0.5"><Dates s={s} lang={lang} t={t} small /></span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-zinc-600">
        {t("Bilder", "Pictures")}: <a href={data.official} target="_blank" rel="noreferrer" className="underline hover:text-zinc-400">{t("offizielle AION 2 Lookbooks", "official AION 2 lookbooks")}</a> (© NCSOFT) · {t("Liste und Termine nach", "List and dates after")} <a href={data.source} target="_blank" rel="noreferrer" className="underline hover:text-zinc-400">Closet Vibes</a> ({data.dataDate})
      </p>

      {open && <SkinViewer skin={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

/** Full picture for the big view: online the official full-size file, offline the embedded one. */
function bigPic(img: Img): string {
  const online = typeof location !== "undefined" && /^https?:$/.test(location.protocol);
  return online ? img.src : pic(img);
}

/**
 * Big view (Tyron 2026-11-29): only the character, full height, with a 3D feel. The figure tilts towards the
 * mouse or finger, light glides over it and its shadow moves the other way; when left alone it sways gently.
 * Arrows, swipe or ← → switch between the pictures of the skin.
 */
function SkinViewer({ skin, onClose }: { skin: Skin; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const [i, setI] = useState(0);
  const n = skin.images.length;
  const go = useCallback((d: number) => setI((x) => (x + d + n) % n), [n]);
  const img = skin.images[i];
  // full-size file first; if it does not load (offline), the embedded picture
  const [failed, setFailed] = useState<string[]>([]);
  const src = failed.includes(img.file) ? pic(img) : bigPic(img);

  const stage = useRef<HTMLDivElement>(null);
  const tilt = useRef<HTMLDivElement>(null);
  const idle = useRef(true);
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined);

  const apply = useCallback((nx: number, ny: number) => {
    const el = tilt.current;
    if (!el) return;
    el.style.setProperty("--rx", `${(-ny * 12).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(nx * 18).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${(50 + nx * 45).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(35 + ny * 40).toFixed(1)}%`);
    el.style.setProperty("--sx", `${(-nx * 26).toFixed(1)}px`);
  }, []);

  // gentle sway while nobody moves the figure (not with "reduce motion")
  useEffect(() => {
    if (typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const t0 = performance.now();
    const loop = (now: number) => {
      if (idle.current) { const s = (now - t0) / 1000; apply(Math.sin(s * 0.7) * 0.45, Math.sin(s * 0.9 + 1) * 0.18); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [apply]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = overflow; };
  }, [onClose, go]);

  const move = (e: React.PointerEvent) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    idle.current = false;
    apply(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)), Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1)));
  };
  const leave = () => { idle.current = true; };

  const arrow = "absolute top-1/2 z-20 -translate-y-1/2 rounded-full border border-[#d9c58f]/30 bg-black/40 px-3 py-2 text-xl text-[#f4eed7] backdrop-blur hover:border-[#d9c58f]/70";
  return (
    <div role="dialog" aria-modal="true" aria-label={skin.name} className="fixed inset-0 z-[90] flex flex-col bg-[radial-gradient(ellipse_at_50%_45%,#2a2619_0%,#111217_55%,#07080b_100%)]">
      <button onClick={onClose} aria-label={t("Schließen", "Close")} className="absolute right-3 top-3 z-30 rounded-full border border-white/15 bg-black/40 px-3 py-1 text-xl text-zinc-300 hover:text-white">×</button>
      <div ref={stage} className="relative flex min-h-0 flex-1 items-center justify-center [perspective:1100px] [touch-action:pan-y]"
        onPointerMove={move} onPointerLeave={leave} onPointerCancel={leave}
        onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          const s = swipe.current; swipe.current = undefined;
          if (e.pointerType !== "mouse") leave();
          if (s && n > 1 && Math.abs(e.clientX - s.x) > 60 && Math.abs(e.clientX - s.x) > Math.abs(e.clientY - s.y)) go(e.clientX < s.x ? 1 : -1);
        }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {/* floor: soft light pool and the contact shadow */}
        <div aria-hidden className="pointer-events-none absolute bottom-[6%] left-1/2 h-[9%] w-[min(60vw,420px)] -translate-x-1/2 rounded-[50%] bg-[radial-gradient(closest-side,rgba(217,197,143,0.22),transparent)]" />
        <div ref={tilt} key={img.file} className="skin-3d pop-in relative h-[min(82vh,900px)] [transform-style:preserve-3d]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={skin.name} draggable={false} onError={() => { if (!failed.includes(img.file) && pic(img) !== src) setFailed((f) => [...f, img.file]); }}
            className="skin-3d-img relative h-full w-auto select-none object-contain" />
          <div aria-hidden className="skin-3d-glare pointer-events-none absolute inset-0" style={{ WebkitMaskImage: `url("${src}")`, maskImage: `url("${src}")` }} />
        </div>
        {n > 1 && <>
          <button aria-label={t("Vorheriges Bild", "Previous picture")} onClick={() => go(-1)} className={`${arrow} left-3`}>‹</button>
          <button aria-label={t("Nächstes Bild", "Next picture")} onClick={() => go(1)} className={`${arrow} right-3`}>›</button>
        </>}
      </div>
      <div className="relative z-20 shrink-0 px-4 pb-[calc(env(safe-area-inset-bottom)+22px)] pt-2 text-center">
        <div className="text-lg font-semibold text-[#f4eed7]">{title(skin, t)}</div>
        <div className="mt-0.5 text-xs text-zinc-400">
          KR {fmtDate(skin.kr, lang)} · <span className={skin.global ? "text-[#5fbf8a]" : "text-zinc-500"}>Global {skin.global ? fmtDate(skin.global, lang) : t("noch nicht", "not yet")}</span>
          {skin.globalName && <> · {t("in Global", "in Global")} „{skin.globalName}“</>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
          {n > 1 && <span className="text-zinc-500">{i + 1} / {n}</span>}
          {skin.books.map((b) => <a key={b.page} href={b.page} target="_blank" rel="noreferrer" className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[#efe6cc]/80 hover:border-[#d9c58f]/40">Lookbook {b.collection} ↗</a>)}
        </div>
      </div>
    </div>
  );
}
