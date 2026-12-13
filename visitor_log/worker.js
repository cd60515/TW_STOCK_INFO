/* 台股戰情室 瀏覽紀錄 API(Cloudflare Worker + D1)
 *
 * 公開端點
 *   POST /hit            網站每次換頁送一筆(IP 與地區由 Cloudflare 判斷,前端無法偽造)
 * 管理端點(需登入,Authorization: Bearer <token>)
 *   POST /admin/login    {password} → {token, exp}  (同一 IP 15 分鐘內錯 5 次即鎖定)
 *   GET  /admin/stats    ?days=N   統計:KPI、每日趨勢、地區、裝置、頁面、來源、時段
 *   GET  /admin/visits   ?days=N&before=<id>&q=<關鍵字>  明細(每頁 100 筆)
 *   GET  /admin/export   ?days=N   CSV 匯出
 * 排程:每天刪除超過 RETENTION_DAYS 天的紀錄。
 *
 * Secret:ADMIN_PASSWORD(wrangler secret put ADMIN_PASSWORD)
 */

const TOKEN_HOURS = 12;
const LOCK_MAX = 5;
const LOCK_MIN = 15;
const DEDUP_SEC = 10;          // 同一瀏覽器同頁面 10 秒內重複送出只算一次
const BOT_RE = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|python|curl|wget|go-http|node-fetch/i;
const enc = new TextEncoder();

// ------------------------------------------------------------------ helpers
const tpe = (ms) => new Date(ms + 8 * 3600 * 1000); // 讀 UTC getter = 台北時間
const tpeDay = (ms) => tpe(ms).toISOString().slice(0, 10);
const clip = (s, n) => (s == null || s === "" ? null : String(s).slice(0, n));

function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    ok,
    headers: ok ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Expose-Headers": "Content-Disposition",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    } : { "Vary": "Origin" },
  };
}

function json(data, status, h) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...h },
  });
}

function parseUA(ua) {
  const s = ua || "";
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(s) ? "平板" : /Mobi|iPhone|Android/i.test(s) ? "手機" : "桌機";
  const os = /iPhone|iPad|iPod/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows"
    : /Mac OS X|Macintosh/.test(s) ? "macOS" : /CrOS/.test(s) ? "ChromeOS" : /Linux/.test(s) ? "Linux" : "其他";
  const browser = /Line\//.test(s) ? "LINE" : /FBAN|FBAV/.test(s) ? "Facebook" : /Instagram/.test(s) ? "Instagram"
    : /Edg\//.test(s) ? "Edge" : /SamsungBrowser/.test(s) ? "Samsung" : /OPR\/|Opera/.test(s) ? "Opera"
    : /Firefox|FxiOS/.test(s) ? "Firefox" : /CriOS|Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "其他";
  return { device, os, browser };
}

function refHost(ref, req) {
  try {
    const u = new URL(ref);
    const self = new URL(req.headers.get("Origin") || "http://x").host;
    return u.host && u.host !== self ? u.host : null;
  } catch (e) { return null; }
}

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeToken(env) {
  const exp = Date.now() + TOKEN_HOURS * 3600 * 1000;
  return { token: `${exp}.${await hmac(env.ADMIN_PASSWORD, "session:" + exp)}`, exp };
}

async function checkToken(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = /^Bearer\s+(\d+)\.([\w-]+)$/.exec(req.headers.get("Authorization") || "");
  if (!m || Number(m[1]) < Date.now()) return false;
  return (await hmac(env.ADMIN_PASSWORD, "session:" + m[1])) === m[2];
}

function range(url) {
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "30", 10) || 30, 1), 366);
  const today = new Date(tpeDay(Date.now()) + "T00:00:00Z");
  const since = new Date(today); since.setUTCDate(since.getUTCDate() - (days - 1));
  const prev = new Date(since); prev.setUTCDate(prev.getUTCDate() - days);
  const d = (x) => x.toISOString().slice(0, 10);
  return { days, since: d(since), prev: d(prev), today: d(today) };
}

// ------------------------------------------------------------------ handlers
async function hit(req, env, h) {
  const ua = req.headers.get("User-Agent") || "";
  if (BOT_RE.test(ua)) return new Response(null, { status: 204, headers: h });
  let body = {};
  try { body = JSON.parse((await req.text()).slice(0, 4000)) || {}; } catch (e) { /* 空白 body 也記錄 */ }
  const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";
  const cf = req.cf || {};
  const now = Date.now();
  const page = clip(body.p, 80) || "overview";
  const vid = clip(body.v, 40);
  const dup = await env.DB.prepare("SELECT 1 FROM visits WHERE ip = ? AND page = ? AND COALESCE(vid, '') = ? AND ts > ? LIMIT 1")
    .bind(ip, page, vid || "", now - DEDUP_SEC * 1000).first();
  if (!dup) {
    const u = parseUA(ua);
    await env.DB.prepare(`INSERT INTO visits (ts, day, hour, ip, country, region, city, asn, isp, colo, device, os, browser, ua, page, ref, vid, lang, screen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      now, tpeDay(now), tpe(now).getUTCHours(), ip,
      clip(cf.country, 4), clip(cf.region, 60), clip(cf.city, 60), cf.asn || null, clip(cf.asOrganization, 80), clip(cf.colo, 8),
      u.device, u.os, u.browser, clip(ua, 300), page, clip(refHost(body.r, req), 80), vid, clip(body.l, 16), clip(body.s, 16),
    ).run();
  }
  return new Response(null, { status: 204, headers: h });
}

async function login(req, env, h) {
  const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";
  const now = Date.now();
  const fails = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_fail WHERE ip = ? AND ts > ?")
    .bind(ip, now - LOCK_MIN * 60 * 1000).first("n");
  if (fails >= LOCK_MAX) return json({ error: `嘗試次數過多,請 ${LOCK_MIN} 分鐘後再試` }, 429, h);
  let pw = "";
  try { pw = String((await req.json()).password || ""); } catch (e) { /* 視為錯誤密碼 */ }
  const ok = env.ADMIN_PASSWORD && pw &&
    (await hmac("cmp", pw)) === (await hmac("cmp", env.ADMIN_PASSWORD)); // 等長比較,避免時間差攻擊
  if (!ok) {
    await env.DB.prepare("INSERT INTO login_fail (ip, ts) VALUES (?, ?)").bind(ip, now).run();
    return json({ error: env.ADMIN_PASSWORD ? "密碼錯誤" : "尚未設定管理密碼", left: LOCK_MAX - fails - 1 }, 401, h);
  }
  await env.DB.prepare("DELETE FROM login_fail WHERE ip = ?").bind(ip).run();
  return json(await makeToken(env), 200, h);
}

async function stats(url, env, h) {
  const R = range(url);
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  const W = "day >= ? AND day <= ?";
  const [cur, prev, daily, countries, cities, devices, oses, browsers, pages, refs, hours, isps, total] = await env.DB.batch([
    q(`SELECT COUNT(*) AS views, COUNT(DISTINCT COALESCE(vid, ip)) AS visitors, COUNT(DISTINCT ip) AS ips, COUNT(DISTINCT country) AS countries FROM visits WHERE ${W}`, R.since, R.today),
    q(`SELECT COUNT(*) AS views, COUNT(DISTINCT COALESCE(vid, ip)) AS visitors, COUNT(DISTINCT ip) AS ips, COUNT(DISTINCT country) AS countries FROM visits WHERE day >= ? AND day < ?`, R.prev, R.since),
    q(`SELECT day, COUNT(*) AS views, COUNT(DISTINCT COALESCE(vid, ip)) AS visitors FROM visits WHERE ${W} GROUP BY day ORDER BY day`, R.since, R.today),
    q(`SELECT country, COUNT(*) AS views, COUNT(DISTINCT ip) AS ips FROM visits WHERE ${W} GROUP BY country ORDER BY views DESC LIMIT 15`, R.since, R.today),
    q(`SELECT country, region, city, COUNT(*) AS views, COUNT(DISTINCT ip) AS ips FROM visits WHERE ${W} GROUP BY country, region, city ORDER BY views DESC LIMIT 15`, R.since, R.today),
    q(`SELECT device AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY device ORDER BY n DESC`, R.since, R.today),
    q(`SELECT os AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY os ORDER BY n DESC`, R.since, R.today),
    q(`SELECT browser AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY browser ORDER BY n DESC`, R.since, R.today),
    q(`SELECT page AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY page ORDER BY n DESC LIMIT 12`, R.since, R.today),
    q(`SELECT COALESCE(ref, '(直接開啟)') AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY ref ORDER BY n DESC LIMIT 10`, R.since, R.today),
    q(`SELECT hour AS k, COUNT(*) AS n FROM visits WHERE ${W} GROUP BY hour ORDER BY hour`, R.since, R.today),
    q(`SELECT isp AS k, COUNT(*) AS n, COUNT(DISTINCT ip) AS ips FROM visits WHERE ${W} AND isp IS NOT NULL AND isp != '' GROUP BY isp ORDER BY n DESC LIMIT 10`, R.since, R.today),
    q(`SELECT COUNT(*) AS n, MIN(day) AS first FROM visits`),
  ]);
  const one = (r) => r.results[0] || {};
  return json({
    range: R, kpi: one(cur), prev: one(prev), daily: daily.results,
    countries: countries.results, cities: cities.results,
    devices: devices.results, os: oses.results, browsers: browsers.results,
    pages: pages.results, refs: refs.results, hours: hours.results, isps: isps.results,
    total: one(total), retention: Number(env.RETENTION_DAYS || 180),
  }, 200, h);
}

async function visits(url, env, h) {
  const R = range(url);
  const before = parseInt(url.searchParams.get("before") || "0", 10) || 0;
  const kw = (url.searchParams.get("q") || "").trim().slice(0, 60);
  let sql = "SELECT id, ts, ip, country, region, city, isp, asn, device, os, browser, page, ref, vid FROM visits WHERE day >= ? AND day <= ?";
  const args = [R.since, R.today];
  if (before) { sql += " AND id < ?"; args.push(before); }
  if (kw) {
    sql += " AND (ip LIKE ? OR country LIKE ? OR region LIKE ? OR city LIKE ? OR isp LIKE ? OR page LIKE ? OR browser LIKE ? OR os LIKE ?)";
    for (let i = 0; i < 8; i++) args.push(`%${kw}%`);
  }
  sql += " ORDER BY id DESC LIMIT 100";
  const r = await env.DB.prepare(sql).bind(...args).all();
  return json({ rows: r.results, more: r.results.length === 100 }, 200, h);
}

async function exportCsv(url, env, h) {
  const R = range(url);
  const r = await env.DB.prepare(`SELECT ts, ip, country, region, city, isp, asn, colo, device, os, browser, page, ref, vid, lang, screen, ua
    FROM visits WHERE day >= ? AND day <= ? ORDER BY id DESC LIMIT 50000`).bind(R.since, R.today).all();
  const cols = ["time_taipei", "ip", "country", "region", "city", "isp", "asn", "colo", "device", "os", "browser", "page", "referrer", "visitor_id", "lang", "screen", "user_agent"];
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    const t = /^[=+\-@]/.test(s) ? "'" + s : s; // 防 Excel 公式注入
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = r.results.map((x) => [tpe(x.ts).toISOString().replace("T", " ").slice(0, 19), x.ip, x.country, x.region, x.city, x.isp, x.asn, x.colo,
    x.device, x.os, x.browser, x.page, x.ref, x.vid, x.lang, x.screen, x.ua].map(cell).join(","));
  return new Response("﻿" + [cols.join(","), ...lines].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="visits-${R.since}_${R.today}.csv"`, ...h },
  });
}

// ------------------------------------------------------------------ entry
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const c = cors(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: c.ok ? 204 : 403, headers: c.headers });
    if (url.pathname === "/" || url.pathname === "/health") return json({ ok: true, service: "tw-stock-visitor-log" }, 200, c.headers);
    if (!c.ok) return json({ error: "origin not allowed" }, 403, c.headers);
    try {
      if (url.pathname === "/hit" && req.method === "POST") return await hit(req, env, c.headers);
      if (url.pathname === "/admin/login" && req.method === "POST") return await login(req, env, c.headers);
      if (url.pathname.startsWith("/admin/")) {
        if (!(await checkToken(req, env))) return json({ error: "請重新登入" }, 401, c.headers);
        if (url.pathname === "/admin/stats") return await stats(url, env, c.headers);
        if (url.pathname === "/admin/visits") return await visits(url, env, c.headers);
        if (url.pathname === "/admin/export") return await exportCsv(url, env, c.headers);
      }
      return json({ error: "not found" }, 404, c.headers);
    } catch (e) {
      return json({ error: "server error", detail: String(e && e.message || e).slice(0, 200) }, 500, c.headers);
    }
  },

  async scheduled(event, env) {
    const keep = Number(env.RETENTION_DAYS || 180);
    await env.DB.prepare("DELETE FROM visits WHERE ts < ?").bind(Date.now() - keep * 86400 * 1000).run();
    await env.DB.prepare("DELETE FROM login_fail WHERE ts < ?").bind(Date.now() - 86400 * 1000).run();
  },
};
