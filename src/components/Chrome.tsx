"use client";
import { useCloud } from "./cloud";
import { setLang, useLang, useT } from "@/lib/i18n";
import { play, setSoundOn, useSoundOn } from "@/lib/sfx";

/** Small language switch (EN / DE) in the header, on every page. */
export function LangSwitch() {
  const lang = useLang();
  return (
    <div role="group" aria-label="Language / Sprache" className="flex shrink-0 overflow-hidden rounded-md border border-[#d9c58f]/20 text-[10px] font-semibold tracking-wide">
      {(["en", "de"] as const).map((l) => (
        <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l}
          className={`px-1.5 py-0.5 ${lang === l ? "bg-[#d9c58f]/20 text-[#f4eed7]" : "text-zinc-500 hover:text-zinc-300"}`}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** Speaker button in the header: menu sounds on / off (Tyron 2026-12-21). */
export function SoundToggle() {
  const on = useSoundOn();
  const t = useT();
  const label = on ? t("Sounds aus", "Sounds off") : t("Sounds an", "Sounds on");
  return (
    <button type="button" onClick={() => setSoundOn(!on)} aria-pressed={on} aria-label={label} title={label}
      className={`shrink-0 rounded-md border border-[#d9c58f]/20 p-1 ${on ? "text-[#efe6cc]/80 hover:text-[#f4eed7]" : "text-zinc-600 hover:text-zinc-400"}`}>
      <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor" />
        {on ? <path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.3 6.3 0 0 1 0 9" /> : <path d="M10.5 6l4 4M14.5 6l-4 4" />}
      </svg>
    </button>
  );
}

export const NAV_CLS = "whitespace-nowrap rounded-lg border border-[#d9c58f]/25 px-2 py-1 text-sm sm:px-3 text-[#efe6cc]/85 hover:border-[#d9c58f]/50";

/** Label of the one navigation tab (the link itself is rendered by the page shell). No next/link here: the offline build has no Next runtime. */
export function NavLabel() {
  return <>{useT()("Charaktere", "Characters")}</>;
}

export function GuidesLabel() {
  const t = useT();
  return <><span className="sm:hidden">{t("Klassen", "Classes")}</span><span className="hidden sm:inline">{t("Klassenguides", "Class guides")}</span></>;
}

export function PatchLabel() {
  return <><span className="sm:hidden">Patches</span><span className="hidden sm:inline">Patch Notes</span></>;
}

/** Offline shell: characters, class guides, pets, skins (2026-11-29) and patch notes (Tyron 2026-11-26). */
export function OfflineNav() {
  return (
    <nav aria-label="Main navigation" className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 [scrollbar-width:none]">
      <a href="#" onClick={() => play("chars")} className={NAV_CLS}><NavLabel /></a>
      <a href="#/c/klassen" onClick={() => play("guide")} className={NAV_CLS}><GuidesLabel /></a>
      <a href="#/c/pets" onClick={() => play("pets")} className={NAV_CLS}>Pets</a>
      <a href="#/c/skins" onClick={() => play("skins")} className={NAV_CLS}>Skins</a>
      <a href="#/c/patch" onClick={() => play("patch")} className={NAV_CLS}><PatchLabel /></a>
    </nav>
  );
}

export function OfflineBadge() {
  const t = useT();
  const cloud = useCloud();
  if (cloud.mode === "online") {
    return <span className="truncate text-xs text-zinc-500" title={cloud.error ? t("Speichern auf dem Server klappt gerade nicht, die Daten bleiben auf diesem Gerät", "Saving to the server fails right now, the data stays on this device") : t("Deine Daten werden online gespeichert", "Your data is saved online")}>
      <span className={cloud.error ? "text-[#ffa31a]" : "text-[#5fbf8a]"}>●</span> {cloud.email}
    </span>;
  }
  return <span className="text-xs text-zinc-500">{t("Offline-Version", "Offline version")}</span>;
}

/** Fixed, very small note at the bottom of every page. */
export function FooterNote() {
  const t = useT();
  return (
    <footer className="pointer-events-none fixed inset-x-0 bottom-0 z-20 bg-[#0b0c10]/85 pb-[env(safe-area-inset-bottom)] text-center text-[9px] leading-[14px] text-zinc-600">
      {t("Daten von ", "Data from ")}<a href="https://kisk.app/" target="_blank" rel="noreferrer" className="pointer-events-auto underline hover:text-zinc-400">kisk.app</a>
      {t(" · Nicht offiziell, kein Bezug zu NCSOFT", " · Unofficial, not affiliated with NCSOFT")}
    </footer>
  );
}
