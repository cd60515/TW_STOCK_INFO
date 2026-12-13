/* 台股戰情室 ・ 瀏覽紀錄管理頁(#admin)
 * 不在選單上,只有知道網址的人會看到登入畫面;資料全部由瀏覽紀錄 API 驗證密碼後才提供。
 * 登入憑證存在 sessionStorage(關閉分頁即失效,最長 12 小時)。 */
(function () {
  "use strict";
  const { esc, fmt, int, store, VLOG, app } = window.TWS;
  const TOKEN_KEY = "vlog_token";
  const RANGES = [[1, "今天"], [7, "7 天"], [30, "30 天"], [90, "90 天"], [180, "180 天"]];
  const PAGES = { overview: "大盤總覽", watchlist: "自選股", stock: "個股分析", radar: "選股雷達", surge: "阿家飆股",
    quality: "績優股池", portfolio: "持股管理", guide: "使用說明" };
  let days = store.get("vlog_days", 7);
  let stats = null, rows = [], more = false, kw = "", busy = false;

  const session = {
    get() { try { const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || "null"); return t && t.exp > Date.now() ? t.token : null; } catch (e) { return null; } },
    set(t) { try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify(t)); } catch (e) { /* 無痕模式:僅本頁有效 */ session.mem = t; } },
    clear() { try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } session.mem = null; },
    mem: null,
  };
  const token = () => session.get() || (session.mem && session.mem.exp > Date.now() ? session.mem.token : null);

  let regionName = (c) => c;
  try { const dn = new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" }); regionName = (c) => { try { return dn.of(c); } catch (e) { return c; } }; } catch (e) { /* 舊瀏覽器顯示代碼 */ }
  const flag = (c) => (/^[A-Z]{2}$/.test(c || "") ? String.fromCodePoint(...[...c].map((x) => 0x1f1a5 + x.charCodeAt(0))) : "🌐");
  const country = (c) => (c ? `${flag(c)} ${esc(c === "T1" ? "Tor 匿名網路" : c === "XX" ? "未知" : regionName(c))}` : "🌐 未知");
  const place = (x) => [x.city, x.region].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).map(esc).join(", ");
  const pageName = (p) => { const [v, code] = String(p || "overview").split("-"); return (PAGES[v] || v) + (code ? ` ${code}` : ""); };
  const tpeTime = (ms, full) => { const d = new Date(ms + 8 * 3600 * 1000).toISOString(); return full ? d.slice(0, 19).replace("T", " ") : `${d.slice(5, 10).replace("-", "/")} ${d.slice(11, 19)}`; };

  function api(path, opt = {}) {
    const headers = Object.assign({}, opt.headers || {});
    const t = token();
    if (t) headers.Authorization = "Bearer " + t;
    return fetch(VLOG.ep + path, Object.assign({}, opt, { headers, mode: "cors", credentials: "omit", cache: "no-store" })).then((r) => {
      if (r.status === 401 && path !== "/admin/login") { session.clear(); render(); throw new Error("登入已過期"); }
      return r;
    });
  }

  // ------------------------------------------------------------------ screens
  function render() {
    VLOG.ready.then(() => {
      if (location.hash !== "#admin") return;
      if (!VLOG.ep) return renderSetup();
      if (!token()) return renderLogin();
      renderShell();
      load();
    });
  }

  function renderSetup() {
    app.innerHTML = `<section class="panel adm-login" style="max-width:640px">
      <h1>瀏覽紀錄尚未啟用</h1>
      <p>後端(Cloudflare Worker + D1 資料庫,免費方案)還沒部署。一次性設定:</p>
      <ol>
        <li>Cloudflare 後台 → My Profile → API Tokens → Create Token,選「Edit Cloudflare Workers」範本,再加一條權限 <b>Account ・ D1 ・ Edit</b>。</li>
        <li>GitHub repo → Settings → Secrets and variables → Actions,新增兩個 Secret:<code>CLOUDFLARE_API_TOKEN</code>(上一步的 token)與 <code>VISITOR_ADMIN_PASSWORD</code>(自訂管理密碼,至少 10 碼)。</li>
        <li>Actions → 「瀏覽紀錄 部署」→ Run workflow。完成後網站會自動重新發布,本頁即可登入。</li>
      </ol>
    </section>`;
  }

  function renderLogin(msg) {
    app.innerHTML = `<form class="panel adm-login" id="admLogin" autocomplete="on">
      <h1>瀏覽紀錄</h1>
      <p class="muted" style="margin:0">管理者專用,請輸入密碼。</p>
      <input type="text" name="username" value="admin" autocomplete="username" hidden>
      <input type="password" name="password" id="admPw" placeholder="管理密碼" autocomplete="current-password" required>
      <p class="err" id="admErr">${esc(msg || "")}</p>
      <button class="btn primary" type="submit">登入</button>
    </form>`;
    const f = document.getElementById("admLogin");
    document.getElementById("admPw").focus();
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const btn = f.querySelector("button"), err = document.getElementById("admErr");
      btn.disabled = true; btn.textContent = "驗證中…"; err.textContent = "";
      api("/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: f.password.value }) })
        .then((r) => r.json().then((j) => ({ r, j })))
        .then(({ r, j }) => {
          if (!r.ok) throw new Error(j.error + (j.left > 0 ? `(還可再試 ${j.left} 次)` : ""));
          session.set(j); render();
        })
        .catch((e2) => { err.textContent = e2.message === "Failed to fetch" || e2.message === "Load failed" ? "無法連線到瀏覽紀錄伺服器" : e2.message; btn.disabled = false; btn.textContent = "登入"; });
    });
  }

  function renderShell() {
    app.innerHTML = `<section class="adm-head">
        <div><h1>瀏覽紀錄</h1><div class="muted" id="admSub" style="font-size:12.5px">載入中…</div></div>
        <div class="tools">
          <div class="seg" id="admRange">${RANGES.map(([d, l]) => `<button type="button" data-d="${d}" class="${d === days ? "on" : ""}">${l}</button>`).join("")}</div>
          <button class="btn" type="button" id="admReload">重新整理</button>
          <button class="btn" type="button" id="admCsv">匯出 CSV</button>
          <button class="btn" type="button" id="admOut">登出</button>
        </div>
      </section>
      <div id="admBody"><section class="panel"><p class="muted">載入中…</p></section></div>`;
    document.getElementById("admRange").addEventListener("click", (e) => {
      const d = Number(e.target.dataset.d);
      if (!d || d === days) return;
      days = d; store.set("vlog_days", d);
      document.querySelectorAll("#admRange button").forEach((b) => b.classList.toggle("on", Number(b.dataset.d) === d));
      load();
    });
    document.getElementById("admReload").addEventListener("click", load);
    document.getElementById("admOut").addEventListener("click", () => { session.clear(); render(); });
    document.getElementById("admCsv").addEventListener("click", exportCsv);
  }

  function load() {
    if (busy) return;
    busy = true;
    rows = []; more = false;
    Promise.all([
      api(`/admin/stats?days=${days}`).then((r) => r.json()),
      api(`/admin/visits?days=${days}&q=${encodeURIComponent(kw)}`).then((r) => r.json()),
    ]).then(([s, v]) => {
      if (s.error) throw new Error(s.error);
      stats = s; rows = v.rows || []; more = !!v.more;
      draw();
    }).catch((e) => {
      const body = document.getElementById("admBody");
      if (body) body.innerHTML = `<section class="panel"><p>讀取失敗:${esc(e.message)}。<a href="javascript:void 0" id="admRetry">重試</a></p></section>`;
      const a = document.getElementById("admRetry"); if (a) a.onclick = load;
    }).finally(() => { busy = false; });
  }

  // ------------------------------------------------------------------ dashboard
  function kpi(label, cur, prev) {
    const d = prev ? ((cur - prev) / prev) * 100 : null;
    const delta = days === 1 ? "較昨天" : `較前 ${days} 天`;
    return `<div class="kpi"><span class="label">${label}</span><b>${int(cur)}</b>
      <span class="delta ${d == null ? "flat" : d > 0 ? "up" : d < 0 ? "down" : "flat"}">${d == null ? "前期無資料" : `${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${fmt(Math.abs(d), 0)}%`} ${d == null ? "" : `<span class="muted">${delta}</span>`}</span></div>`;
  }

  function share(list, label, total, sub) {
    if (!list || !list.length) return `<p class="muted">尚無資料</p>`;
    const max = Math.max(...list.map((x) => x.n || x.views));
    return `<div class="share">${list.map((x) => {
      const n = x.n != null ? x.n : x.views;
      return `<div class="share-row"><span class="nm" title="${esc(String(label(x)).replace(/<[^>]+>/g, ""))}">${label(x)}</span>
        <span class="n">${int(n)}${sub ? ` ・ ${sub(x)}` : ""} ・ ${fmt((n / total) * 100, 1)}%</span>
        <span class="bar"><i style="width:${((n / max) * 100).toFixed(1)}%"></i></span></div>`;
    }).join("")}</div>`;
  }

  function dailyChart(s) {
    // 補齊沒有瀏覽的日子,柱狀 = 瀏覽次數,內層細柱 = 不重複訪客
    const map = Object.fromEntries((s.daily || []).map((x) => [x.day, x]));
    const out = [];
    const d = new Date(s.range.since + "T00:00:00Z"), end = new Date(s.range.today + "T00:00:00Z");
    for (; d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10);
      out.push(map[k] || { day: k, views: 0, visitors: 0 });
    }
    return bars(out.map((x) => ({ k: x.day.slice(5).replace("-", "/"), n: x.views, u: x.visitors })), "日");
  }

  function hourChart(s) {
    const map = Object.fromEntries((s.hours || []).map((x) => [x.k, x.n]));
    return bars(Array.from({ length: 24 }, (_, h) => ({ k: `${String(h).padStart(2, "0")}:00`, n: map[h] || 0 })), "時");
  }

  function bars(list, unit) {
    const max = Math.max(1, ...list.map((x) => x.n));
    const ticks = list.length <= 8 ? list : [list[0], list[Math.floor(list.length / 2)], list[list.length - 1]];
    return `<div class="vbars" role="img" aria-label="每${unit}瀏覽次數">${list.map((x) => `<div class="col" title="${esc(x.k)}:瀏覽 ${x.n}${x.u != null ? ` ・ 訪客 ${x.u}` : ""}">
        <i style="height:${((x.n / max) * 100).toFixed(1)}%"></i>${x.u != null ? `<i class="u" style="height:${((x.u / max) * 100).toFixed(1)}%"></i>` : ""}</div>`).join("")}</div>
      <div class="vaxis">${ticks.map((x) => `<span>${esc(x.k)}</span>`).join("")}</div>`;
  }

  function table() {
    if (!rows.length) return `<p class="muted">${kw ? "沒有符合的紀錄" : "這段期間還沒有瀏覽紀錄"}</p>`;
    return `<div class="tbl-wrap"><table class="t"><thead><tr><th class="l">時間(台北)</th><th class="l">IP</th><th class="l">地區</th><th class="l">電信 / ISP</th><th class="l">裝置</th><th class="l">頁面</th><th class="l">來源</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td class="l">${tpeTime(x.ts)}</td>
        <td class="l ip"><button type="button" data-ip="${esc(x.ip)}" title="只看這個 IP">${esc(x.ip)}</button></td>
        <td class="l" style="font-family:var(--font-body)">${country(x.country)}${place(x) ? `<br><span class="muted" style="font-size:12px">${place(x)}</span>` : ""}</td>
        <td class="l" style="font-family:var(--font-body);white-space:normal;min-width:140px">${esc(x.isp || "—")}${x.asn ? ` <span class="muted" style="font-size:11px">AS${x.asn}</span>` : ""}</td>
        <td class="l" style="font-family:var(--font-body)">${esc(x.device || "")}<br><span class="muted" style="font-size:12px">${esc([x.os, x.browser].filter(Boolean).join(" ・ "))}</span></td>
        <td class="l" style="font-family:var(--font-body)">${esc(pageName(x.page))}</td>
        <td class="l" style="font-family:var(--font-body)">${esc(x.ref || "—")}</td></tr>`).join("")}
      </tbody></table></div>
      ${more ? `<p style="text-align:center;margin:12px 0 0"><button class="btn" type="button" id="admMore">載入更多</button></p>` : ""}`;
  }

  function draw() {
    const s = stats, k = s.kpi || {}, p = s.prev || {};
    const total = k.views || 0;
    const sub = document.getElementById("admSub");
    if (sub) sub.innerHTML = `${esc(s.range.since)} ~ ${esc(s.range.today)}(台北時間)・ 資料庫共 ${int((s.total || {}).n || 0)} 筆,保存 ${s.retention} 天`;
    const body = document.getElementById("admBody");
    if (!body) return;
    const optout = VLOG.optout();
    body.innerHTML = `
      <div class="kpis">${kpi("瀏覽次數", k.views || 0, p.views)}${kpi("不重複訪客", k.visitors || 0, p.visitors)}${kpi("不重複 IP", k.ips || 0, p.ips)}${kpi("來源國家/地區", k.countries || 0, p.countries)}</div>
      <div class="grid g-main" style="margin-top:16px">
        <section class="panel"><div class="ph">${days === 1 ? "今日各時段瀏覽" : "每日趨勢"}<span class="legend"><span><i></i>瀏覽</span>${days === 1 ? "" : `<span><i class="u"></i>訪客</span>`}</span></div>
          ${total ? (days === 1 ? hourChart(s) : dailyChart(s)) : `<p class="muted">尚無資料</p>`}</section>
        <section class="panel"><div class="ph">國家 / 地區 <small>瀏覽 ・ IP 數</small></div>${share(s.countries, (x) => country(x.country), total, (x) => `${x.ips} IP`)}</section>
      </div>
      <div class="grid g2" style="margin-top:16px">
        <section class="panel"><div class="ph">城市 <small>依 IP 推估,行動網路可能顯示電信機房所在地</small></div>${share(s.cities, (x) => `${country(x.country)}${place(x) ? ` ・ ${place(x)}` : ""}`, total, (x) => `${x.ips} IP`)}</section>
        <section class="panel"><div class="ph">電信 / ISP</div>${share(s.isps, (x) => esc(x.k), total, (x) => `${x.ips} IP`)}</section>
      </div>
      <div class="grid g3" style="margin-top:16px">
        <section class="panel"><div class="ph">熱門頁面</div>${share(s.pages, (x) => esc(pageName(x.k)), total)}</section>
        <section class="panel"><div class="ph">裝置</div>${share(s.devices, (x) => esc(x.k), total)}
          <div class="ph" style="margin-top:14px">作業系統</div>${share(s.os, (x) => esc(x.k), total)}</section>
        <section class="panel"><div class="ph">瀏覽器 / App</div>${share(s.browsers, (x) => esc(x.k), total)}
          <div class="ph" style="margin-top:14px">來源網站</div>${share(s.refs, (x) => esc(x.k), total)}</section>
      </div>
      ${days === 1 ? "" : `<section class="panel" style="margin-top:16px"><div class="ph">各時段分布 <small>台北時間</small></div>${total ? hourChart(s) : `<p class="muted">尚無資料</p>`}</section>`}
      <section class="panel" style="margin-top:16px">
        <div class="ph">瀏覽明細 <small>最新在前,點 IP 可篩選</small></div>
        <input class="adm-search" id="admQ" type="search" placeholder="搜尋 IP、國家代碼、城市、電信、頁面…" value="${esc(kw)}" style="margin-bottom:10px">
        <div id="admRows">${table()}</div>
      </section>
      <section class="panel" style="margin-top:16px">
        <label class="switch"><input type="checkbox" id="admOpt" ${optout ? "checked" : ""}> 這台裝置的瀏覽不列入統計</label>
        <p class="muted" style="margin:6px 0 0;font-size:12px">建議在自己的手機與電腦都勾選,統計才不會把你自己算進去。設定只存在這個瀏覽器。</p>
      </section>`;
    bindRows();
    let tmr;
    document.getElementById("admQ").addEventListener("input", (e) => {
      clearTimeout(tmr);
      tmr = setTimeout(() => { kw = e.target.value.trim(); searchRows(); }, 300);
    });
    document.getElementById("admOpt").addEventListener("change", (e) => store.set("vlog_optout", e.target.checked));
  }

  function bindRows() {
    const box = document.getElementById("admRows");
    if (!box) return;
    box.querySelectorAll("button[data-ip]").forEach((b) => b.addEventListener("click", () => {
      kw = b.dataset.ip;
      document.getElementById("admQ").value = kw;
      searchRows();
    }));
    const m = document.getElementById("admMore");
    if (m) m.addEventListener("click", () => {
      m.disabled = true; m.textContent = "載入中…";
      api(`/admin/visits?days=${days}&q=${encodeURIComponent(kw)}&before=${rows[rows.length - 1].id}`).then((r) => r.json()).then((v) => {
        rows = rows.concat(v.rows || []); more = !!v.more; box.innerHTML = table(); bindRows();
      }).catch(() => { m.disabled = false; m.textContent = "載入更多"; });
    });
  }

  function searchRows() {
    const box = document.getElementById("admRows");
    api(`/admin/visits?days=${days}&q=${encodeURIComponent(kw)}`).then((r) => r.json()).then((v) => {
      rows = v.rows || []; more = !!v.more;
      if (box) { box.innerHTML = table(); bindRows(); }
    }).catch(() => {});
  }

  function exportCsv() {
    const b = document.getElementById("admCsv");
    b.disabled = true; b.textContent = "匯出中…";
    api(`/admin/export?days=${days}`).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      const name = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [])[1] || "visits.csv";
      return r.blob().then((blob) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      });
    }).catch((e) => alert("匯出失敗:" + e.message)).finally(() => { b.disabled = false; b.textContent = "匯出 CSV"; });
  }

  window.TWSAdmin = { render };
})();
