// Skin pictures for the Skins page (Tyron 2026-11-29): downloads every image in data/skins.json from NCSOFT's
// official lookbook pages (assets.playnccdn.com / fizz-download.playnccdn.com) and shrinks it to public/class-art/skins/
// (git-ignored like all other NCSOFT art). The offline build embeds them; without them the page loads the official URL.
// Run: node scripts/fetch-skin-images.mjs
import { readFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const { looks } = JSON.parse(readFileSync(path.join(root, "data/skins.json"), "utf8"));
const dir = path.join(root, "public/class-art/skins");
mkdirSync(dir, { recursive: true });
const jobs = looks.flatMap((l) => l.images);
let done = 0, failed = 0;
async function one(img) {
  const out = path.join(dir, img.file);
  if (existsSync(out)) { done++; return; }
  try {
    const res = await fetch(img.src);
    if (!res.ok) throw new Error(`${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // 520 px high is enough for the gallery tiles and the big view on a phone
    writeFileSync(out, await sharp(buf).resize({ height: 520, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer());
    done++;
  } catch (e) { failed++; console.warn(`${img.src}: ${e.message}`); }
}
for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map(one));
console.log(`Skins: ${done} Bilder, ${failed} fehlgeschlagen`);
