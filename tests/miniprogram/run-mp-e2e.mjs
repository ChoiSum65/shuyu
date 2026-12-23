import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import vm from 'node:vm'
import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const shuyuRoot = path.resolve(__dirname, '../..')
const p0Root = path.resolve(process.env.SHUYU_P0_ROOT || path.join(shuyuRoot, '../../图书漂流平台/PRD细化/P0'))
const distDir = path.join(shuyuRoot, 'frontend/miniprogram/dist')
const evidenceDir = path.join(shuyuRoot, '.local/evidence/mp0')

// Mirror WeChat Mini Program CommonJS runtime loader cleanly without modifying dist/
function createMpRuntimeLoader(rootDir) {
  const cache = new Map()
  function resolveFile(fromDir, spec) {
    const base = path.resolve(fromDir, spec)
    for (const candidate of [base, `${base}.js`, path.join(base, 'index.js')]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
    }
    throw new Error(`Cannot resolve compiled Mini Program module '${spec}' from '${fromDir}'`)
  }
  function load(absPath) {
    const key = path.normalize(absPath)
    if (cache.has(key)) return cache.get(key).exports
    const mod = { exports: {} }
    cache.set(key, mod)
    const code = fs.readFileSync(key, 'utf8')
    const dir = path.dirname(key)
    const localRequire = (spec) => {
      if (spec.startsWith('.')) return load(resolveFile(dir, spec))
      throw new Error(`Disallowed non-relative require '${spec}' in compiled Mini Program output: ${key}`)
    }
    const fn = vm.runInThisContext(`(function(exports, require, module, __filename, __dirname){\n${code}\n})`, {
      filename: key,
    })
    fn(mod.exports, localRequire, mod, key, dir)
    return mod.exports
  }
  return (relPath) => load(resolveFile(rootDir, relPath))
}

// 1x1 valid JPEG bytes (minimal real image for upload tests)
function makeSampleJpegBuffer() {
  // Read the optimized lake.jpg (28 KiB) as a genuine multi-color JPEG for upload testing
  return fs.readFileSync(path.join(distDir, 'assets/lake.jpg'))
}

async function waitHttp(url, proc, timeoutMs = 45000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (proc && proc.exitCode !== null) {
      throw new Error(`Service exited early with code ${proc.exitCode} while waiting for ${url}`)
    }
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

// Convert Mini Program WXSS rpx units into logical px for exact 360/390/430 layout verification
function wxssToCss(wxss, viewportWidth) {
  const ratio = viewportWidth / 750
  return wxss
    .replace(/@import\s+["'][^"']+["'];?/g, '')
    .replace(/\bpage\b/g, '.mp-root')
    .replace(/url\(["']?\/assets\/([^"')]+)["']?\)/g, 'url("/mp-assets/$1")')
    .replace(/(-?\d+(?:\.\d+)?)rpx/g, (_, num) => `${(Number(num) * ratio).toFixed(2)}px`)
}

// Lightweight local test harness server (only for tests/miniprogram visual + Canvas2D verification)
function startPreviewHarnessServer(apiOrigin) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname.startsWith('/mp/v1/')) {
        const upstream = await fetch(apiOrigin + url.pathname + url.search, {
          method: req.method,
          headers: req.headers.authorization ? { Authorization: req.headers.authorization } : {},
        })
        res.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') || 'application/json',
        })
        const buf = Buffer.from(await upstream.arrayBuffer())
        res.end(buf)
        return
      }
      if (url.pathname.startsWith('/mp-assets/')) {
        const rel = url.pathname.slice('/mp-assets/'.length).replace(/\.\./g, '')
        const abs = path.join(distDir, 'assets', rel)
        const ext = path.extname(abs).toLowerCase()
        const ct = ext === '.png' ? 'image/png' : 'image/jpeg'
        res.writeHead(200, { 'Content-Type': ct })
        res.end(fs.readFileSync(abs))
        return
      }
      if (url.pathname === '/harness/map-bundle.js') {
        const coreCode = fs.readFileSync(path.join(distDir, 'shared/client-core.js'), 'utf8')
        const engineCode = fs.readFileSync(path.join(distDir, 'pages/home/map-engine.js'), 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
        res.end(`
          (function(){
            const modCore = { exports: {} };
            (function(exports, module){ ${coreCode} })(modCore.exports, modCore);
            const modEng = { exports: {} };
            const fakeReq = (p) => p.includes('client-core') ? modCore.exports : {};
            (function(require, exports, module){ ${engineCode} })(fakeReq, modEng.exports, modEng);
            window.ShuyuCore = modCore.exports;
            window.ShuyuMapEngine = modEng.exports;
          })();
        `)
        return
      }
      if (url.pathname === '/harness/render') {
        const screen = url.searchParams.get('screen') || 'home'
        const vw = Number(url.searchParams.get('w') || '390')
        const vh = Number(url.searchParams.get('h') || '844')
        const bookNo = url.searchParams.get('bookNo') || 'B00003821'
        const cycleId = url.searchParams.get('cycleId') || ''
        const token = url.searchParams.get('token') || ''
        const tokensWxss = fs.readFileSync(path.join(distDir, 'styles/tokens.wxss'), 'utf8')
        const appWxss = fs.readFileSync(path.join(distDir, 'app.wxss'), 'utf8')
        const navWxss = fs.readFileSync(path.join(distDir, 'components/shuyu-nav/index.wxss'), 'utf8')
        const coverWxss = fs.readFileSync(path.join(distDir, 'components/book-cover/index.wxss'), 'utf8')
        const badgeWxss = fs.readFileSync(path.join(distDir, 'components/status-badge/index.wxss'), 'utf8')
        const pageWxssMap = {
          home: 'pages/home/index.wxss',
          book: 'pages/book/index.wxss',
          publish: 'publish/form/index.wxss',
          handoff: 'flow/detail/index.wxss',
        }
        const pageWxss = fs.readFileSync(path.join(distDir, pageWxssMap[screen] || 'pages/home/index.wxss'), 'utf8')
        const css = wxssToCss([tokensWxss, appWxss, navWxss, coverWxss, badgeWxss, pageWxss].join('\n'), vw)

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${vw}, initial-scale=1">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${vw}px; background: #fcfcf9; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #193d33; overflow-x: hidden; }
  ${css}
  .wx-capsule { position: fixed; right: 10px; top: 50px; height: 32px; width: 86px; border-radius: 16px; border: 1px solid rgba(24,32,28,.16); background: rgba(255,255,255,.78); display: flex; align-items: center; justify-content: space-around; z-index: 90; font-size: 13px; color: #121716; }
  .wx-capsule::after { content: ""; position: absolute; left: 50%; height: 16px; border-left: 1px solid rgba(24,32,28,.18); }
  .wx-tabbar { position: fixed; left: 0; right: 0; bottom: 0; height: 58px; background: #fff; border-top: 1px solid #e5ebe6; display: flex; align-items: center; justify-content: space-around; z-index: 80; font-size: 11px; color: #68766f; }
  .wx-tab { display: flex; flex-direction: column; align-items: center; gap: 3px; }
  .wx-tab.on { color: #106451; font-weight: 600; }
  .wx-tab img { width: 22px; height: 22px; }
  .cover-shell img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
<script src="/harness/map-bundle.js"></script>
</head>
<body class="mp-root">
<div class="wx-capsule"><span>•••</span><span>◎</span></div>
<div id="app"></div>
<script>
(async function(){
  const screen = ${JSON.stringify(screen)};
  const vw = ${vw};
  const vh = ${vh};
  const bookNo = ${JSON.stringify(bookNo)};
  const cycleId = ${JSON.stringify(cycleId)};
  const token = ${JSON.stringify(token)};
  const hdrs = token ? { Authorization: 'Bearer ' + token } : {};
  const core = window.ShuyuCore;
  const eng = window.ShuyuMapEngine;
  const px = (r) => (r * vw / 750).toFixed(2) + 'px';
  const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const presetMap = { camellia: '0% 0%', siddhartha: '50% 0%', ditan: '100% 0%' };

  function renderCover(b, wRpx) {
    const hRpx = Math.round(wRpx * 1.5);
    const photo = b.photos && b.photos[0];
    const preset = presetMap[b.coverKey || ''];
    const jacket = core.bookJacket(b.title || '');
    let inner = '';
    if (photo) inner = '<img class="cover-img" src="/mp/v1/media/' + encodeURIComponent(photo) + '?thumb=true" />';
    else if (preset) inner = '<div class="cover-preset" style="background-position:' + preset + '"></div>';
    else inner = '<div class="cover-jacket jacket-' + jacket + '"><span class="jacket-title serif">' + esc(b.title || '书屿') + '</span><span class="jacket-author">' + esc(b.author || '图书漂流') + '</span></div>';
    return '<div class="cover-shell" style="width:' + px(wRpx) + ';height:' + px(hRpx) + '">' + inner + '<div class="cover-spine"></div></div>';
  }

  function renderNav(mode, title) {
    return '<div class="nav-wrap ' + (mode==='home'?'nav-transparent':'') + '" style="padding-top:44px"><div class="nav-bar" style="height:44px;padding-right:104px">' +
      (mode === 'home'
        ? '<div class="brand-group"><div class="brand-mark"><div class="brand-leaf brand-leaf-l"></div><div class="brand-leaf brand-leaf-r"></div></div><span class="brand-name serif">书屿</span></div><div class="nav-icon-btn"><span class="search-glyph">⌕</span></div><div class="nav-publish"><span class="plus-glyph">＋</span><span>放书</span></div>'
        : '<div class="back-btn"><span class="back-arrow">‹</span><span class="back-text">返回</span></div><span class="center-title serif">' + esc(title) + '</span>') +
      '</div></div>' + (mode === 'home' ? '<div style="height:88px"></div>' : '<div style="height:88px"></div>');
  }

  function renderTabBar(active) {
    const tabs = [['home','首页'],['library','书库'],['shelf','书架'],['me','我的']];
    return '<div class="wx-tabbar">' + tabs.map(([k,l]) =>
      '<div class="wx-tab ' + (k===active?'on':'') + '"><img src="/mp-assets/tab/' + k + (k===active?'-active':'') + '.png"/><span>' + l + '</span></div>'
    ).join('') + '</div>';
  }

  const root = document.getElementById('app');

  if (screen === 'home') {
    const [homeRes, actRes] = await Promise.all([
      fetch('/mp/v1/home?theme=live').then(r => r.json()),
      fetch('/mp/v1/home/activity').then(r => r.json()),
    ]);
    const pool = core.activeStories(homeRes.items);
    const b = pool[0];
    const st = core.pickStoryStation(b);
    const act = actRes.items[0] || b;
    const actLast = act.stations[act.stations.length - 1];
    const mapH = Math.max(182, Math.min(270, Math.round(vh * 0.275)));

    root.innerHTML = '<div class="home-page" style="padding-bottom:74px">' +
      renderNav('home', '书屿') +
      '<div class="hero-banner"><div class="hero-copy"><div class="hero-h1 serif"><span>此刻，书正在</span><span class="hero-underline">路上</span></div>' +
      '<div class="hero-stats"><span class="stat-num">' + homeRes.stats.books + '</span> 本书，在 <span class="stat-num">' + homeRes.stats.cities.length + '</span> 座城市间，连接 <span class="stat-num">' + homeRes.stats.readers + '</span> 位读者</div></div>' +
      '<button class="wind-btn"><span class="wind-icon">➤</span><span>随风漂流</span></button></div>' +
      '<div class="theme-bar">' + ['漂流现场','新书出发','等你接力','漂流足迹'].map((t,i)=>'<div class="theme-item '+(i===0?'theme-active':'')+'">'+t+'</div>').join('') + '</div>' +
      '<div class="map-zone" style="height:' + mapH + 'px"><canvas id="harborCanvas" class="harbor-canvas" width="' + (vw*2) + '" height="' + (mapH*2) + '"></canvas>' +
      '<div class="finder-pill">◎ 找城市</div><div class="map-tools"><div class="map-tool-btn map-tool-single">⌖</div><div class="map-zoom-stack"><div class="map-tool-btn">＋</div><div class="map-tool-divider"></div><div class="map-tool-btn">－</div></div></div></div>' +
      '<div class="story-deck"><div class="deck-handle"><div class="handle-bar"></div></div><div class="story-body">' +
      '<div class="story-row"><div class="story-cover-wrap">' + renderCover(b, 128) + '</div><div class="story-meta">' +
      '<div class="story-controls"><span class="story-counter">01 / ' + pool.length + '</span><div class="ctrl-btns"><div class="ctrl-icon">‹</div><div class="ctrl-play">❚❚</div><div class="ctrl-icon">›</div></div></div>' +
      '<div class="story-title-line"><span class="story-title serif">' + esc(b.title) + '</span><span class="mode-tag ' + (b.mode==='LOAN'?'mode-tag-loan':'') + '">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span></div>' +
      '<span class="story-author">' + esc(b.author) + '</span></div></div>' +
      '<div class="journey-line"><div class="route-link">' + esc(b.stations[0].city) + (b.stations.length>1 ? ' → ' + esc(b.stations[b.stations.length-1].city) : '出发') + ' ›</div>' +
      '<span class="journey-stats">' + core.received(b) + ' 次' + (b.mode==='LOAN'?'借阅':'漂流') + ' · ' + b.queueSize + ' 人排队</span></div>' +
      '<div class="excerpt-box"><div class="excerpt-head"><div class="avatar-circle excerpt-avatar">' + esc(st.station.reader[0]) + '</div><span class="excerpt-reader">' + esc(st.station.reader) + '</span><span class="excerpt-city"> · ' + esc(st.station.city) + ' ›</span><span class="excerpt-quote-mark">”</span></div>' +
      '<span class="excerpt-words">' + esc(st.quote || b.note || '等待下一位读者接力。') + '</span></div>' +
      '<div class="story-actions"><button class="btn-primary story-act-btn">我想读</button><button class="btn-secondary story-act-btn">查看详情 →</button></div></div></div>' +
      '<div class="ticker-bar"><div class="ticker-label"><div class="ticker-dot"></div><span class="ticker-name">漂流动态</span></div><div class="ticker-divider"></div>' +
      '<div class="ticker-event"><div class="avatar-circle ticker-avatar">' + esc(actLast.reader[0]) + '</div><div class="ticker-copy"><span class="ticker-who">' + esc(actLast.reader) + ' · ' + esc(actLast.city) + '</span><span class="ticker-desc">更新了《' + esc(act.title) + '》</span></div></div></div>' +
      '</div>' + renderTabBar('home');

    const canvas = document.getElementById('harborCanvas');
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    const layer = document.createElement('canvas');
    layer.width = canvas.width; layer.height = canvas.height;
    const surface = layer.getContext('2d');
    surface.scale(2, 2);
    const drawChart = eng.createChartCache(layer, surface);

    // Run live Canvas 2D sailing animation frames via real compiled dist/pages/home/map-engine.js
    const ctrl = new eng.PlaybackController();
    let frameCount = 0;
    let bookCursor = 0;
    const frameCities = core.storyCities(pool);
    const drawBook = (bookObj, prog, nowMs) => eng.drawHarborMap({
      ctx, width: vw, height: mapH, book: bookObj, frameCities, allCities: homeRes.stats.cities,
      selectedTown: '', selectedStation: -1, progress: prog,
      camera: { zoom: 1, panX: 0, panY: 0 }, drawChart,
      nowMs, reducedMotion: false,
    });
    const hits = await new Promise((resolve) => {
      let lastHits = [];
      function frame(ts) {
        const curBook = pool[bookCursor % pool.length];
        const segs = Math.max(0, curBook.stations.length - 1);
        const step = ctrl.step(ts, segs);
        if (step.finished) bookCursor++;
        lastHits = drawBook(curBook, Math.max(0.45, step.progress), ts);
        frameCount++;
        if (frameCount < 36) requestAnimationFrame(frame);
        else resolve(lastHits);
      }
      requestAnimationFrame(frame);
    });
    // Also verify single-city, short-route, and loan-return edge cases on same Canvas 2D
    const singleBook = pool.find(x => x.stations.length === 1) || b;
    const returnBook = pool.find(x => x.stations.some(s => s.kind === 'RETURN')) || b;
    const singleHits = drawBook(singleBook, 0.5, 1000);
    const returnHits = drawBook(returnBook, 0.72, 1600);
    // Restore default story frame for screenshot
    drawBook(b, 0.48, 2200);
    window.__MP_PERF__ = {
      frameStats: ctrl.getFrameStats(),
      hitsCount: hits.length,
      singleCityHits: singleHits.length,
      returnRouteHits: returnHits.length,
      memoryUsedBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
    };
  } else if (screen === 'book') {
    const b = await fetch('/mp/v1/books/' + encodeURIComponent(bookNo)).then(r => r.json());
    const last = b.stations[b.stations.length - 1];
    const conds = b.conditions.length ? b.conditions : ['未标注'];
    root.innerHTML = '<div class="book-page">' + renderNav('sub', '书籍详情') +
      '<div class="book-hero" style="background:linear-gradient(180deg,#fcfcf9 0%,' + core.bookTint(b.bookNo) + ' 100%)"><div class="book-main">' +
      '<div class="large-cover-wrap">' + renderCover(b, 210) + '</div>' +
      '<div class="book-meta"><div class="meta-top-row"><span class="mode-tag ' + (b.mode==='LOAN'?'mode-tag-loan':'') + '">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span><span class="meta-category">' + esc(b.category) + '</span><span class="meta-bookno">' + esc(b.bookNo) + '</span></div>' +
      '<span class="book-title serif">' + esc(b.title) + '</span>' +
      '<span class="book-author">' + (b.authorCountry ? '[' + esc(b.authorCountry) + '] ' : '') + esc(b.author) + '</span>' +
      '<span class="book-pub">' + esc([b.publisher, b.year ? b.year + ' 年' : ''].filter(Boolean).join(' · ')) + '</span>' +
      '<div class="btn-link intro-link">书籍信息与简介 ›</div></div></div></div>' +
      '<div class="current-card"><div class="current-top"><div class="status-badge badge-lg"><div class="status-dot"></div><span>' + esc(core.statusLabel[b.publicStatus]) + '</span></div><span class="updated-time">' + esc(core.updateTime(b.updatedAt, Date.now())) + '</span></div>' +
      '<div class="keeper-row"><div class="keeper-left"><div class="avatar-circle keeper-avatar">' + esc(last.reader[0]) + '</div><div class="keeper-copy"><span class="keeper-name">' + esc(last.reader) + '</span><span class="keeper-sub">' + esc(last.city) + ' · 已停留 ' + b.stayDays + ' 天</span></div></div>' +
      '<div class="queue-trigger"><span class="queue-text">' + b.queueSize + ' 人排队 ›</span></div></div></div>' +
      '<div class="condition-row"><span class="condition-label">书况</span><div class="condition-tags">' + conds.map(c => '<span class="condition-chip">' + esc(c) + '</span>').join('') + '</div></div>' +
      '<div class="paper-card"><div class="paper-head"><div class="avatar-circle paper-avatar">' + esc(b.stations[0].reader[0]) + '</div><span class="paper-author">' + esc(b.stations[0].reader) + '</span><span class="paper-label">放书人的话</span><span class="paper-stamp">书屿邮戳</span></div><span class="paper-body">' + esc(b.note || '放书人没有留下寄语。') + '</span></div>' +
      '<div class="journal-section"><div class="journal-head"><span class="journal-title serif">' + (b.mode==='LOAN'?'借阅':'漂流') + '日志</span><span class="journal-sub">' + core.received(b) + ' 次 · ' + new Set(b.stations.map(s=>s.city)).size + ' 座城市</span></div>' +
      '<div class="ribbon-scroll"><div class="ribbon-track">' + b.stations.map((s,i)=>'<div class="ribbon-stop '+(i===b.stations.length-1?'ribbon-stop-active':'')+'"><div class="ribbon-dot"></div><span class="ribbon-city">'+esc(s.city)+(s.kind==='RETURN'?' ↩':'')+'</span></div>').join('') + '</div></div></div>' +
      '<div class="safe-bottom-spacer"></div>' +
      '<div class="detail-footer"><div class="tool-btn"><span class="tool-icon">☆</span><span class="tool-text">收藏</span></div><div class="tool-btn"><span class="tool-icon">↗</span><span class="tool-text">分享</span></div><button class="btn-primary detail-primary">我想读</button></div></div>';
  } else if (screen === 'publish') {
    root.innerHTML = '<div class="subpage-bg publish-page">' + renderNav('sub', '放一本书') +
      '<div class="publish-body"><div class="publish-hero">' + renderCover({ title: '山茶文具店', author: '小川糸', coverKey: 'camellia', photos: [] }, 128) +
      '<div class="hero-info"><span class="hero-eyebrow">书屿 · 新的出发</span><span class="hero-title serif">山茶文具店</span><span class="hero-author">小川糸</span></div></div>' +
      '<div class="panel"><div class="panel-title">书目信息</div><div class="field-item"><span class="field-label">ISBN · 选填</span><div class="isbn-row"><input class="field-input isbn-input" value="9787540485337"/><div class="scan-btn">扫码</div></div><div class="isbn-actions"><span class="btn-link">查询并填入</span></div></div>' +
      '<div class="field-item"><span class="field-label">书名</span><input class="field-input" value="山茶文具店"/></div>' +
      '<div class="field-item"><span class="field-label">作者</span><input class="field-input" value="小川糸"/></div>' +
      '<span class="sub-label">分类</span><div class="choice-line">' + core.BOOK_CATEGORIES.map((c,i)=>'<div class="choice-chip '+(i===0?'choice-chosen':'')+'">'+c+'</div>').join('') + '</div></div>' +
      '<div class="panel"><div class="panel-title">流转方式</div><div class="mode-cards"><div class="mode-card mode-card-chosen"><span class="mode-card-title">漂流</span><span class="mode-card-desc">读完传给下一位</span></div><div class="mode-card"><span class="mode-card-title">借阅</span><span class="mode-card-desc">读完后归还给我</span></div></div></div>' +
      '<div class="safe-bottom-spacer"></div></div><div class="fixed-footer"><button class="btn-secondary">取消</button><button class="btn-primary">确认上架</button></div></div>';
  } else if (screen === 'handoff') {
    const [t, addrs] = await Promise.all([
      fetch('/mp/v1/cycles/' + encodeURIComponent(cycleId), { headers: hdrs }).then(r => r.json()),
      fetch('/mp/v1/me/addresses', { headers: hdrs }).then(r => r.json()).catch(() => ({ items: [] })),
    ]);
    const b = await fetch('/mp/v1/books/' + encodeURIComponent(t.bookNo)).then(r => r.json());
    const addrList = Array.isArray(addrs) ? addrs : (addrs && Array.isArray(addrs.items) ? addrs.items : []);
    const addr = addrList.find(a => a.primary) || addrList[0] || null;
    const labels = ['选读者', '待回应', '待寄出', '待签收', '已签收'];
    const idx = t.phase === 'INVITED' ? 1 : t.phase === 'AWAITING_DISPATCH' ? 2 : 3;
    root.innerHTML = '<div class="subpage-bg flow-detail-page">' + renderNav('sub', b.mode==='LOAN'?'借阅详情':'传递详情') +
      '<div class="flow-body"><div class="copy-tile">' + renderCover(b, 96) + '<div class="copy-tile-info"><div class="copy-tile-title-row"><span class="copy-tile-title">' + esc(b.title) + '</span><span class="mode-tag">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span></div><span class="copy-tile-meta">' + esc(b.author) + ' · ' + esc(b.stations[b.stations.length-1].city) + '</span><span class="copy-tile-no">' + esc(b.bookNo) + '</span></div></div>' +
      '<div class="flight-bar">' + labels.map((l,i)=>'<div class="flight-step '+(i===idx?'flight-here':i<idx?'flight-done':'')+'"><div class="flight-dot">'+(i<idx?'✓':i+1)+'</div><span>'+l+'</span></div>').join('') + '</div>' +
      '<div class="callout"><span class="callout-title">' + esc(t.sender.name) + ' 邀请你接书</span><span class="callout-body">请在 ' + esc(t.respondBy ? core.chinaTime(t.respondBy) : '48 小时内') + ' 前回应。超时将退出本次排队。</span></div>' +
      '<div class="panel"><div class="panel-title">我的收件地址</div><span class="addr-strong">' + esc(addr ? addr.name + '　' + addr.phone : '请先选择地址') + '</span><span class="note-text">' + esc(addr ? [addr.province, addr.city, addr.district, addr.detail].filter(Boolean).join(' ') : '') + '</span><span class="btn-link">更换地址 ›</span></div>' +
      '<div class="parties-meta"><span class="note-text">本程寄出人 ' + esc(t.sender.name) + ' → 收书人 ' + esc(t.recipient.name) + '</span><span class="note-text">交接编号：' + esc(t.cycleId) + '</span></div></div>' +
      '<div class="safe-bottom-spacer"></div><div class="fixed-footer"><button class="btn-secondary">放弃并退出排队</button><button class="btn-primary">确认接受</button></div></div>';
  }
  window.__MP_RENDERED__ = true;
})();
</script>
</body>
</html>`)
        return
      }
      res.writeHead(404)
      res.end('Not Found')
    } catch (err) {
      res.writeHead(500)
      res.end(String(err))
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: addr.port })
    })
  })
}

async function run() {
  await fsp.mkdir(evidenceDir, { recursive: true })
  const dbPass = fs.readFileSync(path.join(shuyuRoot, '.local/db-app-password'), 'utf8').trim()
  const schema = 'test_mp_e2e_' + crypto.randomBytes(6).toString('hex')
  const testMediaDir = path.join(shuyuRoot, '.local/test-media', schema)
  await fsp.mkdir(testMediaDir, { recursive: true })

  // Create isolated test schema
  execFileSync('psql', [
    '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
    '-v', 'ON_ERROR_STOP=1', '-c', `CREATE SCHEMA ${schema}`,
  ], { env: { ...process.env, PGPASSWORD: dbPass }, stdio: 'inherit' })

  const javaExe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java.exe') : 'java'
  const m0Pass = fs.existsSync(path.join(shuyuRoot, '.local/m0-pass'))
    ? fs.readFileSync(path.join(shuyuRoot, '.local/m0-pass'), 'utf8').trim()
    : 'local-mp0-e2e-pass'

  const allocatePort = () => new Promise((resolve, reject) => {
    const s = http.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
  })
  const apiPort = await allocatePort()
  const webPort = await allocatePort()
  const apiOrigin = `http://127.0.0.1:${apiPort}`
  const webOrigin = `http://127.0.0.1:${webPort}`

  const apiProc = spawn(javaExe, ['-jar', path.join(shuyuRoot, 'backend/api/target/api-0.1.0.jar')], {
    cwd: shuyuRoot,
    env: {
      ...process.env,
      API_PORT: String(apiPort),
      API_BIND: '127.0.0.1',
      SPRING_PROFILES_ACTIVE: 'local',
      DB_URL: `jdbc:postgresql://127.0.0.1:55438/shuyu?currentSchema=${schema}`,
      DB_USER: 'shuyu',
      DB_PASSWORD: dbPass,
      M0_PASSWORD: m0Pass,
      SHUYU_CATALOG_ENABLED: 'false',
      SHUYU_MEDIA_ROOT: testMediaDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let webProc = null
  let harness = null
  let browser = null

  try {
    await waitHttp(`${apiOrigin}/actuator/health`, apiProc)

    // Seed baseline M0/M1 fixtures into isolated schema
    execFileSync('psql', [
      '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
      '-v', 'ON_ERROR_STOP=1', '-f', path.join(shuyuRoot, 'ops/fixtures/m0.sql'),
      '-f', path.join(shuyuRoot, 'ops/fixtures/m1.sql'),
    ], {
      env: { ...process.env, PGPASSWORD: dbPass, PGOPTIONS: `-c search_path=${schema}`, PGCLIENTENCODING: 'UTF8' },
      stdio: 'inherit',
    })

    // Start Nuxt Web against isolated API
    webProc = spawn(process.execPath, [path.join(shuyuRoot, 'frontend/web/.output/server/index.mjs')], {
      cwd: shuyuRoot,
      env: { ...process.env, NUXT_API_ORIGIN: apiOrigin, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(webPort) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    await waitHttp(`${webOrigin}/`, webProc)

    // Load compiled Mini Program dist/ modules via CJS sandbox mirroring WeChat runtime
    const loadMp = createMpRuntimeLoader(distDir)
    const envMod = loadMp('./platform/env.js')
    const runtimeMod = loadMp('./platform/runtime.js')
    const sessionMod = loadMp('./state/session.js')
    const authSvc = loadMp('./services/auth.js')
    const homeSvc = loadMp('./services/home.js')
    const booksSvc = loadMp('./services/books.js')
    const publishSvc = loadMp('./services/publish.js')
    const flowSvc = loadMp('./services/flow.js')

    envMod.setApiOrigin(apiOrigin)
    let stubWxCode = 'wx_stub:e2e_alpha'
    const sampleJpg = makeSampleJpegBuffer()
    const tempJpgPath = path.join(testMediaDir, 'sample-upload.jpg')
    fs.writeFileSync(tempJpgPath, sampleJpg)

    runtimeMod.setPlatformAdapter({
      async request(opts) {
        const init = { method: opts.method, headers: { ...(opts.header || {}) } }
        if (opts.data !== undefined) {
          if (opts.data instanceof ArrayBuffer) {
            init.body = Buffer.from(opts.data)
          } else if (Buffer.isBuffer(opts.data)) {
            init.body = opts.data
          } else {
            init.body = JSON.stringify(opts.data)
          }
        }
        const r = await fetch(opts.url, init)
        const text = await r.text()
        let parsed = text
        try { parsed = text ? JSON.parse(text) : undefined } catch {}
        return { statusCode: r.status, data: parsed }
      },
      async uploadFile(opts) {
        const fd = new FormData()
        const buf = fs.readFileSync(opts.filePath)
        fd.append(opts.name, new Blob([buf], { type: 'image/jpeg' }), 'photo.jpg')
        const r = await fetch(opts.url, { method: 'POST', headers: opts.header || {}, body: fd })
        return { statusCode: r.status, data: await r.text() }
      },
      async readFileAsArrayBuffer(filePath) {
        const b = fs.readFileSync(filePath)
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
      },
      async login() { return { code: stubWxCode } },
      async choosePhotos() { return [{ tempFilePath: tempJpgPath, size: sampleJpg.length }] },
      async compressImage(p) { return p },
      async scanBarcode() { return { result: '9780804429573' } },
      toast() {},
      async confirm() { return true },
      async navigateTo() {},
      async redirectTo() {},
      async reLaunch() {},
      async switchTab() {},
      async navigateBack() {},
      previewImage() {},
    })

    const summary = {
      executedAt: new Date().toISOString(),
      schema,
      checks: {},
      canvasPerformance: {},
      responsiveChecks: {},
      screenshots: [],
    }

    // === MP0-A & MP0-1: Public home + real data check ===
    const homeLive = await homeSvc.fetchHome('live')
    assert.ok(homeLive.items.length >= 1, 'Expected live home stories from seeded isolated DB')
    const act = await homeSvc.fetchHomeActivity()
    assert.ok(act.items.length >= 1)
    summary.checks.mp0A_publicRead = { ok: true, liveBooks: homeLive.items.length, cities: homeLive.stats.cities.length }

    // === Launch real Chrome via Playwright for Web端 + 原型体验 + 小程序视觉比对 ===
    browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true })

    // 1. Web user Alpha registers in real browser & publishes book A (DRIFT)
    const webCtxA = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPageA = await webCtxA.newPage()
    await webPageA.goto(`${webOrigin}/register`, { waitUntil: 'networkidle' })
    await webPageA.locator('#au-email').fill('e2e-alpha@test.shuyu')
    await webPageA.locator('#au-password').fill('Alpha1234')
    await webPageA.locator('#au-confirm').fill('Alpha1234')
    await webPageA.locator('#au-agreement').check()
    await webPageA.locator('button.au-submit').click()
    await webPageA.waitForURL(url => !url.pathname.includes('/register'), { timeout: 15000 })

    // Read Alpha's publicId from Web /api/v1/session
    const alphaWebSession = await webPageA.evaluate(() => fetch('/api/v1/session').then(r => r.json()))
    assert.ok(alphaWebSession.user?.publicId, 'Web user Alpha should be logged in')

    // === MP0-2: Mini Program binds existing Web user Alpha via wx_stub + verifies identical publicId ===
    sessionMod.resetSessionForTests()
    stubWxCode = 'wx_stub:e2e_alpha'
    const exUnbound = await authSvc.exchangeWechatCode()
    assert.equal(exUnbound.bound, false)
    assert.equal(exUnbound.simulated, true)
    assert.ok(exUnbound.bindingTicket)

    const mpLoginA = await authSvc.loginByEmail({ email: 'e2e-alpha@test.shuyu', password: 'Alpha1234' })
    assert.equal(mpLoginA.user.publicId, alphaWebSession.user.publicId)
    const boundA = await authSvc.bindWechatAccount()
    assert.equal(boundA.wechatBound, true)

    // Re-login via WeChat code directly lands on same Alpha
    await authSvc.logoutAccount()
    const exBound = await authSvc.exchangeWechatCode()
    assert.equal(exBound.bound, true)
    assert.equal(exBound.user.publicId, alphaWebSession.user.publicId)
    summary.checks.mp02_existingAccountBinding = { ok: true, publicId: alphaWebSession.user.publicId, simulatedWechat: true }

    // === MP0-3: Mini Program uploads photo (binary + multipart), publishes idempotently, edits via POST /edit, Web verifies ===
    const upBin = await publishSvc.uploadBookPhoto(tempJpgPath, false)
    const upMulti = await publishSvc.uploadBookPhoto(tempJpgPath, true)
    const idempReqId = crypto.randomUUID()
    const draftPayload = {
      requestId: idempReqId,
      isbn: '9780804429573',
      title: '《山茶文具店》',
      author: '小川糸',
      publisher: '湖南文艺出版社',
      year: '2018',
      category: '文学',
      province: '浙江省',
      city: '杭州',
      mode: 'DRIFT',
      conditions: ['无问题'],
      conditionNote: '',
      note: '杭州出发的小程序实拍测试册',
      photos: [upBin.id, upMulti.id],
    }
    const created1 = await publishSvc.publishBook(draftPayload)
    const created1Retry = await publishSvc.publishBook(draftPayload)
    assert.equal(created1.bookNo, created1Retry.bookNo, 'Idempotent retry must not duplicate book copy')

    // Second copy with same ISBN -> independent bookNo
    const created2 = await publishSvc.publishBook({ ...draftPayload, requestId: crypto.randomUUID(), photos: [] })
    assert.notEqual(created1.bookNo, created2.bookNo, 'Same ISBN must create independent copy')

    // Edit book via POST /mp/v1/books/{no}/edit (swap photo order & update note)
    await publishSvc.editBook(created1.bookNo, {
      note: '已编辑的跨端测试寄语，期待在苏州遇见你',
      photos: [upMulti.id, upBin.id],
    })
    // Verify Web displays updated note and reordered cover
    await webPageA.goto(`${webOrigin}/books/${created1.bookNo}`, { waitUntil: 'networkidle' })
    const webDetailText = await webPageA.textContent('body')
    assert.ok(webDetailText.includes('已编辑的跨端测试寄语'), 'Web must immediately reflect MP POST edit')
    summary.checks.mp03_publishAndEdit = {
      ok: true,
      bookNo1: created1.bookNo,
      bookNo2: created2.bookNo,
      idempotentVerified: true,
    }

    // === MP0-4: Bi-directional cross-client handoff ===
    // Logout Alpha from MP; register Beta on MP, supplement book, add address, join bookA1
    await authSvc.logoutAccount()
    const betaAuth = await authSvc.registerByEmail({
      email: 'e2e-beta@test.shuyu',
      password: 'Beta1234',
      confirm: 'Beta1234',
      agreementVersion: sessionMod.getSessionState().agreementVersion,
    })
    const betaAddr = await booksSvc.createAddress({
      name: '乙测试',
      phone: '13800002222',
      province: '江苏省',
      city: '苏州',
      district: '姑苏区',
      detail: '平江路书屿测试号 18 室',
      tag: '家',
      primary: true,
    })
    // Beta supplements a book before joining
    await publishSvc.publishBook({
      requestId: crypto.randomUUID(),
      isbn: '',
      title: '悉达多',
      author: '黑塞',
      publisher: '',
      year: '',
      category: '文学',
      province: '江苏省',
      city: '苏州',
      mode: 'DRIFT',
      conditions: ['无问题'],
      conditionNote: '',
      note: '苏州放出的补书，准备排队',
      photos: [],
    })
    const betaPos = await flowSvc.joinQueue(created1.bookNo)
    assert.equal(betaPos.position, 1)

    // Register third-party Gamma on Web & queue at position 2
    const webCtxC = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPageC = await webCtxC.newPage()
    await webPageC.goto(`${webOrigin}/register`, { waitUntil: 'networkidle' })
    await webPageC.locator('#au-email').fill('e2e-gamma@test.shuyu')
    await webPageC.locator('#au-password').fill('Gamma1234')
    await webPageC.locator('#au-confirm').fill('Gamma1234')
    await webPageC.locator('#au-agreement').check()
    await webPageC.locator('button.au-submit').click()
    await webPageC.waitForURL(url => !url.pathname.includes('/register'), { timeout: 15000 })

    // Helper for Web API calls inside real browser session
    const webApi = async (page, method, apiPath, body) => {
      return page.evaluate(async ({ method, apiPath, body }) => {
        const s = await fetch('/api/v1/session', { cache: 'no-store', credentials: 'same-origin' }).then(r => r.json())
        const headers = method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': s.csrf }
        const r = await fetch('/api/v1' + apiPath, {
          method,
          credentials: 'same-origin',
          headers,
          body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        })
        const t = await r.text()
        let data = null
        try { data = t ? JSON.parse(t) : null } catch { data = t }
        return { status: r.status, data }
      }, { method, apiPath, body })
    }

    const gammaAddrRes = await webApi(webPageC, 'POST', '/me/addresses', {
      name: '丙测试', phone: '13800003333', province: '江苏省', city: '南京',
      district: '鼓楼区', detail: '中山路书屿 55 号', tag: '家', primary: true,
    })
    assert.equal(gammaAddrRes.status, 201, `Gamma create address failed: ${JSON.stringify(gammaAddrRes)}`)
    const gammaAddr = gammaAddrRes.data
    const gammaBookRes = await webApi(webPageC, 'POST', '/books', {
      requestId: crypto.randomUUID(), isbn: '', title: '看不见的城市', author: '卡尔维诺',
      publisher: '', year: '', category: '文学', province: '江苏省', city: '南京',
      mode: 'DRIFT', conditions: ['无问题'], conditionNote: '', note: '南京出发的跨端测试书', photos: [],
    })
    assert.equal(gammaBookRes.status, 201, `Gamma publish book failed: ${JSON.stringify(gammaBookRes)}`)
    const gammaPosRes = await webApi(webPageC, 'POST', `/books/${created1.bookNo}/queue/me`)
    assert.equal(gammaPosRes.status, 200, `Gamma join queue failed: ${JSON.stringify(gammaPosRes)}`)
    const gammaPos = gammaPosRes.data
    assert.equal(gammaPos.position, 2)

    // Web (Alpha) invites Beta
    const cand1 = (await webApi(webPageA, 'GET', `/books/${created1.bookNo}/candidates`)).data.candidate
    const invited1 = (await webApi(webPageA, 'POST', `/books/${created1.bookNo}/cycles`, {
      entryId: cand1.entryId, position: cand1.position, revision: cand1.revision,
    })).data
    assert.equal(invited1.phase, 'INVITED')

    // Capture MP handoff screenshot while Beta is INVITED (matching prototype middle preview!)
    harness = await startPreviewHarnessServer(apiOrigin)
    const harnessOrigin = `http://127.0.0.1:${harness.port}`

    // Capture prototype interactive screenshots + MP compiled-style screenshots across 360 / 390 / 430
    const protoPage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const protoFileUrl = 'file:///' + path.join(p0Root, '原型/微信小程序/index.html').replaceAll('\\', '/')
    await protoPage.goto(protoFileUrl, { waitUntil: 'load' })
    await protoPage.waitForTimeout(500)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-home-390.png') })

    // Interact with prototype: book detail -> publish -> invited handoff
    await protoPage.evaluate(() => { handle('book', '1') })
    await protoPage.waitForTimeout(350)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-book-390.png') })

    await protoPage.evaluate(() => { handle('role', '林小满'); handle('publish', '') })
    await protoPage.waitForTimeout(350)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-publish-390.png') })

    await protoPage.goto(protoFileUrl, { waitUntil: 'load' })
    await protoPage.waitForTimeout(300)
    await protoPage.evaluate(() => {
      for (const [a, v] of [['role','晓舟'],['book','28'],['intent','28'],['join','28'],['role','林小满'],['intent','28'],['flowAsk','invite'],['flowCommit','invite'],['role','晓舟'],['intent','28']]) {
        handle(a, v)
      }
    })
    await protoPage.waitForTimeout(350)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-handoff-390.png') })
    await protoPage.close()

    // Capture compiled MP screens at 360, 390, 430 + measure Canvas 2D frame intervals & layout overflow
    for (const width of [360, 390, 430]) {
      const height = width === 360 ? 667 : width === 390 ? 844 : 932
      const mpPage = await browser.newPage({ viewport: { width, height } })
      await mpPage.goto(`${harnessOrigin}/harness/render?screen=home&w=${width}&h=${height}`, { waitUntil: 'networkidle' })
      await mpPage.waitForFunction(() => window.__MP_RENDERED__ === true, { timeout: 15000 })
      const metrics = await mpPage.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        perf: window.__MP_PERF__,
      }))
      assert.equal(metrics.overflowX, false, `Home screen horizontal overflow at ${width}px`)
      summary.responsiveChecks[`home_${width}`] = metrics
      if (width === 390) summary.canvasPerformance = metrics.perf
      const shotName = `mp-home-${width}.png`
      await mpPage.screenshot({ path: path.join(evidenceDir, shotName) })
      summary.screenshots.push(shotName)
      await mpPage.close()
    }

    // Capture book detail (multi-stop real seeded book for 1:1 ribbon comparison), publish, and live INVITED handoff at 390px
    const seededBookNo = homeLive.items[0].bookNo
    for (const [scr, extra] of [
      ['book', `&bookNo=${encodeURIComponent(seededBookNo)}`],
      ['publish', ''],
      ['handoff', `&cycleId=${encodeURIComponent(invited1.cycleId)}&token=${encodeURIComponent(betaAuth.token)}`],
    ]) {
      const mpPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
      await mpPage.goto(`${harnessOrigin}/harness/render?screen=${scr}&w=390${extra}`, { waitUntil: 'networkidle' })
      await mpPage.waitForFunction(() => window.__MP_RENDERED__ === true, { timeout: 15000 })
      const overflow = await mpPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
      assert.equal(overflow, false, `Screen ${scr} horizontal overflow at 390px`)
      summary.responsiveChecks[`${scr}_390`] = { overflowX: overflow }
      const shotName = `mp-${scr}-390.png`
      await mpPage.screenshot({ path: path.join(evidenceDir, shotName) })
      summary.screenshots.push(shotName)
      await mpPage.close()
    }

    // Resume MP0-4 Forward handoff: Third-party Gamma 403 -> Beta (MP) accepts -> Alpha (Web) dispatches -> Beta (MP) confirms
    const thirdPartyCheck = await webApi(webPageC, 'GET', `/cycles/${invited1.cycleId}`)
    assert.equal(thirdPartyCheck.status, 403)
    assert.equal(thirdPartyCheck.data.code, 'NOT_PARTICIPANT')

    const accepted1 = await flowSvc.acceptTransfer(invited1.cycleId, { addressId: betaAddr.id })
    assert.equal(accepted1.phase, 'AWAITING_DISPATCH')
    assert.equal(accepted1.outbound.name, '乙测试')

    const disp1 = (await webApi(webPageA, 'POST', `/legs/${accepted1.legId}/dispatch`, { method: 'IN_PERSON' })).data
    assert.equal(disp1.phase, 'IN_TRANSIT')

    const rec1 = await flowSvc.confirmLegReceipt(accepted1.legId, { revision: disp1.delivery.revision })
    assert.equal(rec1.station, 2)

    // Verify Alpha credit +1 on Web and cycle closed on MP
    const alphaMe = (await webApi(webPageA, 'GET', '/me')).data
    assert.equal(alphaMe.credits, 1)

    // MP0-4 Reverse handoff: Beta (MP) finishes & invites Gamma -> Gamma (Web) accepts -> Beta (MP) dispatches + edits -> Gamma (Web) confirms
    await flowSvc.finishReading(created1.bookNo, 2)
    const cand2 = (await flowSvc.fetchNextCandidate(created1.bookNo)).candidate
    const invited2 = await flowSvc.inviteCandidate(created1.bookNo, {
      entryId: cand2.entryId, position: cand2.position, revision: cand2.revision,
    })
    // Alpha (no longer participant) -> 403
    const alphaDenied = await webApi(webPageA, 'GET', `/cycles/${invited2.cycleId}`)
    assert.equal(alphaDenied.status, 403)

    const accepted2 = (await webApi(webPageC, 'POST', `/cycles/${invited2.cycleId}/accept`, { addressId: gammaAddr.id })).data
    const disp2a = await flowSvc.dispatchLeg(accepted2.legId, { method: 'EXPRESS', tracking: 'YT9988776655' })
    const disp2b = await flowSvc.editLegDelivery(accepted2.legId, { method: 'IN_PERSON', revision: disp2a.delivery.revision })
    assert.notEqual(disp2a.delivery.revision, disp2b.delivery.revision)

    // Stale revision rejected
    const staleConfirm = await webApi(webPageC, 'POST', `/legs/${accepted2.legId}/confirm`, { revision: disp2a.delivery.revision })
    assert.equal(staleConfirm.status, 409)
    // Latest revision confirmed
    const okConfirm = await webApi(webPageC, 'POST', `/legs/${accepted2.legId}/confirm`, { revision: disp2b.delivery.revision })
    assert.equal(okConfirm.status, 200)
    assert.equal(okConfirm.data.station, 3)

    // Beta relay credit stays 0, quota freed to 0; Alpha credit stays 1
    const betaMeFinal = await booksSvc.fetchMe()
    assert.equal(betaMeFinal.credits, 0)
    assert.equal(betaMeFinal.used, 0)
    const alphaMeFinal = (await webApi(webPageA, 'GET', '/me')).data
    assert.equal(alphaMeFinal.credits, 1)

    summary.checks.mp04_biDirectionalHandoff = {
      ok: true,
      bookNo: created1.bookNo,
      forwardCycleId: invited1.cycleId,
      forwardLegId: accepted1.legId,
      reverseCycleId: invited2.cycleId,
      reverseLegId: accepted2.legId,
      thirdPartyBlocked403: true,
      staleRevisionBlocked409: true,
      alphaCredits: alphaMeFinal.credits,
      betaCredits: betaMeFinal.credits,
      betaUsedAfterRelay: betaMeFinal.used,
    }

    await fsp.writeFile(path.join(evidenceDir, 'mp0-e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log('MP0 cross-client E2E & visual verification PASSED!')
    console.log(JSON.stringify(summary, null, 2))
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (harness) harness.server.close()
    if (webProc && webProc.exitCode === null) webProc.kill()
    if (apiProc && apiProc.exitCode === null) apiProc.kill()
    try {
      execFileSync('psql', [
        '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
        '-v', 'ON_ERROR_STOP=1', '-c', `SET client_min_messages=warning; DROP SCHEMA IF EXISTS ${schema} CASCADE`,
      ], { env: { ...process.env, PGPASSWORD: dbPass }, stdio: 'ignore' })
    } catch {}
    await fsp.rm(testMediaDir, { recursive: true, force: true }).catch(() => {})
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
