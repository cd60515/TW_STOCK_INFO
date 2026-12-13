/* 台股戰情室 前端:讀取 dashboard.json(或單檔報告內嵌資料),以 hash 路由切換各頁。 */
(function () {
  "use strict";
  const $app = document.getElementById("app");
  let D = null;
  let charts = [];

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, d = 2) => (v == null || isNaN(v) ? "—" : Number(v).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const int = (v) => fmt(v, 0);
  const cls = (v) => (v == null ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat");
  const pct = (v, d = 2) => (v == null ? "—" : `<span class="${cls(v)}">${v > 0 ? "+" : ""}${fmt(v, d)}%</span>`);
  const signed = (v, d = 0) => (v == null ? "—" : `<span class="${cls(v)}">${v > 0 ? "+" : ""}${fmt(v, d)}</span>`);
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 無法儲存時僅本次有效 */ } },
  };
  const stockByCode = (c) => D.stocks.find((s) => s.code === c);
  const quoteUrl = (c) => `https://tw.stock.yahoo.com/quote/${encodeURIComponent(c)}`;
  const chip = (label, c) => `<span class="chip ${c}">${esc(label)}</span>`;

  function md(text) {
    // 摘要只用到 ### 標題、- 條列、**粗體**
    let html = "", inList = false;
    for (const raw of (text || "").split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const inline = esc(line).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
      if (line.startsWith("- ") || line.startsWith("• ")) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += `<li>${inline.slice(2)}</li>`;
        continue;
      }
      if (inList) { html += "</ul>"; inList = false; }
      if (line.startsWith("#")) html += `<h3>${inline.replace(/^#+\s*/, "")}</h3>`;
      else html += `<p>${inline}</p>`;
    }
    return html + (inList ? "</ul>" : "");
  }

  function destroyCharts() { charts.forEach((c) => { try { c.remove(); } catch (e) {} }); charts = []; }

  // ---------------------------------------------------------------- charts (lightweight-charts)
  function baseChart(el, opts = {}) {
    const LC = window.LightweightCharts;
    if (!LC) { el.innerHTML = '<p class="empty">圖表元件載入失敗(需要網路連線)</p>'; return null; }
    const ch = LC.createChart(el, {
      autoSize: true,
      layout: { background: { type: "solid", color: "transparent" }, textColor: css("--muted"), fontFamily: "IBM Plex Mono, monospace", fontSize: 11 },
      grid: { vertLines: { color: css("--soft") }, horzLines: { color: css("--soft") } },
      rightPriceScale: { borderColor: css("--line") },
      timeScale: { borderColor: css("--line"), rightOffset: 3, minBarSpacing: 2 },
      crosshair: { mode: 0 },
      localization: { locale: "zh-TW" },
      ...opts,
    });
    charts.push(ch);
    return ch;
  }
  const toLine = (S, key) => S.date.map((t, i) => (S[key][i] == null ? { time: t } : { time: t, value: S[key][i] }));

  function priceChart(el, S, { candles = true, mas = [5, 20, 60], bb = false, volume = true } = {}) {
    const ch = baseChart(el);
    if (!ch) return null;
    const up = css("--up"), dn = css("--down");
    if (candles) {
      const s = ch.addCandlestickSeries({ upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn, priceLineVisible: false });
      s.setData(S.date.map((t, i) => ({ time: t, open: S.open[i], high: S.high[i], low: S.low[i], close: S.close[i] })));
    } else {
      const s = ch.addAreaSeries({ lineColor: css("--accent"), topColor: css("--accent-soft"), bottomColor: "transparent", lineWidth: 2, priceLineVisible: false });
      s.setData(toLine(S, "close"));
    }
    const maColors = { 5: "#e8a33d", 10: "#9b6dd6", 20: "#3f86e0", 60: "#d6609b", 120: "#5aa69a", 240: "#8a8f99" };
    mas.forEach((m) => {
      const [n, color] = Array.isArray(m) ? m : [m, maColors[m]];  // 可傳 [天數, 顏色] 自訂顏色
      const l = ch.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      l.setData(toLine(S, "ma" + n));
    });
    if (bb) {
      ["bb_up", "bb_dn"].forEach((k) => {
        const l = ch.addLineSeries({ color: css("--muted"), lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        l.setData(toLine(S, k));
      });
    }
    if (volume && S.vol_lots.some((v) => v)) {
      const v = ch.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      ch.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      v.setData(S.date.map((t, i) => ({ time: t, value: S.vol_lots[i] || 0, color: (S.close[i] >= (S.open[i] ?? S.close[i]) ? up : dn) + "66" })));
      ch.priceScale("right").applyOptions({ scaleMargins: { top: 0.06, bottom: 0.24 } });
    }
    const n = S.date.length;
    ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 2 });
    return ch;
  }

  function indicatorChart(el, S, kind) {
    const ch = baseChart(el, { timeScale: { visible: false } });
    if (!ch) return null;
    const line = (key, color) => { const l = ch.addLineSeries({ color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true }); l.setData(toLine(S, key)); return l; };
    if (kind === "kd") {
      const k = line("k", "#e8a33d"); line("d", "#3f86e0");
      [80, 20].forEach((p) => k.createPriceLine({ price: p, color: css("--line"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
    } else if (kind === "rsi") {
      const r = line("rsi", "#9b6dd6");
      [70, 30].forEach((p) => r.createPriceLine({ price: p, color: css("--line"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
    } else {
      const h = ch.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
      h.setData(S.date.map((t, i) => (S.osc[i] == null ? { time: t } : { time: t, value: S.osc[i], color: S.osc[i] >= 0 ? css("--up") : css("--down") })));
      line("dif", "#e8a33d"); line("dea", "#3f86e0");
    }
    return ch;
  }

  function syncCharts(a, b) {
    if (!a || !b) return;
    let lock = false;
    const link = (src, dst) => src.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (lock || !r) return; lock = true; dst.timeScale().setVisibleLogicalRange(r); lock = false;
    });
    link(a, b); link(b, a);
    const r = a.timeScale().getVisibleLogicalRange();
    if (r) b.timeScale().setVisibleLogicalRange(r);
  }

  // 簡易正負長條圖(法人買賣超)
  function barsSVG(rows, keys, { height = 150, unit = "" } = {}) {
    if (!rows.length) return '<p class="empty">尚無資料</p>';
    const W = 640, H = height, padL = 46, padB = 18, padT = 8;
    const totals = rows.map((r) => keys.reduce((s, k) => s + (r[k.key] || 0), 0));
    const vals = rows.flatMap((r) => keys.map((k) => r[k.key] || 0)).concat(totals);
    const max = Math.max(1, ...vals.map(Math.abs));
    const y = (v) => padT + (H - padT - padB) / 2 - (v / max) * (H - padT - padB) / 2;
    const bw = (W - padL - 4) / rows.length;
    const sub = Math.max(1, (bw - 3) / keys.length);
    let g = `<line x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" stroke-opacity=".25"/>`;
    [max, -max].forEach((v) => { g += `<text x="${padL - 4}" y="${y(v) + 3}" text-anchor="end">${fmt(v, Math.abs(max) < 10 ? 1 : 0)}${unit}</text>`; });
    g += `<text x="${padL - 4}" y="${y(0) + 3}" text-anchor="end">0</text>`;
    rows.forEach((r, i) => {
      keys.forEach((k, j) => {
        const v = r[k.key] || 0;
        const x = padL + i * bw + 1.5 + j * sub;
        g += `<rect x="${x.toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" width="${(sub - 0.6).toFixed(1)}" height="${Math.max(0.6, Math.abs(y(v) - y(0))).toFixed(1)}" fill="${k.color}"><title>${esc(r.date)} ${k.label} ${fmt(v, 1)}${unit}</title></rect>`;
      });
    });
    const step = Math.ceil(rows.length / 6);
    rows.forEach((r, i) => { if (i % step === 0 || i === rows.length - 1) g += `<text x="${(padL + i * bw + bw / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(r.date.slice(5))}</text>`; });
    const legend = keys.map((k) => `<span><i style="background:${k.color}"></i>${k.label}</span>`).join("");
    return `<div class="legend">${legend}</div><svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="買賣超長條圖" style="color:var(--ink)">${g}</svg>`;
  }

  function lineSVG(points, { height = 90, color = "var(--accent)", unit = "" } = {}) {
    const pts = points.filter((p) => p.v != null);
    if (pts.length < 2) return '<p class="empty">資料累積中</p>';
    const W = 640, H = height, padL = 46, padB = 16, padT = 8;
    const vs = pts.map((p) => p.v), mn = Math.min(...vs), mx = Math.max(...vs), span = mx - mn || 1;
    const x = (i) => padL + (i / (pts.length - 1)) * (W - padL - 6);
    const y = (v) => padT + (1 - (v - mn) / span) * (H - padT - padB);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    const area = `${d}L${x(pts.length - 1).toFixed(1)},${H - padB}L${padL},${H - padB}Z`;
    const last = pts[pts.length - 1];
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="趨勢圖">
      <path d="${area}" fill="${color}" fill-opacity=".12"/><path d="${d}" fill="none" stroke="${color}" stroke-width="1.8"/>
      <circle cx="${x(pts.length - 1)}" cy="${y(last.v)}" r="3.5" fill="${color}"/>
      <text x="${padL - 4}" y="${y(mx) + 3}" text-anchor="end">${fmt(mx, 0)}${unit}</text><text x="${padL - 4}" y="${y(mn) + 3}" text-anchor="end">${fmt(mn, 0)}${unit}</text>
      <text x="${padL}" y="${H - 3}">${esc(pts[0].date.slice(5))}</text><text x="${W - 6}" y="${H - 3}" text-anchor="end">${esc(last.date.slice(5))}</text></svg>`;
  }

  // ---------------------------------------------------------------- views
  function viewOverview() {
    const m = D.market, rg = m.regime, idx = m.index, br = m.breadth || {};
    const b = m.bfi[m.bfi.length - 1];
    const sectors = m.sectors || [];
    const smax = Math.max(0.5, ...sectors.map((s) => Math.abs(s.chg_pct)));
    const secRows = sectors.length > 14 ? sectors.slice(0, 7).concat(sectors.slice(-7)) : sectors;
    $app.innerHTML = `
    <section class="panel regime">
      <div><div class="label">大盤多空格局 ・ ${esc(m.date)}</div><div class="regime-label ${rg.cls}">${esc(rg.label)}</div></div>
      <div>
        <div class="row" style="justify-content:space-between"><span>多空分數 <b class="num">${fmt(rg.score, 0)}</b> / 100</span><span>建議持股水位 <b class="num">${esc(rg.exposure)}</b></span></div>
        <div class="gauge"><i style="left:${Math.max(0, Math.min(100, rg.score))}%"></i></div>
        <div class="gauge-scale"><span>空頭</span><span>盤整</span><span>多頭</span></div>
      </div>
      <ul class="sig" style="grid-column:1/-1;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${rg.notes.map((n) => `<li class="${n.type}">${esc(n.text)}</li>`).join("")}</ul>
    </section>
    <div class="grid g-main">
      <section class="panel">
        <div class="ph"><span>加權指數 <span class="idx-num ${cls(idx.chg)}" style="margin-left:8px">${fmt(idx.close)}</span> <span class="num ${cls(idx.chg)}">${idx.chg > 0 ? "▲" : idx.chg < 0 ? "▼" : ""}${fmt(Math.abs(idx.chg))} (${idx.chg_pct > 0 ? "+" : ""}${fmt(idx.chg_pct)}%)</span></span>
          <small>月線 ${fmt(idx.ma20, 0)} ・ 季線 ${fmt(idx.ma60, 0)} ・ KD ${fmt(idx.k, 0)}/${fmt(idx.d, 0)} ・ RSI ${fmt(idx.rsi, 0)}</small></div>
        <div class="legend"><span><i style="background:#e8a33d"></i>MA5</span><span><i style="background:#3f86e0"></i>MA20</span><span><i style="background:#d6609b"></i>MA60</span></div>
        <div id="idxChart" class="chart-box" style="height:320px"></div>
        <div class="kv" style="margin-top:12px">
          <div><span class="label">上漲 / 下跌家數</span><b><span class="up">${int(br.up)}</span> / <span class="down">${int(br.down)}</span></b></div>
          <div><span class="label">漲停 / 跌停</span><b><span class="up">${int(br.limit_up)}</span> / <span class="down">${int(br.limit_down)}</span></b></div>
          <div><span class="label">上市成交值</span><b>${int(br.turnover)} 億</b></div>
          <div><span class="label">外資買賣超</span><b>${b ? signed(b.foreign, 1) + " 億" : "—"}</b></div>
          <div><span class="label">投信買賣超</span><b>${b ? signed(b.trust, 1) + " 億" : "—"}</b></div>
          <div><span class="label">自營商買賣超</span><b>${b ? signed(b.dealer, 1) + " 億" : "—"}</b></div>
        </div>
      </section>
      <section class="panel brief">
        <div class="ph"><span>盤後重點</span>${D.brief.source === "ai" ? chip("Claude AI 撰寫", "ai") : chip("規則式摘要", "neutral")}</div>
        ${md(D.brief.text)}
      </section>
    </div>
    <div class="grid g2">
      <section class="panel"><h2>三大法人買賣超 <small>單位:億元,近 20 日</small></h2>
        ${barsSVG(m.bfi, [{ key: "foreign", label: "外資", color: "#3f86e0" }, { key: "trust", label: "投信", color: "#e8a33d" }, { key: "dealer", label: "自營商", color: "#9b6dd6" }], { unit: "" })}
        <div class="ph" style="margin-top:12px"><span style="font-size:13px">大盤融資餘額</span><small>單位:億元,融資增加代表散戶槓桿升溫</small></div>
        ${lineSVG(m.margin.map((x) => ({ date: x.date, v: x.value })), { color: "var(--warn)" })}
      </section>
      <section class="panel"><h2>類股強弱 <small>依成交值加權漲跌幅;右欄為外資買賣超(億)</small></h2>
        <div class="hbars">${secRows.map((s) => {
          const w = (Math.abs(s.chg_pct) / smax) * 50;
          const left = s.chg_pct >= 0 ? 50 : 50 - w;
          return `<div class="hbar"><span>${esc(s.name)}</span><span class="track"><i style="left:${left}%;width:${w}%;background:var(${s.chg_pct >= 0 ? "--up" : "--down"})"></i></span><span class="v">${pct(s.chg_pct)}<br><small class="${cls(s.foreign)}">${s.foreign > 0 ? "+" : ""}${fmt(s.foreign, 1)}</small></span></div>`;
        }).join("") || '<p class="empty">尚無類股資料</p>'}</div>
      </section>
    </div>
    <div class="grid g2">
      <section class="panel"><h2>成交值排行 <small>資金最集中的個股</small></h2>
        <div class="tbl-wrap"><table class="t"><thead><tr><th>股票</th><th>收盤</th><th>漲跌</th><th>成交值(億)</th><th>外資(張)</th></tr></thead><tbody>
        ${m.top_turnover.map((r) => `<tr${rowAttr(r.code)}><td>${nameCell(r.code, r.name)}</td><td>${fmt(r.close)}</td><td>${pct(r.chg_pct)}</td><td>${fmt(r.turnover, 1)}</td><td>${signed(r.foreign)}</td></tr>`).join("")}
        </tbody></table></div></section>
      <section class="panel"><h2>市場新聞 <small>標題情緒為關鍵字判讀,僅供快速篩選</small></h2>${newsList(m.news.slice(0, 14))}</section>
    </div>`;
    const ch = priceChart(document.getElementById("idxChart"), m.index_series, { mas: [5, 20, 60], volume: false });
    if (ch) ch.timeScale().setVisibleLogicalRange({ from: m.index_series.date.length - 160, to: m.index_series.date.length + 2 });
    bindGo();
  }

  function newsList(items) {
    if (!items || !items.length) return '<p class="empty">暫無新聞</p>';
    const t = { pos: "利多", neg: "利空", neu: "中性" };
    return `<ul class="news">${items.map((n) => `<li><span class="tone ${n.tone}">${t[n.tone]}</span><div><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><div class="meta">${esc(n.source)} ・ ${esc(n.time)}</div></div></li>`).join("")}</ul>`;
  }

  // 自選股:整列可點進個股頁;其他股票:名稱連到 Yahoo 股市(新分頁)
  const nameCell = (code, name) => stockByCode(code)
    ? `<span class="cd">${esc(code)}</span><span class="nm">${esc(name)}</span>`
    : `<a href="${quoteUrl(code)}" target="_blank" rel="noopener"><span class="cd">${esc(code)}</span><span class="nm">${esc(name)}</span></a>`;
  const rowAttr = (code) => (stockByCode(code) ? ` class="click" data-go="${esc(code)}"` : "");
  function bindGo() {
    $app.querySelectorAll("[data-go]").forEach((el) => el.addEventListener("click", () => {
      location.hash = "stock-" + el.getAttribute("data-go");
    }));
  }

  let wlSort = store.get("wlSort", { key: "score", dir: -1 });
  function viewWatchlist() {
    const cols = [
      { key: "name", label: "股票", l: true }, { key: "close", label: "收盤" }, { key: "chg_pct", label: "漲跌%" },
      { key: "chg5", label: "5日%" }, { key: "chg20", label: "20日%" }, { key: "score", label: "評分" }, { key: "rating", label: "評等" },
      { key: "f5", label: "外資5日" }, { key: "t5", label: "投信5日" }, { key: "k", label: "K值" }, { key: "rsi", label: "RSI" }, { key: "sig", label: "重點訊號", l: true },
    ];
    const rows = D.stocks.map((s) => ({ ...s, f5: s.chips?.foreign5 ?? null, t5: s.chips?.trust5 ?? null }));
    rows.sort((a, b) => {
      const va = a[wlSort.key], vb = b[wlSort.key];
      if (va == null) return 1; if (vb == null) return -1;
      return (va > vb ? 1 : va < vb ? -1 : 0) * wlSort.dir;
    });
    const counts = { bull: D.stocks.filter((s) => s.score >= 58).length, neu: D.stocks.filter((s) => s.score >= 42 && s.score < 58).length, bear: D.stocks.filter((s) => s.score < 42).length };
    $app.innerHTML = `
    <section class="panel">
      <div class="ph"><span>自選股評分總表 <small>點欄位排序、點股票看完整分析</small></span>
        <small>偏多 <b class="up num">${counts.bull}</b> ・ 中性 <b class="num">${counts.neu}</b> ・ 偏空 <b class="down num">${counts.bear}</b></small></div>
      <div class="tbl-wrap"><table class="t"><thead><tr>${cols.map((c) => `<th class="${c.l ? "l " : ""}${c.key !== "sig" ? "sortable" : ""}" data-k="${c.key}">${c.label}${wlSort.key === c.key ? (wlSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((s) => {
        const top = s.signals.filter((x) => x.type !== "info").slice(0, 2).map((x) => `<span class="${x.type === "bull" ? "up" : "down"}">●</span> ${esc(x.text)}`).join("<br>") || "—";
        return `<tr class="click" data-go="${esc(s.code)}"><td><span class="cd">${esc(s.code)}</span><span class="nm">${esc(s.name)}</span></td>
          <td>${fmt(s.close)}</td><td>${pct(s.chg_pct)}</td><td>${pct(s.chg5, 1)}</td><td>${pct(s.chg20, 1)}</td>
          <td><span class="scorebar"><b>${fmt(s.score, 0)}</b><span><i style="width:${s.score}%"></i></span></span></td>
          <td>${chip(s.rating, s.rating_cls)}</td><td>${signed(s.f5)}</td><td>${signed(s.t5)}</td><td>${fmt(s.k, 0)}</td><td>${fmt(s.rsi, 0)}</td><td class="txt">${top}</td></tr>`;
      }).join("")}</tbody></table></div>
    </section>
    <section class="panel"><h2>如何修改自選股</h2><p class="muted" style="margin:0">在 GitHub repo 編輯 <code class="num">stock_dashboard/watchlist.json</code>,加入或刪除 <code class="num">{"code": "2330", "name": "台積電", "market": "TWSE"}</code> 並 commit,系統會自動重新抓資料並更新網站(約 3~6 分鐘)。上櫃股票 market 請填 <code class="num">TPEX</code>。</p></section>`;
    $app.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
      const k = th.getAttribute("data-k");
      wlSort = { key: k, dir: wlSort.key === k ? -wlSort.dir : (k === "name" ? 1 : -1) };
      store.set("wlSort", wlSort);
      viewWatchlist();
    }));
    bindGo();
  }

  let indKind = store.get("indKind", "kd");
  let showBB = store.get("showBB", false);
  function viewStock(code) {
    const s = stockByCode(code) || D.stocks[0];
    if (!s) { $app.innerHTML = '<p class="empty">尚無自選股資料</p>'; return; }
    store.set("lastStock", s.code);
    const c = s.chips, p = s.plan, v = s.valuation || {}, rv = s.revenue || {};
    const bearish = s.score < 42;
    const groups = {};
    s.breakdown.forEach((b) => { (groups[b.group] = groups[b.group] || []).push(b); });
    const meters = [["技術面", s.parts.tech], ["籌碼面", s.parts.chips], ["消息面", s.parts.news], ["基本面", s.parts.fundamental]];
    const chipRows = c ? c.series.slice(-30) : [];
    $app.innerHTML = `
    <div class="picker">${D.stocks.map((x) => `<button type="button" data-code="${esc(x.code)}" class="${x.code === s.code ? "on" : ""}">${esc(x.name)}</button>`).join("")}</div>
    <section class="panel">
      <div class="stock-head">
        <div><div class="stock-title">${esc(s.name)}<span class="cd">${esc(s.code)}${s.industry ? " ・ " + esc(s.industry) : ""}</span></div>
          <div class="row" style="margin-top:6px">${chip(s.rating, s.rating_cls)}<span class="muted">綜合評分 <b class="num" style="color:var(--ink)">${fmt(s.score, 1)}</b> / 100</span><span class="muted">資料日 ${esc(s.date)}</span></div></div>
        <div style="text-align:right"><div class="stock-price ${cls(s.chg)}">${fmt(s.close)}</div><div class="num">${signed(s.chg, 2)} (${pct(s.chg_pct)})</div></div>
      </div>
      <div class="meters" style="margin-top:14px">${meters.map(([n, val]) => `<div class="meter"><span class="label">${n}</span><b>${val == null ? "—" : fmt(val, 0)}</b><span class="bar"><i style="width:${val || 0}%"></i></span></div>`).join("")}</div>
      <p class="view" style="margin-top:14px">${esc(s.view)}</p>
    </section>
    <section class="panel">
      <div class="ph"><span>K 線與技術指標</span>
        <span class="seg"><button type="button" data-bb class="${showBB ? "on" : ""}">布林通道</button>
        ${[["kd", "KD"], ["macd", "MACD"], ["rsi", "RSI"]].map(([k, l]) => `<button type="button" data-ind="${k}" class="${indKind === k ? "on" : ""}">${l}</button>`).join("")}</span></div>
      <div class="legend"><span><i style="background:#e8a33d"></i>MA5 ${fmt(s.series.ma5.at(-1))}</span><span><i style="background:#9b6dd6"></i>MA10 ${fmt(s.series.ma10.at(-1))}</span><span><i style="background:#3f86e0"></i>MA20 ${fmt(s.series.ma20.at(-1))}</span><span><i style="background:#d6609b"></i>MA60 ${fmt(s.series.ma60.at(-1))}</span><span><i style="background:#5aa69a"></i>MA120 ${fmt(s.series.ma120.at(-1))}</span></div>
      <div id="pxChart" class="chart-box"></div>
      <div class="legend">${indKind === "kd" ? `<span><i style="background:#e8a33d"></i>K ${fmt(s.k, 1)}</span><span><i style="background:#3f86e0"></i>D ${fmt(s.d, 1)}</span>` : indKind === "rsi" ? `<span><i style="background:#9b6dd6"></i>RSI(14) ${fmt(s.rsi, 1)}</span>` : `<span><i style="background:#e8a33d"></i>DIF</span><span><i style="background:#3f86e0"></i>MACD</span><span>柱狀 OSC ${fmt(s.osc)}</span>`}</div>
      <div id="indChart" class="chart-sub"></div>
    </section>
    <div class="grid g2">
      <section class="panel plan">
        <div class="ph"><span>交易計畫</span>${chip(p.stance, s.rating_cls)}</div>
        <div>${esc(p.entry)}</div>
        <div class="levels">
          <div class="lv stop"><span class="label">${bearish ? "持有者停損" : "停損參考"}</span><b>${fmt(p.stop)}</b><small>${p.stop_pct}%</small></div>
          <div class="lv tgt"><span class="label">${bearish ? "反彈壓力" : "第一目標"}</span><b>${fmt(p.target1)}</b><small>+${p.target1_pct}%</small></div>
          <div class="lv tgt"><span class="label">${bearish ? "次壓力" : "第二目標"}</span><b>${fmt(p.target2)}</b><small>+${p.target2_pct}%</small></div>
        </div>
        <div class="kv">
          <div><span class="label">風險報酬比</span><b>${p.rr == null ? "—" : "1 : " + fmt(p.rr, 2)}</b></div>
          <div><span class="label">ATR(日波動)</span><b>${fmt(p.atr)} <small class="muted">${p.atr_pct}%</small></b></div>
          <div><span class="label">支撐</span><b style="font-size:13px">${p.supports.map((x) => fmt(x)).join(" / ") || "—"}</b></div>
          <div><span class="label">壓力</span><b style="font-size:13px">${p.resistances.map((x) => fmt(x)).join(" / ") || "—"}</b></div>
          <div><span class="label">52 週高 / 低</span><b style="font-size:13px">${fmt(s.high52)} / ${fmt(s.low52)}</b></div>
        </div>
        ${sizer(s)}
      </section>
      <section class="panel"><h2>今日訊號 <small>紅=偏多、綠=偏空、黃=提醒</small></h2>
        <ul class="sig">${s.signals.map((x) => `<li class="${x.type}">${esc(x.text)}</li>`).join("") || '<li class="info">今日無特別訊號</li>'}</ul></section>
    </div>
    <div class="grid g2">
      <section class="panel"><h2>法人籌碼 <small>單位:張,近 30 個交易日</small></h2>
        ${c ? `<div class="kv" style="margin-bottom:8px">
          <div><span class="label">外資 5 日 / 20 日</span><b>${signed(c.foreign5)} / ${signed(c.foreign20)}</b></div>
          <div><span class="label">投信 5 日 / 20 日</span><b>${signed(c.trust5)} / ${signed(c.trust20)}</b></div>
          <div><span class="label">外資連續</span><b>${c.foreign_streak > 0 ? `<span class="up">買 ${c.foreign_streak} 日</span>` : c.foreign_streak < 0 ? `<span class="down">賣 ${-c.foreign_streak} 日</span>` : "—"}</b></div>
          <div><span class="label">投信連續</span><b>${c.trust_streak > 0 ? `<span class="up">買 ${c.trust_streak} 日</span>` : c.trust_streak < 0 ? `<span class="down">賣 ${-c.trust_streak} 日</span>` : "—"}</b></div>
          <div><span class="label">外資買超佔量</span><b>${c.foreign5_pct_vol == null ? "—" : pct(c.foreign5_pct_vol, 1)}</b></div>
          <div><span class="label">外資持股比</span><b>${c.foreign_hold == null ? "—" : fmt(c.foreign_hold) + "%"} ${c.foreign_hold_chg != null ? `<small>${signed(c.foreign_hold_chg, 2)}</small>` : ""}</b></div>
        </div>
        ${barsSVG(chipRows, [{ key: "foreign", label: "外資", color: "#3f86e0" }, { key: "trust", label: "投信", color: "#e8a33d" }, { key: "dealer", label: "自營商", color: "#9b6dd6" }])}` : '<p class="empty">上櫃股票/ETF 暫無三大法人資料</p>'}
      </section>
      <section class="panel"><h2>融資融券 <small>融資=散戶槓桿;券資比高具軋空潛力</small></h2>
        ${c && c.margin != null ? `<div class="kv" style="margin-bottom:8px">
          <div><span class="label">融資餘額</span><b>${int(c.margin)} 張</b></div>
          <div><span class="label">融資 5 日增減</span><b>${pct(c.margin_chg5)}</b></div>
          <div><span class="label">融券餘額</span><b>${int(c.short)} 張</b></div>
          <div><span class="label">券資比</span><b>${c.short_ratio == null ? "—" : fmt(c.short_ratio, 1) + "%"}</b></div></div>
          ${lineSVG(c.series.map((x) => ({ date: x.date, v: x.margin })), { color: "var(--warn)" })}` : '<p class="empty">暫無融資融券資料</p>'}
      </section>
    </div>
    <div class="grid g2">
      <section class="panel"><h2>訊號歷史勝率 <small>本股近兩年同一訊號出現後的表現</small></h2>
        <div class="tbl-wrap"><table class="t"><thead><tr><th>訊號</th><th>次數</th><th>5日勝率</th><th>10日勝率</th><th>10日均報酬</th><th>20日勝率</th></tr></thead><tbody>
        ${s.backtest.map((b) => `<tr${b.active ? ' style="background:var(--accent-soft)"' : ""}><td class="l" style="font-family:var(--font-body)"><span class="${b.side === "bull" ? "up" : "down"}">●</span> ${esc(b.name)}${b.active ? " ・今日" : ""}</td><td>${b.count}</td><td>${b.win5 == null ? "—" : b.win5 + "%"}</td><td>${b.win10 == null ? "—" : b.win10 + "%"}</td><td>${pct(b.avg10)}</td><td>${b.win20 == null ? "—" : b.win20 + "%"}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="muted" style="font-size:12px;margin:8px 0 0">多方訊號以「之後上漲」為勝、空方訊號以「之後下跌」為勝。樣本少於 5 次時參考價值有限。</p></section>
      <section class="panel"><h2>基本面</h2>
        <div class="kv">
          <div><span class="label">本益比</span><b>${fmt(v.pe, 1)}</b></div><div><span class="label">殖利率</span><b>${v.yield == null ? "—" : fmt(v.yield) + "%"}</b></div>
          <div><span class="label">股價淨值比</span><b>${fmt(v.pb)}</b></div><div><span class="label">月營收 ${esc(rv.ym || "")}</span><b>${rv.rev == null ? "—" : fmt(rv.rev, 1) + " 億"}</b></div>
          <div><span class="label">營收月增</span><b>${pct(rv.mom, 1)}</b></div><div><span class="label">營收年增</span><b>${pct(rv.yoy, 1)}</b></div>
          <div><span class="label">累計營收年增</span><b>${pct(rv.cum_yoy, 1)}</b></div>
          <div><span class="label">漲跌 5/20/60/240 日</span><b style="font-size:12.5px">${pct(s.chg5, 1)} ${pct(s.chg20, 1)} ${pct(s.chg60, 1)} ${pct(s.chg240, 1)}</b></div>
        </div>
        <h2 style="margin-top:16px">評分明細</h2>
        <div class="tbl-wrap"><table class="t"><tbody>${Object.entries(groups).map(([g, items]) => items.map((b, i) => `<tr><td class="l muted" style="font-family:var(--font-body)">${i === 0 ? g : ""}</td><td class="l" style="font-family:var(--font-body)">${esc(b.label)}</td><td>${fmt(b.pts, 1)} / ${b.max}</td></tr>`).join("")).join("")}</tbody></table></div>
      </section>
    </div>
    <section class="panel"><h2>${esc(s.name)} 相關新聞 <small>近 7 日 ・ 情緒 ${esc(s.news_summary.label)}(正面 ${s.news_summary.pos || 0}、負面 ${s.news_summary.neg || 0})</small></h2>${newsList(s.news)}
      <p style="margin:8px 0 0;font-size:13px"><a href="${quoteUrl(s.code)}" target="_blank" rel="noopener">在 Yahoo 股市查看即時報價 →</a></p></section>`;

    const pc = priceChart(document.getElementById("pxChart"), s.series, { mas: [5, 10, 20, 60, 120], bb: showBB });
    const ic = indicatorChart(document.getElementById("indChart"), s.series, indKind);
    syncCharts(pc, ic);
    $app.querySelectorAll("[data-code]").forEach((b) => b.addEventListener("click", () => { location.hash = "stock-" + b.getAttribute("data-code"); }));
    $app.querySelectorAll("[data-ind]").forEach((b) => b.addEventListener("click", () => { indKind = b.getAttribute("data-ind"); store.set("indKind", indKind); viewStock(s.code); }));
    $app.querySelector("[data-bb]").addEventListener("click", () => { showBB = !showBB; store.set("showBB", showBB); viewStock(s.code); });
    bindSizer(s);
  }

  function sizer(s) {
    const cap = store.get("capital", 1000000), risk = store.get("riskPct", 1);
    return `<div style="border-top:1px solid var(--line);padding-top:10px">
      <div class="label" style="margin-bottom:6px">部位計算機:依「最多可承受虧損」反推可買張數</div>
      <form class="row" id="sizer">
        <label class="field" for="szCap">總資金(元)<input id="szCap" type="number" min="0" step="10000" value="${cap}"></label>
        <label class="field" for="szRisk">單筆風險 %<input id="szRisk" type="number" min="0.1" max="10" step="0.1" value="${risk}" style="width:80px"></label>
        <label class="field" for="szEntry">進場價<input id="szEntry" type="number" step="0.01" value="${s.close}" style="width:96px"></label>
        <label class="field" for="szStop">停損價<input id="szStop" type="number" step="0.01" value="${s.plan.stop}" style="width:96px"></label>
      </form>
      <div class="calc-out" id="szOut" style="margin-top:8px"></div></div>`;
  }
  function bindSizer() {
    const f = document.getElementById("sizer");
    if (!f) return;
    const calc = () => {
      const cap = +document.getElementById("szCap").value, risk = +document.getElementById("szRisk").value;
      const entry = +document.getElementById("szEntry").value, stop = +document.getElementById("szStop").value;
      store.set("capital", cap); store.set("riskPct", risk);
      const out = document.getElementById("szOut");
      if (!(cap > 0 && entry > 0 && stop > 0) || stop >= entry) { out.innerHTML = '<span class="muted">停損價需低於進場價</span>'; return; }
      const maxLoss = cap * risk / 100, perShare = entry - stop;
      let shares = Math.floor(maxLoss / perShare);
      shares = Math.min(shares, Math.floor(cap / entry));
      const lots = Math.floor(shares / 1000), odd = shares % 1000;
      out.innerHTML = `最多可虧 <b>${int(maxLoss)}</b> 元 → 可買 <b>${int(shares)}</b> 股(<b>${lots}</b> 張${odd ? ` + ${odd} 股零股` : ""}),投入約 <b>${int(shares * entry)}</b> 元,佔資金 <b>${fmt(shares * entry / cap * 100, 1)}%</b>`;
    };
    f.addEventListener("input", calc);
    f.addEventListener("submit", (e) => e.preventDefault());
    calc();
  }

  let radarKey = store.get("radarKey", null);
  function viewRadar() {
    const screens = D.screens || [];
    if (!screens.length) { $app.innerHTML = '<section class="panel"><p class="empty">選股資料累積中(需要至少一個交易日的全市場資料)</p></section>'; return; }
    const cur = screens.find((x) => x.key === radarKey) || screens[0];
    $app.innerHTML = `
    <section class="panel">
      <div class="ph"><span>選股雷達 <small>每日掃描全體上市股票</small></span></div>
      <div class="radar-tabs seg">${screens.map((x) => `<button type="button" data-rk="${x.key}" class="${x.key === cur.key ? "on" : ""}">${esc(x.title)} <span class="num" style="opacity:.7">${x.rows.length}</span></button>`).join("")}</div>
      <p class="muted" style="margin:12px 0 8px">${esc(cur.desc)}</p>
      ${cur.rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>股票</th><th>收盤</th><th>漲跌</th><th>成交值(億)</th><th>${esc(cur.rows[0].mlabel)}</th><th></th></tr></thead><tbody>
      ${cur.rows.map((r) => `<tr${rowAttr(r.code)}><td>${nameCell(r.code, r.name)}</td><td>${fmt(r.close)}</td><td>${pct(r.chg_pct)}</td><td>${fmt(r.turnover, 1)}</td><td><b>${fmt(r.metric, Number.isInteger(r.metric) ? 0 : 2)}</b></td><td class="muted" style="font-family:var(--font-body);font-size:12px">${stockByCode(r.code) ? "看分析 →" : `<a href="${quoteUrl(r.code)}" target="_blank" rel="noopener">Yahoo →</a>`}</td></tr>`).join("")}
      </tbody></table></div>` : '<p class="empty">今日沒有符合條件的股票</p>'}
    </section>
    <section class="panel"><h2>使用建議</h2><ul class="sig">
      <li class="info">雷達是「找候選名單」的工具:挑出有興趣的股票後,加入自選股讓系統做完整技術、籌碼、消息評分。</li>
      <li class="info">「土洋同買」「投信連買」偏向波段;「爆量長紅」偏向短線,隔日容易震盪,適合等拉回。</li>
      <li class="info">「高息低估」適合存股或防禦配置,但仍需確認獲利是否穩定、殖利率是否來自一次性配息。</li>
    </ul></section>`;
    $app.querySelectorAll("[data-rk]").forEach((b) => b.addEventListener("click", () => { radarKey = b.getAttribute("data-rk"); store.set("radarKey", radarKey); viewRadar(); }));
    bindGo();
  }

  // ---------------------------------------------------------------- 飆股專區
  const SURGE_CHIP = { buyzone: "bull2", breakout: "bull2", consolidating: "bull", running: "warn", early: "neutral", lowvol: "neutral", overhead: "neutral", pullback: "bull", failed: "bear" };
  // 飆股 K 線週期:日 K 看缺口與買點,週 K / 月 K 看上方有沒有大均線壓力
  const SURGE_K = {
    D: { name: "日K", key: "series", show: 120, mas: [[5, "MA5", "#e8a33d"], [20, "月線", "#3f86e0"], [60, "季線", "#d6609b"], [120, "半年線", "#5aa69a"], [240, "年線", "#8a8f99"]] },
    W: { name: "週K", key: "series_w", show: 80, mas: [[13, "13週≈季線", "#d6609b"], [26, "26週≈半年線", "#5aa69a"], [52, "52週≈年線", "#8a8f99"]] },
    M: { name: "月K", key: "series_m", show: 84, mas: [[3, "3月(季線)", "#d6609b"], [6, "6月(半年線)", "#5aa69a"], [12, "12月(年線)", "#8a8f99"], [20, "20月線", "#e8a33d"], [60, "60月線(五年線)", "#9b6dd6"]] },
  };
  let surgeK = store.get("surgeK", "D");
  let surgeTab = store.get("surgeTab", "all");
  let surgeSel = null;

  function sentiGauge(sv) {
    return `<div class="gauge senti-gauge"><i style="left:${Math.max(0, Math.min(100, sv))}%"></i></div>
      <div class="gauge-scale"><span>極度恐慌</span><span>恐慌</span><span>中性</span><span>貪婪</span><span>極度貪婪</span></div>`;
  }

  // 阿家飆股頁:上方切換「阿家精選」與「連續跳空漲停」兩套策略
  let ajiaMode = store.get("ajiaMode", "pick");
  function modeBar() {
    const A = D.ajia, Z = D.surge;
    const modes = [["pick", "阿家精選", A ? A.counts.pass : null], ["gap", "連續跳空漲停・市場溫度", Z ? Z.rows.filter((x) => !(Z.excluded || []).includes(x.status)).length : null]];
    return `<div class="mode-bar seg" role="tablist" aria-label="阿家飆股策略">${modes.map(([k, l, n]) => `<button type="button" role="tab" aria-selected="${ajiaMode === k}" data-mode="${k}" class="${ajiaMode === k ? "on" : ""}">${esc(l)}${n == null ? "" : ` <span class="num" style="opacity:.75">${n}</span>`}</button>`).join("")}</div>`;
  }
  function bindModeBar() {
    $app.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
      ajiaMode = b.getAttribute("data-mode"); store.set("ajiaMode", ajiaMode); destroyCharts(); viewAjiaPage();
    }));
  }
  function viewAjiaPage() {
    if (ajiaMode === "gap") viewSurge(); else viewAjia();
  }

  function viewSurge() {
    const Z = D.surge;
    if (!Z) { $app.innerHTML = modeBar() + '<section class="panel"><p class="empty">連續跳空漲停資料尚未產生(下一次排程執行後就會出現)</p></section>'; bindModeBar(); return; }
    const S = Z.sentiment, L = Z.status_label;
    const EX = Z.excluded || ["failed"], VR = Z.vol_rule || { lu: 0, day: 0 };
    const ok = (x) => !EX.includes(x.status);
    const isPool = surgeTab === "pool";
    const rows = Z.rows.filter((x) => surgeTab === "all" ? ok(x) : isPool ? !!x.pool : x.status === surgeTab);
    if (isPool) rows.sort((a, b) => (b.signal - a.signal) || (EX.includes(a.status) - EX.includes(b.status)) || (a.pool.days_left - b.pool.days_left));
    const volCell = (v, min) => v == null ? "—" : `<span class="${v < min ? "vol-bad" : ""}">${int(v)}</span>`;
    const maCell = (x) => !x.mas || x.mas.every((m) => m.ok == null) ? "—"
      : x.ma_over && x.ma_over.length ? `<span class="vol-bad">${x.mas.filter((m) => m.ok === false).map((m) => esc(m.label) + " " + pct(m.dist, 1).replace(/<[^>]+>/g, "")).join("<br>")}</span>`
      : '<span class="up">全部站上</span>';
    if (!surgeSel || !Z.rows.find((x) => x.code === surgeSel)) surgeSel = (rows[0] || Z.rows[0] || {}).code;
    const tabs = [["all", "可操作名單", Z.rows.filter(ok).length]]
      .concat(Z.pool ? [["pool", `追蹤池(${Z.pool_days} 天)`, Z.rows.filter((x) => x.pool).length]] : []).concat(Z.status_order.map((k) => [k, L[k], Z.counts[k] || 0]));
    $app.innerHTML = modeBar() + `
    ${S ? `<section class="panel regime senti">
      <div><div class="label">市場溫度計 ・ 恐慌 vs 貪婪</div>
        <div class="regime-label senti-${S.cls}"><span class="num">${fmt(S.score, 0)}</span> ${esc(S.label)}</div></div>
      <div>${sentiGauge(S.score)}<p style="margin:10px 0 0">${esc(S.advice)}</p>
        ${S.warnings.length ? `<ul class="sig" style="margin-top:8px">${S.warnings.map((w) => `<li class="info">${esc(w)}</li>`).join("")}</ul>` : ""}</div>
      <div class="senti-comps" style="grid-column:1/-1">${S.components.map((c) => `<div class="sc" title="${esc(c.note)}">
        <span class="label">${esc(c.name)}</span><b class="num">${esc(c.value)}</b>
        <span class="bar"><i style="width:${c.score}%;background:var(${c.score < 40 ? "--accent" : c.score < 60 ? "--warn" : "--up"})"></i></span><small class="muted">${esc(c.note)}</small></div>`).join("")}</div>
    </section>
    <div class="grid g2">
      <section class="panel"><h2>溫度計走勢 <small>0 = 極度恐慌、100 = 極度貪婪</small></h2>
        ${lineSVG(S.history.map((x) => ({ date: x.date, v: x.score })), { color: "var(--accent)" })}
        <div class="ph" style="margin-top:12px"><span style="font-size:13px">VIX 美股恐慌指數</span><small>> 30 恐慌、< 15 安逸</small></div>
        ${lineSVG(S.vix, { color: "var(--down)" })}
      </section>
      <section class="panel"><h2>融資水位 <small>融資餘額越高越要小心;維持率跌破 140% 易有斷頭潮</small></h2>
        <div class="kv" style="margin-bottom:8px">
          <div><span class="label">大盤融資餘額</span><b>${S.today.mm == null ? "—" : int(S.today.mm) + " 億"}</b></div>
          <div><span class="label">融資維持率(估)</span><b>${S.today.maint == null ? "—" : fmt(S.today.maint, 1) + "%"}</b></div>
          <div><span class="label">今日漲停 / 跌停</span><b><span class="up">${int(S.today.lu)}</span> / <span class="down">${int(S.today.ld)}</span></b></div>
        </div>
        ${lineSVG(S.margin, { color: "var(--warn)" })}
        <div class="ph" style="margin-top:8px"><span style="font-size:13px">融資維持率(估算)</span><small>Σ 個股融資張數 × 收盤價 ÷ 融資金額</small></div>
        ${lineSVG(S.maint, { color: "var(--accent)", unit: "%" })}
      </section>
    </div>` : ""}
    ${Z.oil ? oilPanel(Z.oil) : ""}
    <section class="panel">
      <div class="ph"><span>連續跳空漲停清單 <small>近 20 個交易日、全體上市股票(掃描 ${Z.scanned} 檔漲停股)・量能門檻:漲停日均量 ≥ ${int(VR.lu)} 張、平日均量 ≥ ${int(VR.day)} 張${VR.base ? `、起漲前量中位數 ≥ ${int(VR.base)} 張` : ""}${Z.ma_rule ? "・須站上季線/半年線/年線/20月線/60月線" : ""}</small></span>${Z.ai ? chip("題材由 Claude AI 判讀", "ai") : chip("題材為關鍵字標籤", "neutral")}</div>
      <div class="radar-tabs seg">${tabs.map(([k, l, n]) => `<button type="button" data-st="${k}" class="${surgeTab === k ? "on" : ""}">${esc(l)} <span class="num" style="opacity:.7">${n}</span></button>`).join("")}</div>
      ${isPool ? `<p class="muted" style="font-size:12.5px;margin:10px 0 0">入選過的強勢股保留 ${Z.pool_days} 天(從型態完成日起算),每天重新判斷:回到缺口買點、整理後再創新高、或中線回檔到季線附近時標示「到達買點」。不追當下,等回測。</p>` : ""}
      ${isPool && rows.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>股票</th><th class="l">進場</th><th class="l">目前狀態</th><th>入池日</th><th>剩餘</th><th>入池價</th><th>現價</th><th>入池以來</th><th>買點區</th><th>停損</th><th>距買點</th><th>續航分</th></tr></thead><tbody>
      ${rows.map((x) => `<tr class="click${x.code === surgeSel ? " sel" : ""}" data-sv="${esc(x.code)}"><td><span class="cd">${esc(x.code)}</span><span class="nm">${esc(x.name)}</span></td>
        <td class="l">${x.signal ? chip("到達買點", "bull2") : EX.includes(x.status) ? chip("暫停", "neutral") : '<span class="muted">等待回測</span>'}</td>
        <td class="l">${chip(L[x.status], SURGE_CHIP[x.status])}</td>
        <td>${esc(x.pool.added.slice(5))}</td><td>${x.pool.days_left} 天</td><td>${fmt(x.pool.add_close)}</td><td>${fmt(x.close)}</td><td>${pct(x.pool.chg, 1)}</td>
        <td>${EX.includes(x.status) ? "—" : fmt(x.plan.entry_lo) + "~" + fmt(x.plan.entry_hi)}</td><td>${EX.includes(x.status) ? "—" : fmt(x.plan.stop)}</td>
        <td>${EX.includes(x.status) ? "—" : pct((x.close / x.plan.entry_hi - 1) * 100, 1)}</td>
        <td><span class="scorebar"><b>${fmt(x.score, 0)}</b><span><i style="width:${x.score}%"></i></span></span></td></tr>`).join("")}
      </tbody></table></div>`
      : rows.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>股票</th><th class="l">狀態</th><th>續航分</th><th>收盤</th><th>漲跌</th><th>連板/缺口</th><th title="漲停日平均成交量,門檻 ${int(VR.lu)} 張">漲停均量</th><th title="近 20 日非漲停日平均成交量,門檻 ${int(VR.day)} 張">平日均量</th><th title="收盤是否站上季線/半年線/年線(日線)與月K的 20 月線、60 月線;紅字 = 還差幾 %">大均線</th><th>起漲以來</th><th>距缺口</th><th>融資變化</th><th>法人(張)</th><th class="l">題材</th></tr></thead><tbody>
      ${rows.map((x) => `<tr class="click${x.code === surgeSel ? " sel" : ""}" data-sv="${esc(x.code)}"><td><span class="cd">${esc(x.code)}</span><span class="nm">${esc(x.name)}</span>${x.alert ? ` ${chip(x.alert, x.alert === "處置" ? "alert" : "warn")}` : ""}</td>
        <td class="l">${chip(L[x.status], SURGE_CHIP[x.status])}${x.signal && !EX.includes(x.status) ? " " + chip("到達買點", "bull2") : ""}${x.pool && x.days_since > 20 ? ` <small class="muted" title="入池 ${esc(x.pool.added)},剩 ${x.pool.days_left} 天">追蹤中</small>` : ""}</td>
        <td><span class="scorebar"><b>${fmt(x.score, 0)}</b><span><i style="width:${x.score}%"></i></span></span></td>
        <td>${fmt(x.close)}</td><td>${pct(x.chg_pct)}</td><td>${x.consec} / ${x.gaps}</td><td>${volCell(x.lu_vol, VR.lu)}</td><td>${volCell(x.day_vol, VR.day)}</td><td>${maCell(x)}</td><td>${pct(x.total_gain, 1)}</td><td>${pct(x.dist_gap, 1)}</td>
        <td>${x.margin_chg == null ? "—" : pct(x.margin_chg, 0)}</td><td>${signed((x.foreign ?? 0) + (x.trust ?? 0))}</td>
        <td class="txt">${x.ai ? esc(x.ai.theme) : esc((x.themes || []).join("、") || "—")}</td></tr>`).join("")}
      </tbody></table></div>` : '<p class="empty">目前沒有符合這個狀態的股票</p>'}
    </section>
    <section class="panel" id="surgeDetail"></section>
    <div class="grid g2">
      <section class="panel"><h2>型態歷史統計 <small>候選股過去兩年出現同型態後的表現(型態結束日收盤進場)</small></h2>${histTable(Z.pooled)}
        <p class="muted" style="font-size:12px;margin:8px 0 0">樣本只含目前入選的股票(倖存者偏差,數字會偏樂觀),用來感受「這種型態通常走多遠」,不是勝率保證。</p></section>
      <section class="panel"><h2>選股邏輯與紀律</h2><ul class="sig">
        <li class="bull"><span><b>型態</b>:連續 2 根以上漲停,且至少一根「跳空漲停」(當日最低 > 前日最高),代表主力不計成本搶籌碼。</span></li>
        <li class="bull"><span><b>缺口是生命線</b>:回測缺口不補 = 型態成立;缺口被完全回補 = 型態失敗,立刻出場。</span></li>
        <li class="bull"><span><b>買點</b>:不追連板,等「開板後量縮、回測缺口不破」或「整理後帶量再創新高」。</span></li>
        <li class="bull"><span><b>低基期優先</b>:起漲前位於一年區間低檔的續航力較好;高檔連板容易是末升段。</span></li>
        <li class="info"><span><b>追蹤池</b>:強勢股不買在當下,一律等回測。入選過的股票自動保留 ${Z.pool_days || 90} 天,每天重新判斷是否回到買點,到了就標示「到達買點」。</span></li>
        <li class="bull"><span><b>長線回檔・中線買點</b>:短線缺口被回補(短線客出場),但月 K 仍是強勢多頭(3>6>12>20 月均線多頭排列、年線 3 個月上揚 ≥ 20%),股價自高點回檔 ≥ 15% 且守住所有大均線 → 不是型態失敗,而是長線多頭的回檔。以季線為支撐分批布局、跌破季線 5% 停損,目標前高,持有週期以週~月計。</span></li>
        <li class="bear"><span><b>大均線壓力</b>:收盤必須站上季線、半年線、年線(日線 60/120/240 日均線),以及月 K 的 20 月線、60 月線(五年線)。日線再漂亮,月線圖上方壓著大均線 = 空頭格局裡的反彈,套牢賣壓重、隨時拉回,直接剔除。</span></li>
        <li class="bear"><span><b>量能門檻</b>:漲停日平均量至少 ${int(VR.lu)} 張、平日(非漲停日)平均量至少 ${int(VR.day)} 張${VR.base ? `,起漲前 60 日成交量中位數至少 ${int(VR.base)} 張(平常沒人交易、只有漲停才爆量的冷門股)` : ""};量太小的股票進出困難、容易被少數人拉抬,直接剔除。</span></li>
        <li class="bear"><span><b>融資暴增要小心</b>:連板期間融資大增 = 散戶追價,後續容易震盪。</span></li>
        <li class="info"><span><b>看大盤溫度</b>:市場越恐慌,能逆勢鎖漲停的股票越珍貴;極度貪婪時降低部位。</span></li>
        <li class="info"><span><b>注意/處置股</b>:連續漲停常被列入,處置期間分盤撮合、流動性變差,部位要更小。</span></li>
      </ul></section>
    </div>`;
    bindModeBar();
    $app.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => { surgeTab = b.getAttribute("data-st"); store.set("surgeTab", surgeTab); surgeSel = null; destroyCharts(); viewSurge(); }));
    $app.querySelectorAll("[data-sv]").forEach((tr) => tr.addEventListener("click", () => {
      surgeSel = tr.getAttribute("data-sv");
      $app.querySelectorAll("[data-sv]").forEach((x) => x.classList.toggle("sel", x === tr));
      renderSurgeDetail(true);
    }));
    renderSurgeDetail(false);
  }

  function histTable(h) {
    if (!h) return '<p class="empty">尚無歷史樣本(需要兩年日線)</p>';
    const cell = (k) => `<td>${h[k + "_win"] == null ? "—" : h[k + "_win"] + "%"}</td><td>${pct(h[k + "_avg"], 1)}</td><td>${pct(h[k + "_med"], 1)}</td>`;
    return `<div class="tbl-wrap"><table class="t"><thead><tr><th>持有</th><th>上漲機率</th><th>平均報酬</th><th>中位數</th></tr></thead><tbody>
      <tr><td>5 日</td>${cell("r5")}</tr><tr><td>10 日</td>${cell("r10")}</tr><tr><td>20 日</td>${cell("r20")}</tr>
      <tr><td>20 日內最高</td>${cell("max20")}</tr></tbody></table></div>
      <p class="muted" style="font-size:12.5px;margin:6px 0 0">樣本 ${h.n} 次 ・ 20 日內曾漲 10% 以上 <b>${h.hit10 ?? "—"}%</b>、曾漲 30% 以上 <b>${h.hit30 ?? "—"}%</b></p>`;
  }

  function renderSurgeDetail(scroll) {
    const el = document.getElementById("surgeDetail");
    const x = D.surge.rows.find((r) => r.code === surgeSel);
    destroyCharts();
    if (!x) { el.hidden = true; return; }
    el.hidden = false;
    const L = D.surge.status_label, p = x.plan;
    const groups = {};
    x.breakdown.forEach((b) => { (groups[b.group] = groups[b.group] || []).push(b); });
    el.innerHTML = `
      <div class="stock-head">
        <div><div class="stock-title">${esc(x.name)}<span class="cd">${esc(x.code)}${x.industry ? " ・ " + esc(x.industry) : ""}</span></div>
          <div class="row" style="margin-top:6px">${chip(L[x.status], SURGE_CHIP[x.status])}${x.alert ? chip(x.alert + "股", x.alert === "處置" ? "alert" : "warn") : ""}
            <span class="muted">續航分 <b class="num" style="color:var(--ink)">${fmt(x.score, 0)}</b> / 100</span>
            <span class="muted">起漲 ${esc(x.start)} ・ 型態結束 ${esc(x.end)}${x.days_since ? `(${x.days_since} 個交易日前)` : "(今天)"}</span>
            ${x.signal && !(D.surge.excluded || []).includes(x.status) ? chip("到達買點", "bull2") : ""}
            ${x.pool ? `<span class="muted">追蹤池:${esc(x.pool.added)} 入池 @ ${fmt(x.pool.add_close)}(${pct(x.pool.chg, 1)}),剩 ${x.pool.days_left} 天</span>` : ""}</div></div>
        <div style="text-align:right"><div class="stock-price ${cls(x.chg_pct)}">${fmt(x.close)}</div><div class="num">${pct(x.chg_pct)}</div></div>
      </div>
      ${x.ai ? `<p class="view ai-note" style="margin-top:12px">${chip(x.ai.quality || "AI", x.ai.quality === "實質題材" ? "bull" : x.ai.quality === "概念炒作" ? "warn" : "neutral")} <b>${esc(x.ai.theme)}</b> — ${esc(x.ai.note)}</p>` : ""}
      <div class="row" style="margin-top:10px;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div class="seg" id="surgeK">${Object.entries(SURGE_K).map(([k, v]) => x[v.key] ? `<button type="button" data-k="${k}" class="${surgeK === k ? "on" : ""}">${v.name}</button>` : "").join("")}</div>
        ${x.mas ? `<div class="row" style="gap:6px;flex-wrap:wrap">${x.mas.map((m) => m.ok == null ? "" : chip(`${m.label} ${m.dist > 0 ? "+" : ""}${fmt(m.dist, 1)}%`, m.ok ? "bull" : "bear")).join("")}</div>` : ""}
      </div>
      <div class="legend" id="surgeLegend" style="margin-top:8px"></div>
      <div id="surgeChart" class="chart-box" style="height:380px"></div>
      <div class="grid g2" style="margin-top:12px">
        <div class="plan">
          <div class="ph"><span>操作計畫</span>${p.rr != null ? `<small>風險報酬比 1 : ${fmt(p.rr, 2)}</small>` : ""}</div>
          <div>${esc(p.text)}</div>
          <div class="levels">
            <div class="lv"><span class="label">${x.status === "breakout" ? "買點區(5 日線)" : x.status === "pullback" ? "中線買點(季線)" : "買點區(缺口上緣)"}</span><b>${fmt(p.entry_lo)}</b><small>~ ${fmt(p.entry_hi)}</small></div>
            <div class="lv stop"><span class="label">停損</span><b>${fmt(p.stop)}</b><small>${p.stop_pct}%</small></div>
            <div class="lv tgt"><span class="label">目標 1 / 2</span><b>${fmt(p.target1)}</b><small>+${p.target1_pct}% ・ ${fmt(p.target2)}</small></div>
          </div>
          <div class="kv">
            <div><span class="label">起漲價 → 最高</span><b style="font-size:13px">${fmt(x.base)} → ${fmt(x.peak)}</b></div>
            <div><span class="label">連板 / 漲停 / 缺口</span><b>${x.consec} / ${x.run_len} / ${x.gaps}</b></div>
            <div><span class="label">一字鎖</span><b>${x.one_word} 根</b></div>
            <div><span class="label">起漲以來 / 距高點</span><b style="font-size:13px">${pct(x.total_gain, 1)} / ${pct(x.pullback, 1)}</b></div>
            <div><span class="label">支撐缺口 ${esc((x.key_date || "").slice(5))}</span><b style="font-size:13px">${fmt(x.key_bot)}~${fmt(x.key_top)}</b></div>
            <div><span class="label">突破缺口狀態</span><b style="font-size:13px">${x.gap_filled ? '<span class="down">已回補</span>' : x.gap_tested ? "回測未補" : "未回測"}</b></div>
            <div><span class="label">基期位置(一年)</span><b>${x.base_pos == null ? "—" : fmt(x.base_pos, 0) + "%"}</b></div>
            <div><span class="label">起漲前 60 日</span><b>${pct(x.pre60, 1)}</b></div>
            <div><span class="label">漲停日均量 / 平日均量(張)</span><b style="font-size:13px"><span class="${x.lu_vol < D.surge.vol_rule.lu ? "vol-bad" : ""}">${int(x.lu_vol)}</span> / <span class="${x.day_vol < D.surge.vol_rule.day ? "vol-bad" : ""}">${int(x.day_vol)}</span></b></div>
            <div><span class="label">今日成交量 / 起漲前量中位數</span><b style="font-size:13px">${int(x.vol)} / <span class="${x.base_vol != null && x.base_vol < (D.surge.vol_rule.base || 0) ? "vol-bad" : ""}">${x.base_vol == null ? "—" : int(x.base_vol)}</span> 張</b></div>
            ${x.mas ? x.mas.filter((m) => m.ok != null).map((m) => `<div><span class="label">${esc(m.label)}(${m.days ? `日 ${m.days} / ` : ""}月 ${m.months})</span><b style="font-size:13px" class="${m.ok ? "" : "vol-bad"}">${m.days ? (m.d == null ? "—" : fmt(m.d)) + " / " : ""}${m.m == null ? "—" : fmt(m.m)}</b></div>`).join("") : ""}
            <div style="grid-column:span 2"><span class="label">量能(張):起漲前 → 爆量 → 近 5 日</span><b style="font-size:13px">${int(x.pre_vol)}→${int(x.burst_vol)}→${int(x.post_vol)}</b></div>
            <div><span class="label">外資 / 投信(張)</span><b style="font-size:13px">${signed(x.foreign)} / ${signed(x.trust)}</b></div>
            <div><span class="label">融資變化 / 券資比</span><b style="font-size:13px">${x.margin_chg == null ? "—" : pct(x.margin_chg, 0)} / ${x.short_ratio == null ? "—" : fmt(x.short_ratio, 0) + "%"}</b></div>
          </div>
        </div>
        <div>
          <h2 style="font-size:15px;margin-bottom:8px">續航分明細</h2>
          <div class="tbl-wrap"><table class="t"><tbody>${Object.entries(groups).map(([g, items]) => items.map((b, i) => `<tr><td class="l muted" style="font-family:var(--font-body)">${i === 0 ? g : ""}</td><td class="l txt" style="color:var(--ink)">${esc(b.label)}</td><td>${signed(b.pts, 1).replace("+", "")}${b.max ? " / " + b.max : ""}</td></tr>`).join("")).join("")}</tbody></table></div>
          <h2 style="font-size:15px;margin:14px 0 8px">本股過去同型態</h2>${x.hist ? histTable(x.hist) : '<p class="muted" style="margin:0">近兩年沒有出現過同型態(或資料不足)。</p>'}
        </div>
      </div>
      <h2 style="font-size:15px;margin:16px 0 4px">近期新聞 ${x.themes && x.themes.length ? `<small class="muted" style="font-weight:400">題材關鍵字:${esc(x.themes.join("、"))}</small>` : ""}</h2>${newsList(x.news)}
      <p style="margin:8px 0 0;font-size:13px"><a href="${quoteUrl(x.code)}" target="_blank" rel="noopener">在 Yahoo 股市查看即時報價 →</a></p>`;
    const draw = () => {
      destroyCharts();
      const k = x[(SURGE_K[surgeK] || {}).key] ? surgeK : "D";
      el.querySelectorAll("[data-k]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-k") === k));
      surgeChart(document.getElementById("surgeChart"), x, k);
    };
    el.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => { surgeK = b.getAttribute("data-k"); store.set("surgeK", surgeK); draw(); }));
    draw();
    if (scroll) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function surgeChart(el, x, k = "D") {
    const K = SURGE_K[k], S = x[K.key];
    const mas = K.mas.filter(([n]) => S["ma" + n] && S["ma" + n].some((v) => v != null));
    const lg = document.getElementById("surgeLegend");
    if (lg) lg.innerHTML = mas.map(([, l, col]) => `<span><i style="background:${col}"></i>${esc(l)}</span>`).join("")
      + '<span><i style="background:var(--up)"></i>缺口區</span><span><i style="background:var(--down)"></i>停損</span><span><i style="background:var(--muted)"></i>起漲價</span>'
      + (k === "D" ? "<span>▲ 漲停</span>" : "") + "<span>下方柱狀 = 成交量(張)</span>";
    const ch = priceChart(el, S, { mas: mas.map(([n, , col]) => [n, col]) });
    if (!ch) return;
    const LC = window.LightweightCharts;
    const anchor = ch.addLineSeries({ color: "transparent", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    anchor.setData(S.date.map((t, i) => ({ time: t, value: S.close[i] })));
    const line = (price, color, title, style = 2) => anchor.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
    if (x.status === "pullback") {  // 缺口已回補,改標季線買點區
      if (k === "D") { line(x.plan.entry_lo, css("--up"), "中線買點"); line(x.plan.target1, css("--muted"), "前高", 1); }
    } else {
      line(x.key_top, css("--up"), "缺口上緣");
      line(x.key_bot, css("--up"), "缺口下緣");
    }
    line(x.plan.stop, css("--down"), "停損", 0);
    line(x.base, css("--muted"), "起漲");
    if (LC && S.lu) anchor.setMarkers(S.date.map((t, i) => S.lu[i] ? { time: t, position: "aboveBar", color: css("--up"), shape: "arrowUp", text: "" } : null).filter(Boolean));
    const n = S.date.length;
    ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - K.show), to: n + 2 });
  }

  // ---------------------------------------------------------------- 阿家精選
  // 成長前段班 × AI 供應鏈 × 近三個月有漲停 × 量能足夠(規則在 collector/ajia.py)
  let ajiaTab = store.get("ajiaTab", "pass");
  let ajiaSel = null;

  function ckDots(x, CK) {
    return `<span class="ck" aria-label="${esc(CK.map((c) => c.label + (x.checks[c.key] ? "符合" : "未符合")).join("、"))}">${CK.map((c) =>
      `<i class="${x.checks[c.key] ? "ok" : "no"}" title="${esc(c.label)}:${x.checks[c.key] ? "符合" : "未符合"}">${x.checks[c.key] ? "✓" : "✕"}</i>`).join("")}</span>`;
  }
  const luCell = (x) => !x.lu_count ? '<span class="muted">0</span>' : `<b class="up">${x.lu_count}</b> <small class="muted">${x.lu_days_ago === 0 ? "今天" : x.lu_days_ago + " 日前"}</small>`;
  const growthCell = (x) => x.growth == null ? '<span class="muted">—</span>' : `<span class="scorebar"><b>${fmt(x.growth, 0)}</b><span><i style="width:${x.growth}%"></i></span></span>`;
  const epsYoy = (x) => x.turnaround ? chip("轉虧為盈", "bull") : pct(x.eps_yoy, 0);

  function viewAjia() {
    const A = D.ajia;
    if (!A) { $app.innerHTML = modeBar() + '<section class="panel"><p class="empty">阿家精選資料尚未產生(下一次排程執行後就會出現)</p></section>'; bindModeBar(); return; }
    const R = A.rule, CK = A.checks, rows0 = A.rows;
    // 漏斗:AI 供應鏈 → 成長前段班 → 近三個月漲停 → 量能(依序疊加)
    const f1 = rows0.filter((x) => x.checks.growth), f2 = f1.filter((x) => x.checks.lu), f3 = f2.filter((x) => x.checks.vol);
    const funnel = [
      ["全市場獲利股", A.ranked, "依成長分排名"], [`成長前 ${R.growth_top}`, Math.min(R.growth_top, A.ranked), "EPS 年增 + 營收年增"],
      ["∩ AI 供應鏈", f1.length, `名單 ${A.counts.chain} 檔`], ["∩ 3 個月內漲停", f2.length, `近 ${R.lu_days} 個交易日`],
      ["∩ 量能足夠", f3.length, `20 日均量 ≥ ${int(R.min_vol)} 張`],
    ];
    const tabs = [["pass", "入選", A.counts.pass], ["near", "差一步", A.counts.near], ["chain", "AI 供應鏈全覽", A.counts.chain], ["top", `成長前 ${R.growth_top}`, (A.growth_top || []).length]];
    if (!tabs.some(([k]) => k === ajiaTab)) ajiaTab = "pass";
    const isTop = ajiaTab === "top";
    const rows = isTop ? [] : rows0.filter((x) => ajiaTab === "pass" ? x.pass : ajiaTab === "near" ? x.miss.length === 1 : true);
    if (!ajiaSel || !rows0.find((x) => x.code === ajiaSel)) ajiaSel = (rows[0] || rows0[0] || {}).code;
    const label = Object.fromEntries(CK.map((c) => [c.key, c.label]));
    const emptyMsg = { pass: "今天沒有四個條件全部符合的股票。可以看「差一步」:只差一個條件的股票最值得追蹤,通常是等一根漲停或等下個月營收。", near: "沒有只差一個條件的股票", chain: "AI 供應鏈名單是空的(請檢查 ai_chain.json)" }[ajiaTab];
    $app.innerHTML = modeBar() + `
    <section class="panel ajia-hero">
      <div class="ph"><span>阿家精選 <small>成長前段班 × AI 供應鏈 × 近三個月有漲停 × 量能足夠 ・ 四個條件全部符合才入選</small></span><span class="muted" style="font-size:12px">${esc(D.market.date)} 收盤</span></div>
      <ol class="funnel">${funnel.map(([l, n, sub], i) => `<li class="${i === funnel.length - 1 ? "last" : ""}"><span class="label">${esc(l)}</span><b class="num">${int(n)}</b><small>${esc(sub)}</small></li>`).join("")}</ol>
      <div class="radar-tabs seg" style="margin-top:14px">${tabs.map(([k, l, n]) => `<button type="button" data-at="${k}" class="${ajiaTab === k ? "on" : ""}">${esc(l)} <span class="num" style="opacity:.7">${n}</span></button>`).join("")}</div>
      ${isTop ? `<p class="muted" style="font-size:12.5px;margin:10px 0 0">全體上市獲利股的成長分前 ${R.growth_top} 名(不限產業)。有標子題材的是 AI 供應鏈;沒有標的就算成長再強也不會入選阿家精選。</p>
      <div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>排名</th><th>股票</th><th class="l">AI 子題材</th><th>成長分</th><th>近四季 EPS</th><th>EPS 年增</th><th>單月營收年增</th><th>累計營收年增</th></tr></thead><tbody>
      ${(A.growth_top || []).map((x) => `<tr${x.ai ? ' class="click" data-av="' + esc(x.code) + '"' : ""}><td>${x.rank}</td><td><span class="cd">${esc(x.code)}</span><span class="nm">${esc(x.name)}</span></td>
        <td class="l">${x.ai ? chip(x.ai, "ai") : '<span class="muted">—</span>'}</td><td>${growthCell(x)}</td><td>${fmt(x.eps)}</td><td>${epsYoy(x)}</td><td>${pct(x.rev_yoy, 1)}</td><td>${pct(x.rev_cum, 1)}</td></tr>`).join("")}
      </tbody></table></div>`
      : rows.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>股票</th><th class="l">AI 子題材</th><th class="l" title="依序:${esc(CK.map((c) => c.label).join(" / "))}">四項條件</th>${ajiaTab === "near" ? '<th class="l">還差</th>' : ""}<th title="全體上市獲利股中的成長分排名">成長排名</th><th>成長分</th><th>近四季 EPS</th><th>EPS 年增</th><th>營收年增<br><small>單月 / 累計</small></th><th>3 個月漲停</th><th>20 日均量</th><th>收盤</th><th>漲跌</th><th>距季線</th><th>距高點</th></tr></thead><tbody>
      ${rows.map((x) => `<tr class="click${x.code === ajiaSel ? " sel" : ""}" data-av="${esc(x.code)}"><td><span class="cd">${esc(x.code)}</span><span class="nm">${esc(x.name)}</span></td>
        <td class="l">${chip(x.theme, "ai")}</td><td class="l">${ckDots(x, CK)}</td>
        ${ajiaTab === "near" ? `<td class="l">${x.miss.map((k) => chip(label[k], "warn")).join(" ")}</td>` : ""}
        <td>${x.rank ?? '<span class="muted" title="虧損或資料不足">—</span>'}</td><td>${growthCell(x)}</td><td>${fmt(x.eps)}</td><td>${epsYoy(x)}</td>
        <td>${pct(x.rev_yoy, 0)} / ${pct(x.rev_cum, 0)}</td><td>${luCell(x)}</td>
        <td><span class="${x.checks.vol ? "" : "vol-bad"}">${x.vol20 == null ? "—" : int(x.vol20)}</span></td>
        <td>${fmt(x.close)}</td><td>${pct(x.chg_pct)}</td><td>${pct(x.d_ma60, 1)}</td><td>${pct(x.dd, 1)}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="empty">${esc(emptyMsg)}</p>`}
    </section>
    <section class="panel" id="ajiaDetail"></section>
    <section class="panel"><h2>選股邏輯</h2><ul class="sig">
      <li class="bull"><span><b>① 成長前 ${R.growth_top}</b>:全體上市、獲利中的普通股,依「成長分」排名。成長分 = 近四季 EPS 年增率 ${Math.round(R.w_eps * 100)}% + 最新單月營收年增率 ${Math.round(R.w_rev * 100)}% + 今年累計營收年增率 ${Math.round(R.w_cum * 100)}%,三項各自換算成全市場百分位後加權(0–100)。</span></li>
      <li class="info"><span><b>為什麼不是「明年預估 EPS」</b>:法人對明年 EPS 的共識預估是付費資料(券商報告、彭博、FactSet),沒有免費公開來源。這裡改用公開且最領先的數字推估:營收是獲利的領先指標,EPS 年增率確認成長已經反映在獲利上。一年前的 EPS 由當天本益比與收盤價還原${A.eps_base_date ? `(基準日 ${esc(A.eps_base_date)})` : ""};一年前虧損、現在獲利標示為「轉虧為盈」。EPS 年增率上限 ${R.eps_cap}%,避免低基期公司的極端值。</span></li>
      <li class="bull"><span><b>② AI 供應鏈</b>:晶圓代工、ASIC、先進封裝、伺服器 ODM、散熱、電源、PCB/CCL、光通訊、AI 電網等 ${A.counts.chain} 檔上市公司,名單在 <code>stock_dashboard/ai_chain.json</code>,可自行增刪。</span></li>
      <li class="bull"><span><b>③ 3 個月內漲停</b>:近 ${R.lu_days} 個交易日內至少一根收盤漲停,代表有主力資金表態,不是只有基本面沒人理。</span></li>
      <li class="bear"><span><b>④ 量能</b>:近 20 日平均成交量至少 ${int(R.min_vol)} 張。量太小的股票(例如冷門的高價股、小型股)進出困難,直接剔除。</span></li>
      <li class="info"><span><b>怎麼用</b>:入選代表「題材 + 成長 + 資金」三者同時到位,不代表現在就是買點。剛漲停、離季線很遠的先等回檔;可搭配「連續跳空漲停」頁的缺口買點與市場溫度一起看。</span></li>
    </ul></section>`;
    bindModeBar();
    $app.querySelectorAll("[data-at]").forEach((b) => b.addEventListener("click", () => { ajiaTab = b.getAttribute("data-at"); store.set("ajiaTab", ajiaTab); ajiaSel = null; destroyCharts(); viewAjia(); }));
    $app.querySelectorAll("[data-av]").forEach((tr) => tr.addEventListener("click", () => {
      ajiaSel = tr.getAttribute("data-av");
      $app.querySelectorAll("[data-av]").forEach((x) => x.classList.toggle("sel", x === tr));
      renderAjiaDetail(true);
    }));
    renderAjiaDetail(false);
  }

  function renderAjiaDetail(scroll) {
    const el = document.getElementById("ajiaDetail");
    const A = D.ajia, x = A.rows.find((r) => r.code === ajiaSel);
    destroyCharts();
    if (!x) { el.hidden = true; return; }
    el.hidden = false;
    const R = A.rule;
    const why = {
      growth: x.rank ? `成長分 ${fmt(x.growth, 1)},全市場第 ${x.rank} 名${x.checks.growth ? "" : `(門檻:前 ${R.growth_top} 名)`}` : "近四季虧損或資料不足,不列入成長排名",
      ai: `子題材:${x.theme}`,
      lu: x.lu_count ? `近 ${R.lu_days} 個交易日漲停 ${x.lu_count} 次,最近一次 ${x.lu_last}${x.since_lu != null ? `(之後 ${x.since_lu > 0 ? "+" : ""}${fmt(x.since_lu, 1)}%)` : ""}` : `近 ${R.lu_days} 個交易日沒有收盤漲停`,
      vol: `近 20 日平均 ${x.vol20 == null ? "—" : int(x.vol20)} 張(門檻 ${int(R.min_vol)} 張)`,
    };
    el.innerHTML = `
      <div class="stock-head">
        <div><div class="stock-title">${esc(x.name)}<span class="cd">${esc(x.code)}${x.industry ? " ・ " + esc(x.industry) : ""}</span></div>
          <div class="row" style="margin-top:6px">${x.pass ? chip("四項全部符合", "bull2") : chip(`差 ${x.miss.length} 項`, x.miss.length === 1 ? "warn" : "neutral")}${chip(x.theme, "ai")}</div></div>
        <div style="text-align:right"><div class="stock-price ${cls(x.chg_pct)}">${fmt(x.close)}</div><div class="num">${pct(x.chg_pct)}</div></div>
      </div>
      <ul class="sig checklist" style="margin-top:12px">${A.checks.map((c) => `<li class="${x.checks[c.key] ? "bull" : "bear"}"><span><b>${x.checks[c.key] ? "✓" : "✕"} ${esc(c.label)}</b>:${esc(why[c.key])}</span></li>`).join("")}</ul>
      ${x.series ? `<div class="legend" style="margin-top:10px"><span><i style="background:#3f86e0"></i>月線(MA20)</span><span><i style="background:#d6609b"></i>季線(MA60)</span><span>▲ 漲停</span><span>下方柱狀 = 成交量(張)</span></div>
      <div id="ajiaChart" class="chart-box" style="height:360px"></div>` : '<p class="empty">沒有日線資料</p>'}
      <div class="kv" style="margin-top:12px">
        <div><span class="label">近四季 EPS</span><b>${fmt(x.eps)}</b></div>
        <div><span class="label">一年前近四季 EPS</span><b>${x.turnaround ? '<span class="muted">虧損</span>' : fmt(x.eps_base)}</b></div>
        <div><span class="label">EPS 年增率</span><b>${epsYoy(x)}</b></div>
        <div><span class="label">營收年增(${esc(x.rev_ym || "最新月")})</span><b>${pct(x.rev_yoy, 1)}</b></div>
        <div><span class="label">累計營收年增</span><b>${pct(x.rev_cum, 1)}</b></div>
        <div><span class="label">營收月增</span><b>${pct(x.rev_mom, 1)}</b></div>
        <div><span class="label">本益比</span><b>${x.pe == null ? "—" : fmt(x.pe, 1)}</b></div>
        <div><span class="label">距月線 / 季線</span><b style="font-size:13px">${pct(x.d_ma20, 1)} / ${pct(x.d_ma60, 1)}</b></div>
        <div><span class="label">20 日 / 60 日漲幅</span><b style="font-size:13px">${pct(x.chg20, 1)} / ${pct(x.chg60, 1)}</b></div>
        <div><span class="label">距 52 週高點</span><b>${pct(x.dd, 1)}</b></div>
        <div><span class="label">今日量 / 20 日均量</span><b style="font-size:13px">${x.vol == null ? "—" : int(x.vol)} / ${x.vol20 == null ? "—" : int(x.vol20)} 張</b></div>
      </div>
      <p style="margin:10px 0 0;font-size:13px"><a href="${quoteUrl(x.code)}" target="_blank" rel="noopener">在 Yahoo 股市查看即時報價 →</a></p>`;
    if (x.series) {
      const S = x.series;
      const ch = priceChart(document.getElementById("ajiaChart"), S, { mas: [[20, "#3f86e0"], [60, "#d6609b"]] });
      if (ch && window.LightweightCharts) {
        const anchor = ch.addLineSeries({ color: "transparent", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        anchor.setData(S.date.map((t, i) => ({ time: t, value: S.close[i] })));
        anchor.setMarkers(S.date.map((t, i) => S.lu[i] ? { time: t, position: "aboveBar", color: css("--up"), shape: "arrowUp", text: "" } : null).filter(Boolean));
      }
    }
    if (scroll) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // 國際原油:夜間在美國交易,台股開盤前就能看到前一晚的變化
  function oilPanel(O) {
    const I = O.impact;
    return `<section class="panel">
      <div class="ph"><span>國際原油 <small>美國盤交易,台股開盤前就能看到前一晚的變化・影響判讀以${esc(O.base)} 20 日漲跌為準</small></span>${I ? chip("油價" + I.level, I.cls) : ""}</div>
      ${I ? `<ul class="sig" style="margin:0 0 12px"><li class="info"><span>${esc(I.text)}</span></li>${I.warn ? `<li class="bear"><span>${esc(I.warn)}</span></li>` : ""}</ul>` : ""}
      <div class="grid g2">${O.items.map((x) => `<div>
        <div class="kv" style="margin-bottom:8px">
          <div><span class="label">${esc(x.name)}(${esc(x.date.slice(5))})</span><b>${fmt(x.close)} <small class="muted">美元</small></b></div>
          <div><span class="label">1 日 / 5 日 / 20 日</span><b style="font-size:13px">${pct(x.chg1, 1)} / ${pct(x.chg5, 1)} / ${pct(x.chg20, 1)}</b></div>
          <div><span class="label">52 週區間</span><b style="font-size:13px">${fmt(x.low52)} ~ ${fmt(x.high52)}</b></div>
        </div>
        ${lineSVG(x.series, { color: "var(--warn)" })}</div>`).join("")}</div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">油價急漲 → 通膨與升息預期升溫、航空/運輸/塑化下游成本上升;油價走弱 → 成本下降,但重挫時常代表全球需求疑慮。規則式判讀,僅供參考。</p>
    </section>`;
  }

  // ---------------------------------------------------------------- 績優股池
  const QUAL_CHIP = { buy: "bull2", deep: "bull", pullback: "neutral", high: "warn", broken: "bear", nodata: "neutral" };
  let qualTab = store.get("qualTab", "signal");
  let qualSel = null;

  function viewQuality() {
    const Q = D.quality;
    if (!Q || !Q.rows.length) { $app.innerHTML = '<section class="panel"><p class="empty">績優股池資料尚未產生(下一次排程執行後就會出現)</p></section>'; return; }
    const L = Q.status_label, R = Q.rule;
    const tabs = [["signal", "到達買點", Q.rows.filter((x) => x.signal).length], ["all", "全部", Q.rows.length]]
      .concat(Q.status_order.map((k) => [k, L[k], Q.counts[k] || 0]));
    if (!tabs.some(([k]) => k === qualTab)) qualTab = "signal";
    const rows = Q.rows.filter((x) => qualTab === "all" ? true : qualTab === "signal" ? x.signal : x.status === qualTab);
    if (!qualSel || !Q.rows.find((x) => x.code === qualSel)) qualSel = (rows[0] || Q.rows[0]).code;
    const dist = (x, n) => { const s = (x.supports || []).find((v) => v.days === n); return s ? `<span class="${Math.abs(s.dist) <= R.near ? "up" : ""}">${s.dist > 0 ? "+" : ""}${fmt(s.dist, 1)}%</span>` : "—"; };
    $app.innerHTML = `
    <section class="panel">
      <div class="ph"><span>績優股池 <small>近四季 EPS 排名前 ${R.top_n} 名(收盤價 ÷ 本益比)・入池後保留 ${R.hold_days} 天・股價拉回到季線/半年線/年線支撐就是買點</small></span></div>
      <div class="radar-tabs seg">${tabs.map(([k, l, n]) => `<button type="button" data-qt="${k}" class="${qualTab === k ? "on" : ""}">${esc(l)} <span class="num" style="opacity:.7">${n}</span></button>`).join("")}</div>
      ${rows.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>股票</th><th>EPS 排名</th><th>EPS</th><th class="l">狀態</th><th>收盤</th><th>漲跌</th><th title="距離 52 週高點">距高點</th><th>距季線</th><th>距半年線</th><th>距年線</th><th>買點區</th><th>停損</th><th>本益比</th><th>殖利率</th><th>剩餘</th></tr></thead><tbody>
      ${rows.map((x) => `<tr class="click${x.code === qualSel ? " sel" : ""}" data-qv="${esc(x.code)}"><td><span class="cd">${esc(x.code)}</span><span class="nm">${esc(x.name)}</span></td>
        <td>${x.rank ?? "—"}${x.in_rank ? "" : ' <small class="muted" title="最新一季已掉出排名,仍保留到期滿">榜外</small>'}</td><td>${fmt(x.eps)}</td>
        <td class="l">${chip(L[x.status], QUAL_CHIP[x.status])}</td><td>${fmt(x.close)}</td><td>${pct(x.chg_pct)}</td><td>${pct(x.dd, 1)}</td>
        <td>${dist(x, 60)}</td><td>${dist(x, 120)}</td><td>${dist(x, 240)}</td>
        <td>${x.plan && x.plan.entry_lo != null ? `${fmt(x.plan.entry_lo)}~${fmt(x.plan.entry_hi)} <small class="muted">${esc(x.plan.support)}</small>` : "—"}</td>
        <td>${x.plan && x.plan.stop != null ? fmt(x.plan.stop) : "—"}</td>
        <td>${x.pe == null ? "—" : fmt(x.pe, 1)}</td><td>${x.yield == null ? "—" : fmt(x.yield, 1) + "%"}</td><td>${x.days_left} 天</td></tr>`).join("")}
      </tbody></table></div>` : '<p class="empty">目前沒有符合這個狀態的股票</p>'}
    </section>
    <section class="panel" id="qualDetail"></section>
    <section class="panel"><h2>選股邏輯與紀律</h2><ul class="sig">
      <li class="bull"><span><b>入池</b>:近四季 EPS 排名前 ${R.top_n} 名的上市公司。EPS = 收盤價 ÷ 證交所本益比(本益比以近四季 EPS 計算),每天涵蓋全體上市股;新財報公布後排名自然更新,新進榜的加入,掉出排名的不會被移除,保留到期滿。</span></li>
      <li class="info"><span><b>保留一年</b>:入池後保留 ${R.hold_days} 天,期滿時若仍在排名內,會自動重新入池。</span></li>
      <li class="bull"><span><b>回檔到支撐(買點)</b>:自 52 週高點回檔 ≥ ${R.pullback}%,且股價回到季線、半年線或年線 ±${R.near}% 以內。賺錢的公司不追高,等拉回。</span></li>
      <li class="bull"><span><b>深度回檔</b>:回檔 ≥ ${R.deep}% 但仍守住年線,可分批布局。</span></li>
      <li class="bear"><span><b>跌破年線</b>:收盤低於年線 ${R.break}% 以上,長線趨勢轉弱,先觀望、不急著接。停損參考年線下方 ${R.stop}%。</span></li>
      <li class="info"><span><b>EPS 高不等於便宜</b>:同時看本益比與殖利率,並留意近四季獲利是否含一次性業外收益。</span></li>
    </ul></section>`;
    $app.querySelectorAll("[data-qt]").forEach((b) => b.addEventListener("click", () => { qualTab = b.getAttribute("data-qt"); store.set("qualTab", qualTab); qualSel = null; destroyCharts(); viewQuality(); }));
    $app.querySelectorAll("[data-qv]").forEach((tr) => tr.addEventListener("click", () => {
      qualSel = tr.getAttribute("data-qv");
      $app.querySelectorAll("[data-qv]").forEach((x) => x.classList.toggle("sel", x === tr));
      renderQualDetail(true);
    }));
    renderQualDetail(false);
  }

  function renderQualDetail(scroll) {
    const el = document.getElementById("qualDetail");
    const Q = D.quality, x = Q.rows.find((r) => r.code === qualSel);
    destroyCharts();
    if (!x) { el.hidden = true; return; }
    el.hidden = false;
    const p = x.plan || {}, L = Q.status_label;
    const mas = [[60, "季線", "#d6609b"], [120, "半年線", "#5aa69a"], [240, "年線", "#8a8f99"]];
    el.innerHTML = `
      <div class="stock-head">
        <div><div class="stock-title">${esc(x.name)}<span class="cd">${esc(x.code)}${x.industry ? " ・ " + esc(x.industry) : ""}</span></div>
          <div class="row" style="margin-top:6px">${chip(L[x.status], QUAL_CHIP[x.status])}${x.signal ? chip("到達買點", "bull2") : ""}
            <span class="muted">近四季 EPS <b class="num" style="color:var(--ink)">${fmt(x.eps)}</b> 元(第 ${x.rank ?? "—"} 名${x.in_rank ? "" : ",已掉出排名"})</span>
            <span class="muted">${esc(x.added)} 入池${x.add_close ? ` @ ${fmt(x.add_close)}(${pct(x.since_add, 1)})` : ""},剩 ${x.days_left} 天</span></div></div>
        <div style="text-align:right"><div class="stock-price ${cls(x.chg_pct)}">${fmt(x.close)}</div><div class="num">${pct(x.chg_pct)}</div></div>
      </div>
      ${x.series ? `<div class="legend" style="margin-top:10px">${mas.map(([, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join("")}<span><i style="background:var(--up)"></i>買點區</span><span><i style="background:var(--down)"></i>停損</span></div>
      <div id="qualChart" class="chart-box" style="height:340px"></div>` : '<p class="empty">沒有日線資料,無法判斷回檔位置</p>'}
      <div class="plan" style="margin-top:12px">
        <div class="levels">
          <div class="lv"><span class="label">買點區${p.support ? "(" + esc(p.support) + ")" : ""}</span><b>${p.entry_lo == null ? "—" : fmt(p.entry_lo)}</b><small>${p.entry_hi == null ? "" : "~ " + fmt(p.entry_hi)}</small></div>
          <div class="lv stop"><span class="label">停損(年線下 ${Q.rule.stop}%)</span><b>${p.stop == null ? "—" : fmt(p.stop)}</b><small>${p.stop == null || !x.close ? "" : fmt((p.stop / x.close - 1) * 100, 1) + "%"}</small></div>
          <div class="lv tgt"><span class="label">目標(52 週高點)</span><b>${p.target == null ? "—" : fmt(p.target)}</b><small>${p.target == null || !x.close ? "" : "+" + fmt((p.target / x.close - 1) * 100, 1) + "%"}</small></div>
        </div>
        <div class="kv">
          <div><span class="label">距 52 週高點</span><b>${pct(x.dd, 1)}</b></div>
          ${(x.supports || []).map((s) => `<div><span class="label">${esc(s.label)}(${s.days} 日)</span><b style="font-size:13px">${fmt(s.ma)} <small class="${Math.abs(s.dist) <= Q.rule.near ? "up" : "muted"}">${s.dist > 0 ? "+" : ""}${fmt(s.dist, 1)}%</small></b></div>`).join("")}
          <div><span class="label">年線方向</span><b>${x.ma240_up == null ? "—" : x.ma240_up ? '<span class="up">上揚</span>' : '<span class="down">下彎</span>'}</b></div>
          <div><span class="label">本益比 / 殖利率</span><b style="font-size:13px">${x.pe == null ? "—" : fmt(x.pe, 1)} / ${x.yield == null ? "—" : fmt(x.yield, 1) + "%"}</b></div>
        </div>
      </div>
      <p style="margin:8px 0 0;font-size:13px"><a href="${quoteUrl(x.code)}" target="_blank" rel="noopener">在 Yahoo 股市查看即時報價 →</a></p>`;
    if (x.series) {
      const S = { date: Q.dates, ...x.series };
      const ch = priceChart(document.getElementById("qualChart"), S, { candles: false, volume: false, mas: mas.map(([n, , c]) => [n, c]) });
      if (ch) {
        const anchor = ch.addLineSeries({ color: "transparent", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        anchor.setData(toLine(S, "close"));
        const line = (price, color, title, style = 2) => price != null && anchor.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
        line(p.entry_hi, css("--up"), "買點區");
        line(p.entry_lo, css("--up"), "");
        line(p.stop, css("--down"), "停損", 0);
      }
    }
    if (scroll) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function knownPrice(code) {
    const s = stockByCode(code);
    if (s) return { close: s.close, name: s.name, chg_pct: s.chg_pct, plan: s.plan };
    const t = D.market.top_turnover.find((x) => x.code === code);
    if (t) return { close: t.close, name: t.name, chg_pct: t.chg_pct };
    for (const sc of D.screens) { const r = sc.rows.find((x) => x.code === code); if (r) return { close: r.close, name: r.name, chg_pct: r.chg_pct }; }
    const q = D.quality && D.quality.rows.find((x) => x.code === code && x.close != null);
    if (q) return { close: q.close, name: q.name, chg_pct: q.chg_pct, plan: q.plan && q.plan.stop != null ? { stop: q.plan.stop, target1: q.plan.target } : undefined };
    const z = D.surge && D.surge.rows.find((x) => x.code === code);
    if (z) return { close: z.close, name: z.name, chg_pct: z.chg_pct, plan: { stop: z.plan.stop, target1: z.plan.target1 } };
    return null;
  }

  function viewPortfolio() {
    let hold = store.get("holdings", null);
    const sample = hold == null;
    if (sample) hold = D.stocks.slice(0, 2).map((s) => ({ code: s.code, shares: 1000, cost: +(s.close * 0.95).toFixed(2), sample: true }));
    let tv = 0, tc = 0;
    const rows = hold.map((h, i) => {
      const q = knownPrice(h.code);
      const val = q ? q.close * h.shares : null, cost = h.cost * h.shares;
      if (val != null) { tv += val; tc += cost; }
      const pl = val != null ? val - cost : null;
      let alert = "—";
      if (q && q.plan) {
        if (q.close <= q.plan.stop) alert = '<span class="chip bear2">跌破停損</span>';
        else if (q.close >= q.plan.target1) alert = '<span class="chip bull2">達第一目標</span>';
        else alert = `<span class="muted" style="font-size:12px">停損 ${fmt(q.plan.stop)} ・ 目標 ${fmt(q.plan.target1)}</span>`;
      }
      return `<tr><td><span class="cd">${esc(h.code)}</span><span class="nm">${esc(q ? q.name : "")}</span>${h.sample ? ' <span class="chip neutral">範例</span>' : ""}</td>
        <td>${int(h.shares)}</td><td>${fmt(h.cost)}</td><td>${q ? fmt(q.close) : "—"}</td><td>${q ? pct(q.chg_pct) : "—"}</td>
        <td>${pl == null ? "—" : signed(pl)}</td><td>${pl == null ? "—" : pct(pl / cost * 100)}</td><td class="l">${alert}</td>
        <td><button type="button" class="btn" data-del="${i}" aria-label="刪除 ${esc(h.code)}">刪除</button></td></tr>`;
    }).join("");
    $app.innerHTML = `
    <section class="panel">
      <div class="ph"><span>我的持股 <small>只存在你這台裝置的瀏覽器中,不會上傳</small></span>
        <span>總損益 <b class="num">${signed(tv - tc)}</b> 元 <span class="num">(${tc ? pct((tv - tc) / tc * 100) : "—"})</span></span></div>
      ${sample ? '<p class="muted" style="margin:0 0 8px">下表為範例持股,新增第一筆後會自動清除範例。</p>' : ""}
      <div class="tbl-wrap"><table class="t"><thead><tr><th>股票</th><th>股數</th><th>成本</th><th>現價</th><th>今日</th><th>損益(元)</th><th>報酬率</th><th class="l">停損/目標提醒</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="empty">尚無持股</td></tr>'}</tbody></table></div>
      <form class="row" id="addHold" style="margin-top:12px">
        <label class="field" for="hCode">股票代號<input id="hCode" required placeholder="2330" style="width:90px"></label>
        <label class="field" for="hShares">股數<input id="hShares" type="number" min="1" required value="1000" style="width:100px"></label>
        <label class="field" for="hCost">成本價<input id="hCost" type="number" step="0.01" min="0" required style="width:100px"></label>
        <button class="btn primary" type="submit">新增持股</button>
      </form>
      <p class="muted" style="font-size:12px;margin:8px 0 0">現價取自本系統最新收盤資料(自選股、成交值排行、選股雷達中的股票)。停損/目標提醒只對自選股有效。</p>
    </section>`;
    document.getElementById("addHold").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = document.getElementById("hCode").value.trim().toUpperCase();
      const shares = +document.getElementById("hShares").value, cost = +document.getElementById("hCost").value;
      if (!code || !(shares > 0) || !(cost > 0)) return;
      const cur = (store.get("holdings", null) || []).filter((h) => !h.sample);
      cur.push({ code, shares, cost });
      store.set("holdings", cur);
      viewPortfolio();
    });
    $app.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      const cur = hold.filter((h) => !h.sample);
      if (!sample) cur.splice(+b.getAttribute("data-del"), 1);
      store.set("holdings", cur);
      viewPortfolio();
    }));
  }

  function viewGuide() {
    $app.innerHTML = `<section class="panel guide">
      <h2 style="font-size:18px">系統說明</h2>
      <h3>每天自動做什麼</h3>
      <ul>
        <li>台股收盤後由 GitHub Actions 自動執行(約 17:30 與 22:30 兩次;第二次補上較晚公布的融資融券資料)。</li>
        <li>收集:加權指數與個股日線、三大法人買賣超、融資融券、外資持股比、本益比/殖利率、月營收、產業別、個股與市場新聞。</li>
        <li>分析後更新本網站,並寄出盤後報告 email(附單檔網頁版,手機可直接開)。</li>
      </ul>
      <h3>綜合評分(0–100)怎麼算</h3>
      <ul>
        <li><b>技術面 40 分</b>:趨勢(月線、季線、均線排列)、動能(KD、MACD、RSI)、量價型態(帶量突破、價量背離)。</li>
        <li><b>籌碼面 35 分</b>:外資/投信 5 日買賣超與連續買賣天數、三大法人 20 日累計、融資增減與股價的關係。</li>
        <li><b>消息面 15 分</b>:近 7 日新聞標題的利多/利空關鍵字情緒。</li>
        <li><b>基本面 10 分</b>:本益比、殖利率、月營收年增率。</li>
        <li>評等:72 以上「強勢偏多」、58–72「偏多」、42–58「中性觀望」、30–42「偏空」、30 以下「弱勢偏空」。每一項加減分都列在個股頁的「評分明細」。</li>
      </ul>
      <h3>交易計畫怎麼產生</h3>
      <ul>
        <li>支撐取 MA10/MA20/MA60、20 日低點、布林下軌中最接近現價者;壓力取 20/60 日高點、布林上軌、一年高點。</li>
        <li>停損 = 最近支撐再扣 0.5 個 ATR(若距離不合理則用 2 個 ATR);目標取至少 1 個 ATR 以外的壓力位。</li>
        <li>建議搭配「部位計算機」:每筆交易最多虧總資金 1%–2%,讓停損真的守得住。</li>
      </ul>
      <h3>大盤多空與持股水位</h3>
      <p>以指數與月線/季線位置及斜率、MACD、外資 5 日買賣超、漲跌家數計分。大盤偏空時,即使個股評分高也建議降低部位。</p>
      <h3>阿家飆股 ・ 阿家精選</h3>
      <ul>
        <li>四個條件全部符合才入選:① 成長分前 100 名(全體上市獲利股)② AI 供應鏈 ③ 近 60 個交易日(約三個月)內有收盤漲停 ④ 近 20 日平均成交量 ≥ 1,000 張。</li>
        <li>成長分 = 近四季 EPS 年增率 40% + 最新單月營收年增率 35% + 今年累計營收年增率 25%(各自換算成全市場百分位)。法人「明年預估 EPS」是付費資料,這裡用公開的營收與 EPS 成長推估。</li>
        <li>AI 供應鏈名單在 <code>stock_dashboard/ai_chain.json</code>,可自行增刪;只差一個條件的股票列在「差一步」分頁。</li>
      </ul>
      <h3>阿家飆股 ・ 連續跳空漲停</h3>
      <ul>
        <li>每天掃描全體上市股票,找出近 20 個交易日內「連續 2 根以上漲停、且至少一根跳空漲停」的股票,用兩年日線精確判斷型態。</li>
        <li>依狀態分類:回測缺口・買點區、整理後再創新高、強勢整理、連板鎖單中、首根跳空漲停(早期觀察)、缺口回補・型態失敗。</li>
        <li>量能門檻:漲停日平均成交量至少 1,000 張、近 20 日非漲停日平均成交量至少 800 張,未達標的股票放在「量能不足・剔除」分頁,不列入可操作名單與 email。</li>
        <li>續航分(0–100):型態強度 30、基期位置 20、缺口是否守住 15、開板後量縮 10、法人與融資籌碼 25,再依市場溫度加減分。</li>
        <li>市場溫度計綜合 VIX、融資維持率、融資餘額變化、漲跌家數、漲停/跌停家數、指數季線乖離、外資買賣超。恐慌越高越有利於布局強勢股;融資越高越要小心。</li>
        <li>設定 ANTHROPIC_API_KEY 後,會由 Claude 閱讀每檔候選股的新聞,判讀漲停題材是「實質題材」還是「概念炒作」。</li>
      </ul>
      <h3>注意事項</h3>
      <ul>
        <li>資料為收盤後公開資料,不是即時報價;盤中請以券商系統為準。</li>
        <li>網頁會自動檢查資料是否過期(已扣除週末與證交所休市日):落後 1 個交易日顯示黃色提醒,落後 2 個以上顯示紅色警告,代表自動排程可能停止,請到 GitHub Actions 查看執行紀錄。</li>
        <li>新聞情緒是關鍵字判讀,可能誤判反諷或複雜語意,重要消息請點進原文確認。</li>
        <li>所有分數、訊號與價位都是機械式規則的結果,不保證獲利,也不構成投資建議。</li>
      </ul>
    </section>`;
  }

  // ---------------------------------------------------------------- 瀏覽紀錄
  // 每次換頁送一筆到瀏覽紀錄 API(Cloudflare Worker);IP 與地區由伺服器端判斷。
  // vlog.json 沒有設定 endpoint、單檔報告、或本機已設定「不列入統計」時完全不送。
  const VLOG = {
    ep: null,
    optout: () => store.get("vlog_optout", false),
    ready: window.__DASHBOARD__ ? Promise.resolve(null)
      : fetch("vlog.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
        .then((c) => (VLOG.ep = (c && c.endpoint ? String(c.endpoint).replace(/\/+$/, "") : null))),
  };
  function track(page) {
    VLOG.ready.then((ep) => {
      if (!ep || VLOG.optout()) return;
      let vid = store.get("vlog_vid", null);
      if (!vid) { vid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); store.set("vlog_vid", vid); }
      const body = JSON.stringify({ p: page, v: vid, r: document.referrer || "", l: navigator.language || "",
        s: `${screen.width}x${screen.height}` });
      // text/plain 屬於「簡單請求」,不需 CORS 預檢;keepalive 讓關頁前的最後一筆也送得出去
      fetch(ep + "/hit", { method: "POST", body, keepalive: true, mode: "cors", credentials: "omit",
        headers: { "Content-Type": "text/plain;charset=UTF-8" } }).catch(() => {});
      const note = document.getElementById("privacyNote");
      if (note) note.hidden = false;
    });
  }
  window.TWS = { esc, fmt, int, store, VLOG, app: $app };

  function viewAdmin() {
    document.title = "瀏覽紀錄 ・ 台股戰情室";
    $app.innerHTML = `<p class="muted">載入管理介面…</p>`;
    if (window.TWSAdmin) return window.TWSAdmin.render();
    const sc = document.createElement("script");
    sc.src = "admin.js?v=" + (D.generated_at || "").replace(/\D/g, "");
    sc.onload = () => window.TWSAdmin && location.hash === "#admin" && window.TWSAdmin.render();
    sc.onerror = () => { $app.innerHTML = `<section class="panel"><p>管理介面載入失敗,請重新整理。</p></section>`; };
    document.head.appendChild(sc);
  }

  // ---------------------------------------------------------------- router
  let lastTracked = null;
  function route() {
    destroyCharts();
    const h = (location.hash || "#overview").slice(1);
    if (h === "admin") { document.querySelectorAll("#tabs a").forEach((a) => a.classList.remove("on")); viewAdmin(); window.scrollTo(0, 0); return; }
    document.title = "台股戰情室";
    if (h !== lastTracked) { lastTracked = h; track(h || "overview"); }
    let view = h, code = null;
    if (h.startsWith("stock")) { view = "stock"; code = h.split("-")[1] || store.get("lastStock", null); }
    const views = { overview: viewOverview, watchlist: viewWatchlist, stock: () => viewStock(code), radar: viewRadar, surge: viewAjiaPage, quality: viewQuality, portfolio: viewPortfolio, guide: viewGuide };
    (views[view] || viewOverview)();
    document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.view === (views[view] ? view : "overview")));
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- 資料是否過期
  // 計算「資料日之後、到今天為止應該已有資料」的交易日數。收盤資料要到晚間排程(22:20)
  // 才會完整,所以台北時間 23:00 前不把今天算進去;週末與證交所休市日不算。
  function missedTradingDays(dataDate, holidays, now = new Date()) {
    const tpe = new Date(now.getTime() + 8 * 3600 * 1000); // 以 UTC getter 讀台北時間
    const end = new Date(Date.UTC(tpe.getUTCFullYear(), tpe.getUTCMonth(), tpe.getUTCDate()));
    if (tpe.getUTCHours() < 23) end.setUTCDate(end.getUTCDate() - 1);
    const off = new Set(holidays || []);
    const d = new Date(dataDate + "T00:00:00Z");
    let n = 0;
    for (d.setUTCDate(d.getUTCDate() + 1); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6 && !off.has(d.toISOString().slice(0, 10))) n++;
    }
    return n;
  }

  function checkStale() {
    const el = document.getElementById("staleBanner");
    const n = missedTradingDays(D.market.date, D.holidays);
    const where = D.actions_url ? `<a href="${esc(D.actions_url)}" target="_blank" rel="noopener">GitHub Actions 執行紀錄</a>` : "GitHub Actions 執行紀錄";
    el.classList.toggle("stale", n >= 2);
    el.classList.toggle("late", n === 1);
    document.getElementById("stamp").classList.toggle("stale", n >= 2);
    if (n >= 2) el.innerHTML = `資料已過期:最新資料日為 ${esc(D.market.date)},已落後 ${n} 個交易日。自動更新可能已停止,請檢查${where}。`;
    else if (n === 1) el.innerHTML = `資料日 ${esc(D.market.date)} 落後 1 個交易日,可能是排程延遲,通常稍後會自動更新;若明天仍未更新請檢查${where}。`;
    el.hidden = D.demo || n < 1;
  }

  function start(data) {
    D = data;
    document.getElementById("demoBanner").hidden = !D.demo;
    document.getElementById("stamp").innerHTML = `資料日 <b class="num">${esc(D.market.date)}</b><br>更新於 ${esc(D.generated_at)}${D.data_complete ? "" : " ・ 融資券待更新"}`;
    checkStale();
    setInterval(checkStale, 10 * 60 * 1000);
    route();
    window.addEventListener("hashchange", route);
    const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && mq.addEventListener) mq.addEventListener("change", route);
    new MutationObserver(route).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // 手機網路不穩時單次請求可能卡住或中斷(Safari 顯示 Load failed):每次最多等 20 秒,失敗自動重試
  function loadData(attempt = 1) {
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = ctrl && setTimeout(() => ctrl.abort(), 20000);
    const url = "data/dashboard.json" + (attempt > 1 ? "?retry=" + Date.now() : "");
    return fetch(url, { cache: "no-cache", signal: ctrl && ctrl.signal })
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .finally(() => clearTimeout(timer))
      .catch((e) => {
        if (attempt >= 3) throw e;
        $app.innerHTML = `<p class="muted">資料載入失敗,${attempt * 2} 秒後重試(第 ${attempt + 1} 次)…</p>`;
        return new Promise((ok) => setTimeout(ok, attempt * 2000)).then(() => loadData(attempt + 1));
      });
  }

  if (window.__DASHBOARD__) start(window.__DASHBOARD__);
  else loadData()
    .then(start)
    .catch((e) => {
      const msg = e.name === "AbortError" ? "連線逾時" : e.message;
      $app.innerHTML = `<section class="panel"><p>無法載入資料(${esc(msg)}),已重試 3 次。可能是網路連線不穩,請<a href="javascript:location.reload()">重新整理</a>、切換 Wi-Fi/行動網路,或直接開啟每日 email 附件中的單檔報告。</p></section>`;
    });
})();
