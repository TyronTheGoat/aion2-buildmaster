// Cloudflare Worker: serves the single-file app (static assets) and a small API behind Cloudflare Access.
// - private data per account (the e-mail Cloudflare Access logged in): character box, skills, builds, favourites
// - character data from kisk shared by every account: whoever refreshes a character refreshes it for all (Tyron 2026-11-24)
// Storage: SQLite-backed Durable Objects, one per account plus shared ones (characters, kisk, history, icons); no setup needed in the dashboard.
import { DurableObject } from "cloudflare:workers";
import { charFromApi, fillIdeals, kiskCharUrl, kiskGearUrl, kiskPageUrl, legionOf, mergeKiskGear, missingIdeals } from "../src/lib/kisk/api.ts";
import { extractPortrait, htmlToLines } from "../src/lib/kisk/html-to-text.ts";
import { parseKiskGear } from "../src/lib/kisk/parse.ts";
import { validCp } from "../src/lib/cp.ts";

const USER_KEYS = new Set(["chars", "gender", "planned", "skills", "skillplan", "builds", "buildactive", "favorites", "intro"]);
const MAX_DOC = 1_500_000;
const MAX_CHAR = 400_000;
/** characters one account may add for everybody (Tyron 2026-11-24); the admin has no limit */
const CHAR_LIMIT = 10;
/** SHA-256 of the admin's login e-mail (kept as a hash so the address is not in the code) */
const ADMIN_HASHES = new Set(["999ec7ee59739028e501fd431d597363d079cde035ab621074a776e949c07d3c"]);
async function isAdmin(email) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return ADMIN_HASHES.has([...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join(""));
}

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, by TEXT, at INTEGER NOT NULL)");
  }
  list() {
    return this.sql.exec("SELECT k, v, at FROM kv").toArray();
  }
  rows() {
    return this.sql.exec("SELECT k, v, by, at FROM kv").toArray();
  }
  put(k, v, by) {
    const at = Date.now();
    this.sql.exec("INSERT INTO kv (k, v, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, by = excluded.by, at = excluded.at", k, v, by, at);
    return at;
  }
  del(k) {
    this.sql.exec("DELETE FROM kv WHERE k = ?", k);
  }
  keys(prefix) {
    return this.sql.exec("SELECT k FROM kv WHERE k >= ? AND k < ?", prefix, prefix + "\uffff").toArray().map((r) => r.k);
  }
  get(k) {
    return this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray()[0]?.v ?? null;
  }
  putMany(entries, by) {
    const at = Date.now();
    for (const [k, v] of entries) this.sql.exec("INSERT INTO kv (k, v, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, by = excluded.by, at = excluded.at", k, v, by, at);
    return at;
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/* ---------------------------------------------------------------- Cloudflare Access identity ---------------------------------------------------------------- */

let jwks; // cached keys of the Access team
async function verifyAccessJwt(token, env) {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return null;
  const dec = (x) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const header = JSON.parse(new TextDecoder().decode(dec(h)));
  const payload = JSON.parse(new TextDecoder().decode(dec(p)));
  if (!jwks) jwks = (await (await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`)).json()).keys;
  const jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk) { jwks = undefined; return null; }
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, dec(s), new TextEncoder().encode(`${h}.${p}`));
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!ok || !aud.includes(env.ACCESS_AUD) || payload.exp * 1000 < Date.now()) return null;
  return payload;
}

const b64json = (part) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));

/**
 * Who is calling: a person (the e-mail Cloudflare Access logged in) or a service token (Access "Service Auth" policy, no e-mail).
 * With ACCESS_TEAM_DOMAIN and ACCESS_AUD set, the Access token is checked as well.
 */
async function identity(req, env) {
  const token = req.headers.get("cf-access-jwt-assertion");
  let payload = null;
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    payload = token ? await verifyAccessJwt(token, env).catch(() => null) : null;
    if (!payload) return null;
  } else if (token) {
    try { payload = b64json(token.split(".")[1]); } catch { payload = null; }
  }
  const email = payload?.email ?? req.headers.get("cf-access-authenticated-user-email");
  if (email) return { id: email.toLowerCase(), service: false };
  if (payload?.common_name) return { id: `service:${payload.common_name}`, service: true };
  return null;
}

/* ---------------------------------------------------------------- API ---------------------------------------------------------------- */

async function api(req, env, url) {
  const who = await identity(req, env);
  if (!who) return json({ error: "nicht angemeldet" }, 401);
  const email = who.id;
  // a service token may only maintain shared data (icon pack, kisk data), never an account's characters or projects
  if (who.service && !/^\/api\/(me|icons?|kisk|history|patch-notes)(\/|$)/.test(url.pathname) && !(url.pathname === "/api/chars" && req.method === "GET")) return json({ error: "nur für Personen-Logins" }, 403);
  // writes need our own header: a plain cross-site form or fetch cannot send it without a CORS preflight we never allow
  if (req.method !== "GET" && req.headers.get("x-bm") !== "1") return json({ error: "forbidden" }, 403);
  const path = url.pathname.replace(/\/+$/, "");
  const user = () => env.STORE.get(env.STORE.idFromName(`user:${email}`));

  if (path === "/api/me") return json({ email: who.service ? null : email, service: who.service || undefined });

  // original item icons, uploaded once as an icon pack (kept out of the repo); shared by all accounts
  const icons = () => env.STORE.get(env.STORE.idFromName("icons"));
  if (path === "/api/icons" && req.method === "GET") {
    const store = icons();
    const [files, alias] = await Promise.all([store.keys("f:"), store.get("alias")]);
    return json({ files: files.map((k) => k.slice(2)), alias: alias ? JSON.parse(alias) : {} });
  }
  if (path === "/api/icons" && req.method === "PUT") {
    const text = await req.text();
    if (text.length > 2_000_000) return json({ error: "zu groß" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "kein JSON" }, 400); }
    const entries = [];
    for (const [name, data] of Object.entries(body.files ?? {})) {
      if (!/^[\w.-]{1,120}$/.test(name) || typeof data !== "string" || !/^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 300_000) return json({ error: `ungültiges Icon ${name}` }, 400);
      entries.push([`f:${name}`, data]);
    }
    if (body.alias) {
      if (typeof body.alias !== "object" || JSON.stringify(body.alias).length > 500_000) return json({ error: "ungültige Namen" }, 400);
      const old = await icons().get("alias");
      entries.push(["alias", JSON.stringify({ ...(old ? JSON.parse(old) : {}), ...body.alias })]);
    }
    return json({ at: await icons().putMany(entries, email), count: entries.length });
  }
  const icon = path.match(/^\/api\/icon\/([\w.-]{1,120})$/);
  if (icon && req.method === "GET") {
    const data = await icons().get(`f:${icon[1]}`);
    if (!data) return new Response("not found", { status: 404 });
    const [, mime, b64] = data.match(/^data:([^;]+);base64,(.*)$/);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "content-type": mime, "cache-control": "private, max-age=604800" } });
  }

  if (path === "/api/user" && req.method === "GET") {
    const rows = await user().list();
    return json({ docs: Object.fromEntries(rows.map((r) => [r.k, JSON.parse(r.v)])), at: Object.fromEntries(rows.map((r) => [r.k, r.at])) });
  }
  const doc = path.match(/^\/api\/user\/([a-z]+)$/);
  if (doc && req.method === "PUT") {
    if (!USER_KEYS.has(doc[1])) return json({ error: "unbekannter Schlüssel" }, 400);
    const text = await req.text();
    if (text.length > MAX_DOC) return json({ error: "zu groß" }, 413);
    try { JSON.parse(text); } catch { return json({ error: "kein JSON" }, 400); }
    return json({ at: await user().put(doc[1], text, email) });
  }

  // shared character data (the newest kisk snapshot per character)
  const chars = () => env.STORE.get(env.STORE.idFromName("chars"));
  // who added a character first: row "o:<key>"; older rows without one count for the account that wrote them
  const ownerOf = (rows, k) => rows.find((r) => r.k === `o:${k}`)?.v ?? rows.find((r) => r.k === k)?.by;
  if (path === "/api/chars" && req.method === "GET") {
    const rows = await chars().rows();
    const admin = !who.service && await isAdmin(email);
    const list = await Promise.all(rows.filter((r) => !r.k.startsWith("o:")).map(async (r) => ({ k: r.k, c: await withValidCp(env, r.k, JSON.parse(r.v)), at: r.at, mine: ownerOf(rows, r.k) === email || undefined })));
    return json({
      chars: list,
      limit: admin ? null : CHAR_LIMIT,
    });
  }
  if (path === "/api/chars" && req.method === "PUT") {
    const text = await req.text();
    if (text.length > MAX_CHAR) return json({ error: "zu groß" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "kein JSON" }, 400); }
    const c = body?.c;
    const ok = c && typeof c === "object" && typeof c.region === "string" && typeof c.server === "string" && typeof c.name === "string"
      && Array.isArray(c.gear) && Array.isArray(c.arcana) && typeof c.source?.fetchedAt === "string" && c.source.mode !== "demo";
    const k = ok ? `${c.region}/${c.server}/${c.name}`.toLowerCase() : "";
    if (!ok || body.k !== k || k.length > 120 || k.startsWith("o:")) return json({ error: "ungültiger Charakter" }, 400);
    const store = chars();
    const old = await store.get(k);
    if (!old) {
      // a new character for everybody: at most CHAR_LIMIT per account, except the admin
      if (!(await isAdmin(email))) {
        const rows = await store.rows();
        const mine = rows.filter((r) => !r.k.startsWith("o:") && ownerOf(rows, r.k) === email).length;
        if (mine >= CHAR_LIMIT) return json({ error: `Du kannst höchstens ${CHAR_LIMIT} Charaktere hinzufügen.`, limit: CHAR_LIMIT }, 403);
      }
      await store.put(`o:${k}`, email, email);
    } else if (JSON.parse(old).source?.fetchedAt >= c.source.fetchedAt) {
      // only newer data replaces what is there
      return json({ at: null, kept: true });
    }
    // a bookmark import has no guild: keep the one the API gave
    if (old && !c.legion && JSON.parse(old).legion) c.legion = JSON.parse(old).legion;
    // a dungeon/Abyss buff CP (or none) never replaces the last valid one (Tyron 2026-12-07)
    const cp = validCp(c.combatPower) ?? (old ? validCp(JSON.parse(old).combatPower) : undefined);
    if (cp) c.combatPower = cp; else delete c.combatPower;
    await keepClassBis(env, c);
    await recordCp(env, k, c);
    return json({ at: await store.put(k, JSON.stringify(c), email) });
  }
  if (path === "/api/chars" && req.method === "DELETE") {
    // only the account that added a character can take it out for everybody
    const k = (url.searchParams.get("k") ?? "").toLowerCase();
    const store = chars();
    const rows = await store.rows();
    if (!rows.some((r) => r.k === k)) return json({ ok: true });
    if (ownerOf(rows, k) !== email && !(await isAdmin(email))) return json({ error: "Diesen Charakter hat jemand anderes hinzugefügt." }, 403);
    await keepClassBis(env, JSON.parse(rows.find((r) => r.k === k).v));
    await store.del(k);
    await store.del(`o:${k}`);
    return json({ ok: true });
  }

  // one character from kisk's API for any signed-in person: "Aktualisieren" and adding by link (Tyron 2026-11-24).
  // Returns the character (not saved here: the app shares it like a bookmark import, with the per-account limit).
  if (path === "/api/kisk/char" && req.method === "POST") {
    if (!env.KISK_API_KEY) return json({ error: "kisk-Anbindung nicht eingerichtet" }, 503);
    let body;
    try { body = await req.json(); } catch { return json({ error: "kein JSON" }, 400); }
    const ok = (v, re) => typeof v === "string" && re.test(v);
    if (!ok(body?.region, /^[a-z]{2,3}$/) || !ok(body?.server, /^[a-z0-9-]{1,30}$/) || !ok(body?.name, /^[^/?#\s]{1,40}$/)) return json({ error: "ungültiger Charakter" }, 400);
    const who = { region: body.region, server: body.server, name: body.name };
    const headers = { authorization: `Bearer ${env.KISK_API_KEY}`, accept: "application/json" };
    const res = await fetch(kiskGearUrl(who.region, who.server, who.name), { headers });
    if (res.status === 404) return json({ error: "kisk.app kennt die Ausrüstung dieses Charakters noch nicht. Öffne einmal seine Gear-Seite auf kisk.app und versuch es dann noch mal." }, 404);
    if (res.status === 429) return json({ error: "kisk.app bremst gerade (zu viele Anfragen). Bitte in einer Minute noch mal." }, 429);
    if (!res.ok) return json({ error: `kisk.app antwortet mit ${res.status}` }, 502);
    const gear = await res.json();
    const k = `${who.region}/${who.server}/${who.name}`.toLowerCase();
    const store = chars();
    const oldRaw = await store.get(k);
    const infoRes = await fetch(kiskCharUrl(who.region, who.server, who.name), { headers });
    const info = infoRes.ok ? await infoRes.json() : undefined;
    if (oldRaw) {
      const old = await withValidCp(env, k, JSON.parse(oldRaw));
      const merged = mergeKiskGear(old, gear, info) ?? withLegion(old, info);
      const next = (await withPageIdeals(merged ?? old)) ?? merged;
      return json({ c: next ?? old, same: !next, kiskFetched: gear.fetched ?? null });
    }
    const donors = await classDonors(env, await store.rows());
    const made = charFromApi(who, info, gear, donors);
    return json({ c: (await withPageIdeals(made)) ?? made, same: false, kiskFetched: gear.fetched ?? null });
  }

  // kisk.app API: status of the 30-minute refresh, one character as a test (nothing saved), or a run now (admin / service token)
  if (path === "/api/kisk" || path === "/api/kisk/run") {
    if (!who.service && !(await isAdmin(email))) return json({ error: "nur für den Admin" }, 403);
    const kisk = env.STORE.get(env.STORE.idFromName("kisk"));
    // ?enable=1 / ?enable=0 switches the 30-minute run on or off (off until a test with the real key looked right)
    const en = url.searchParams.get("enable");
    if (path === "/api/kisk/run" && req.method === "POST" && en !== null) { await kisk.put("enabled", en === "1" ? "1" : "0", email); return json({ enabled: en === "1" }); }
    if (path === "/api/kisk/run" && req.method === "POST") return json(await kiskRefresh(env, { only: url.searchParams.get("k") ?? undefined }));
    if (req.method !== "GET") return json({ error: "not found" }, 404);
    const k = url.searchParams.get("k");
    if (k) return json(await kiskRefresh(env, { only: k, dry: true }));
    const [st, on, bis] = await Promise.all([kisk.get("status"), kisk.get("enabled"), kisk.keys("bis:")]);
    return json({ key: !!env.KISK_API_KEY, enabled: on === "1", classBis: bis.map((b) => b.slice(4)), status: st ? JSON.parse(st) : null });
  }

  // CP over time per character (stored by the server since 2026-11-24 with every new snapshot)
  // official EU patch notes (NCSOFT posts them on Steam), kept for an hour (Tyron 2026-11-27)
  if (path === "/api/patch-notes" && req.method === "GET") return json(await patchNotes(env));

  if (path === "/api/history" && req.method === "GET") {
    const k = (url.searchParams.get("k") ?? "").toLowerCase();
    const h = k ? await env.STORE.get(env.STORE.idFromName("history")).get(k) : null;
    return json({ k, points: h ? JSON.parse(h).filter((p) => validCp(p[1])) : [] });
  }

  return json({ error: "not found" }, 404);
}

/**
 * kisk's BiS lines per class, kept apart from the characters (Tyron 2026-11-24): a character added only to bring its
 * class's BiS can be removed again. Row "bis:<class>" in the "kisk" store: the pieces with their ideal lines.
 */
async function keepClassBis(env, c) {
  const cls = typeof c?.className === "string" ? c.className.toLowerCase() : "";
  if (!cls || !/^[a-z ]{2,30}$/.test(cls)) return;
  const items = [...(c.gear ?? []), ...(c.arcana ?? [])].filter((i) => Array.isArray(i?.ideal) && i.ideal.length)
    .map((i) => ({ slot: i.slot, name: i.name, ideal: i.ideal, ...(i.fixedLines ? { fixedLines: true } : {}), grade: "?", lines: [], scored: true }));
  if (items.length < 5) return;
  await env.STORE.get(env.STORE.idFromName("kisk")).put(`bis:${cls}`, JSON.stringify({ className: c.className, items }), "bis");
}
/** Donors for charFromApi: every stored class BiS plus the shared characters. */
async function classDonors(env, rows) {
  const kisk = env.STORE.get(env.STORE.idFromName("kisk"));
  const bis = await Promise.all((await kisk.keys("bis:")).map((k) => kisk.get(k)));
  const fromBis = bis.filter(Boolean).map((v) => JSON.parse(v)).map((b) => ({
    className: b.className, gear: b.items.filter((i) => i.slot !== "arcana"), arcana: b.items.filter((i) => i.slot === "arcana"),
  }));
  return [...rows.filter((r) => !r.k.startsWith("o:")).map((r) => JSON.parse(r.v)), ...fromBis];
}

/**
 * Missing BiS lines (the API has none) from kisk's public gear page: only while a scored piece has none, so a
 * character costs one page load until its lines are complete. Undefined when nothing could be filled.
 */
async function withPageIdeals(c) {
  const noIdeals = missingIdeals(c);
  // characters added by name or link have no portrait: the API has none, the gear page links it (Tyron 2026-11-28)
  if (!noIdeals && c.portrait) return undefined;
  try {
    const url = kiskPageUrl(c.region, c.server, c.name);
    const res = await fetch(url, { headers: { accept: "text/html" } });
    if (!res.ok) return undefined;
    const html = await res.text();
    const portrait = c.portrait ? undefined : extractPortrait(html);
    const base = portrait ? { ...c, portrait } : c;
    if (!noIdeals) return portrait ? base : undefined;
    const page = parseKiskGear(htmlToLines(html), { region: c.region, server: c.server, name: c.name, url, mode: "live" });
    return fillIdeals(base, page) ?? (portrait ? base : undefined);
  } catch { return undefined; }
}

/** The character with the guild from kisk's answer when it had none or another one (same data time), else undefined. */
function withLegion(c, info) {
  const l = legionOf(info);
  return l && l !== c.legion ? { ...c, legion: l } : undefined;
}

/**
 * CP history: [time ms, CP] per character, a new point when the CP changed or a day passed. A dungeon/Abyss buff CP
 * (CP_BUFF_LIMIT and up) is never stored, and buff points stored before the rule are dropped on the next write.
 */
async function recordCp(env, k, c) {
  const cp = validCp(c?.combatPower);
  const at = Date.parse(c?.source?.fetchedAt ?? "");
  if (!cp || !Number.isFinite(at)) return;
  const store = env.STORE.get(env.STORE.idFromName("history"));
  const raw = await store.get(k);
  const pts = raw ? JSON.parse(raw).filter((p) => validCp(p[1])) : [];
  const last = pts[pts.length - 1];
  if (last && (at <= last[0] || (last[1] === cp && at - last[0] < 86_400_000))) return;
  pts.push([at, cp]);
  await store.put(k, JSON.stringify(pts.slice(-2000)), "cp");
}

/** The character with a valid CP: a stored buff CP becomes the last valid one of its history (or none). */
async function withValidCp(env, k, c) {
  if (!c || c.combatPower === undefined || validCp(c.combatPower)) return c;
  const raw = await env.STORE.get(env.STORE.idFromName("history")).get(k.toLowerCase());
  const last = (raw ? JSON.parse(raw) : []).filter((p) => validCp(p[1])).pop();
  const next = { ...c };
  if (last) next.combatPower = last[1]; else delete next.combatPower;
  return next;
}

/* ---------------------------------------------------------------- kisk.app API refresh ---------------------------------------------------------------- */

/** at most this many characters per run (kisk allows 60 requests a minute; the oldest data goes first) */
const KISK_PER_RUN = 25;

const PATCH_URL = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=3393110&count=300&maxlength=0&format=json&feeds=steam_community_announcements";
/** Patch notes and hotfixes from AION 2's Steam news (BBCode, the app renders it); an hour old at most, the last answer when Steam fails. */
async function patchNotes(env) {
  const store = env.STORE.get(env.STORE.idFromName("kisk"));
  const raw = await store.get("patch-notes");
  const old = raw ? JSON.parse(raw) : null;
  if (old && Date.now() - Date.parse(old.fetched) < 3_600_000) return old;
  try {
    const res = await fetch(PATCH_URL, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`Steam ${res.status}`);
    const items = (await res.json())?.appnews?.newsitems ?? [];
    const notes = items.filter((n) => /patch notes|hotfix/i.test(n.title ?? ""))
      .map((n) => ({ id: String(n.gid), title: n.title, date: n.date, url: n.url, body: n.contents }));
    if (!notes.length) throw new Error("keine Patch Notes");
    const next = { source: "Steam / NCSOFT", fetched: new Date().toISOString(), notes };
    await store.put("patch-notes", JSON.stringify(next), "steam");
    return next;
  } catch (e) {
    return old ?? { fetched: null, notes: [], error: String(e?.message ?? e) };
  }
}
/**
 * Refreshes the shared characters from kisk's API (Tyron 2026-11-24, kisk's team pointed us to https://kisk.app/api).
 * The secret is the Worker secret KISK_API_KEY; without it nothing happens. `dry`: one character, returns kisk's raw answer
 * and the result, saves nothing.
 */
async function kiskRefresh(env, { only, dry } = {}) {
  if (!env.KISK_API_KEY) return { ok: false, error: "KISK_API_KEY fehlt" };
  const store = env.STORE.get(env.STORE.idFromName("chars"));
  const rows = (await store.rows()).filter((r) => !r.k.startsWith("o:") && (!only || r.k === only.toLowerCase()));
  rows.sort((a, b) => a.at - b.at);
  const result = { at: new Date().toISOString(), checked: 0, updated: [], same: 0, missing: [], errors: [] };
  for (const r of rows) { const c = JSON.parse(r.v); await keepClassBis(env, c); await recordCp(env, r.k, c); }
  for (const r of rows.slice(0, KISK_PER_RUN)) {
    const old = await withValidCp(env, r.k, JSON.parse(r.v));
    let res;
    try {
      res = await fetch(kiskGearUrl(old.region, old.server, old.name), { headers: { authorization: `Bearer ${env.KISK_API_KEY}`, accept: "application/json" } });
    } catch (e) { result.errors.push(`${r.k}: ${String(e?.message ?? e)}`); continue; }
    result.checked++;
    if (res.status === 404) { result.missing.push(r.k); continue; }
    if (res.status === 429 || res.status === 401 || res.status === 403) { result.errors.push(`${r.k}: HTTP ${res.status}`); break; }
    if (!res.ok) { result.errors.push(`${r.k}: HTTP ${res.status}`); continue; }
    let api;
    try { api = await res.json(); } catch { result.errors.push(`${r.k}: kein JSON`); continue; }
    // the guild: asked once while unknown, and again whenever the gear is new
    let info;
    const fresh = api.fetched && new Date(api.fetched).toISOString() > old.source.fetchedAt;
    if (!old.legion || fresh) {
      try {
        const ir = await fetch(kiskCharUrl(old.region, old.server, old.name), { headers: { authorization: `Bearer ${env.KISK_API_KEY}`, accept: "application/json" } });
        if (ir.ok) info = await ir.json();
      } catch { /* next time */ }
    }
    const merged = mergeKiskGear(old, api, info) ?? withLegion(old, info);
    const next = (await withPageIdeals(merged ?? old)) ?? merged;
    if (dry) return { ...result, raw: api, info: info ?? null, merged: next ?? null };
    if (!next) { result.same++; continue; }
    await store.put(r.k, JSON.stringify(next), "kisk-api");
    await recordCp(env, r.k, next);
    result.updated.push(r.k);
  }
  if (!dry && !only) await env.STORE.get(env.STORE.idFromName("kisk")).put("status", JSON.stringify(result), "cron");
  return result;
}

const worker = {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      if (await env.STORE.get(env.STORE.idFromName("kisk")).get("enabled") === "1") await kiskRefresh(env);
    })());
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(req, env, url); } catch (e) { return json({ error: String(e?.message ?? e) }, 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
export default worker;
