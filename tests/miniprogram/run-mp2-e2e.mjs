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
const evidenceDir = path.join(shuyuRoot, '.local/evidence/mp2')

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

async function waitHttp(url, proc, timeoutMs = 45000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (proc && proc.exitCode !== null) {
      throw new Error(`Service exited early with code ${proc.exitCode} while waiting for ${url}`)
    }
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {}
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

function wxssToCss(wxss, viewportWidth) {
  const ratio = viewportWidth / 750
  return wxss
    .replace(/@import\s+["'][^"']+["'];?/g, '')
    .replace(/\bpage\b/g, '.mp-root')
    .replace(/url\(["']?\/assets\/([^"')]+)["']?\)/g, 'url("/mp-assets/$1")')
    .replace(/(-?\d+(?:\.\d+)?)rpx/g, (_, num) => `${(Number(num) * ratio).toFixed(2)}px`)
}

function startMp2HarnessServer(apiOrigin) {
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
        res.end(Buffer.from(await upstream.arrayBuffer()))
        return
      }
      if (url.pathname.startsWith('/mp-assets/')) {
        const rel = url.pathname.slice('/mp-assets/'.length).replace(/\.\./g, '')
        const abs = path.join(distDir, 'assets', rel)
        const ext = path.extname(abs).toLowerCase()
        res.writeHead(200, { 'Content-Type': ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : 'image/jpeg' })
        res.end(fs.readFileSync(abs))
        return
      }
      if (url.pathname === '/harness/core.js') {
        const coreCode = fs.readFileSync(path.join(distDir, 'shared/client-core.js'), 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
        res.end(`(function(){ const m={exports:{}}; (function(exports,module){ ${coreCode} })(m.exports,m); window.ShuyuCore=m.exports; })();`)
        return
      }
      if (url.pathname === '/harness/map-engine.js') {
        const code = fs.readFileSync(path.join(distDir, 'pages/home/map-engine.js'), 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
        res.end(`(function(){ const m={exports:{}}; const req=()=>window.ShuyuCore; (function(exports,require,module){ ${code} })(m.exports,req,m); window.ShuyuMapEngine=m.exports; })();`)
        return
      }
      if (url.pathname === '/harness/render') {
        const screen = url.searchParams.get('screen') || 'library-grid'
        const vw = Number(url.searchParams.get('w') || '390')
        const token = url.searchParams.get('token') || ''
        const bookNo = url.searchParams.get('bookNo') || ''
        const city = url.searchParams.get('city') || '杭州'
        const pageWxss =
          screen === 'book-detail'
            ? 'pages/book/index.wxss'
            : screen === 'home-city'
              ? 'pages/home/index.wxss'
              : 'pages/library/index.wxss'

        const cssParts = [
          'styles/tokens.wxss',
          'app.wxss',
          'components/shuyu-nav/index.wxss',
          'components/book-cover/index.wxss',
          'components/reader-avatar/index.wxss',
          'components/status-badge/index.wxss',
          pageWxss,
        ].map(rel => fs.readFileSync(path.join(distDir, rel), 'utf8'))
        const css = wxssToCss(cssParts.join('\n'), vw)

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
  button { font-family: inherit; border: none; outline: none; }
  input { font-family: inherit; outline: none; }
</style>
<script src="/harness/core.js"></script>
<script src="/harness/map-engine.js"></script>
</head>
<body class="mp-root">
<div class="wx-capsule"><span>•••</span><span>◎</span></div>
<div id="app"></div>
<script>
(async function(){
  const screen = ${JSON.stringify(screen)};
  const vw = ${vw};
  const token = ${JSON.stringify(token)};
  const bookNo = ${JSON.stringify(bookNo)};
  const city = ${JSON.stringify(city)};
  const hdrs = token ? { Authorization: 'Bearer ' + token } : {};
  const core = window.ShuyuCore;
  const px = (r) => (r * vw / 750).toFixed(2) + 'px';
  const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const presetMap = { camellia: '0% 0%', siddhartha: '50% 0%', ditan: '100% 0%' };

  function renderAvatar(idx, sizeRpx, anonymous = false) {
    if (anonymous || idx < 0) {
      return '<div class="ra-shell ra-anon" style="width:' + px(sizeRpx) + ';height:' + px(sizeRpx) + '">匿</div>';
    }
    const pos = core.avatarSpritePosition(idx);
    return '<div class="ra-shell" style="width:' + px(sizeRpx) + ';height:' + px(sizeRpx) + ';background-position:' + pos + '"></div>';
  }
  function renderCover(b, wRpx, large = false) {
    const hRpx = Math.round(wRpx * 1.5);
    const preset = presetMap[b.coverKey || ''];
    const jacket = core.bookJacket(b.title || '');
    const photo = b.photos && b.photos[0];
    const inner = photo
      ? '<img class="cover-img" src="/mp/v1/media/' + encodeURIComponent(photo) + '?thumb=true" />'
      : preset
        ? '<div class="cover-preset" style="background-position:' + preset + '"></div>'
        : '<div class="cover-jacket jacket-' + jacket + (large ? ' jacket-large' : '') + '"><span class="jacket-title serif">' + esc(b.title) + '</span><span class="jacket-author">' + esc(b.author) + '</span></div>';
    return '<div class="cover-shell" style="width:' + px(wRpx) + ';height:' + px(hRpx) + '">' + inner + '<div class="cover-spine"></div></div>';
  }
  function renderBadge(status, large = false) {
    const tone = status === 'DRIFT_TRANSIT' ? 'sending' : (status === 'DRIFT_READING' || status === 'LOAN_OUT') ? 'busy' : (status === 'UNLISTED' || status === 'TREASURED') ? 'ended' : 'ready';
    return '<span class="status-badge tone-' + tone + (large ? ' badge-lg' : '') + '"><span class="status-dot"></span><span>' + esc(core.statusLabel[status] || status) + '</span></span>';
  }
  function renderNav(mode, title, showPublish, backLabel) {
    return '<div class="nav-wrap ' + (mode === 'home' ? 'nav-transparent' : '') + '" style="padding-top:44px"><div class="nav-bar" style="height:44px;padding-right:104px">' +
      (mode === 'home'
        ? '<div class="brand-group"><div class="brand-mark"><div class="brand-leaf brand-leaf-l"></div><div class="brand-leaf brand-leaf-r"></div></div><span class="brand-name serif">书屿</span></div><div class="nav-icon-btn"><span class="search-glyph">⌕</span></div><div class="nav-publish"><span class="plus-glyph">＋</span><span>放书</span></div>'
        : mode === 'tab'
          ? '<span class="tab-title serif">' + esc(title) + '</span>' + (showPublish ? '<div class="nav-publish"><span class="plus-glyph">＋</span><span>放书</span></div>' : '')
          : '<div class="back-btn"><span class="back-arrow">‹</span><span class="back-text">' + esc(backLabel || '返回') + '</span></div><span class="center-title serif">' + esc(title) + '</span>') +
      '</div></div><div style="height:88px"></div>';
  }
  function renderTabBar(active) {
    const tabs = [['home','首页'],['library','书库'],['shelf','书架'],['me','我的']];
    return '<div class="wx-tabbar">' + tabs.map(([k,l]) =>
      '<div class="wx-tab ' + (k===active?'on':'') + '"><img src="/mp-assets/tab/' + k + (k===active?'-active':'') + '.png"/><span>' + l + '</span></div>'
    ).join('') + '</div>';
  }

  const root = document.getElementById('app');

  if (screen === 'library-categories' || screen === 'library-grid' || screen === 'library-list' || screen === 'library-filter') {
    const isList = screen === 'library-list';
    const isFilter = screen === 'library-filter';
    const q = isList ? '山茶' : '';
    const [pageData, rels, est] = await Promise.all([
      fetch('/mp/v1/books?status=ACTIVE&pageSize=20' + (q ? '&q=' + encodeURIComponent(q) : '')).then(r => r.json()),
      token ? fetch('/mp/v1/me/book-contexts', { headers: hdrs }).then(r => r.json()) : Promise.resolve({ items: [] }),
      fetch('/mp/v1/books/count?status=NO_QUEUE').then(r => r.json()),
    ]);
    const savedSet = new Set((rels.items || []).filter(i => i.saved).map(i => i.bookNo));
    const now = Date.now();
    const expanded = screen === 'library-categories'
    const selected = expanded ? '科普科技' : '全部'
    const pill = name => '<div class="cat-pill ' + (name === selected ? 'cat-active' : '') + '"><span class="cat-text">' + esc(name) + '</span></div>'
    const catsHtml = pill('全部') + '<div class="cat-grid">' +
      (expanded ? core.BOOK_CATEGORIES : core.libraryShortcuts(selected)).map(pill).join('') + '</div>'

    const cardsHtml = isList
      ? '<div class="list-collection">' + pageData.items.slice(0, 6).map(b => {
          const saved = savedSet.has(b.bookNo);
          const lastCity = b.stations[b.stations.length - 1]?.city || '';
          const live = core.isLiveStatus(b.publicStatus);
          return '<div class="list-card"><div class="list-gallery" style="background-color:' + core.bookTint(b.bookNo) + '">' + renderCover(b, 124) + '</div>' +
            '<div class="list-caption"><div class="card-title-row list-title-row"><span class="card-title serif">' + esc(b.title) + '</span><span class="mode-tag ' + (b.mode==='LOAN'?'mode-tag-loan':'') + '">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span></div>' +
            '<span class="card-author">' + esc(b.author) + ' · ' + esc(lastCity) + ' · ' + esc(b.bookNo) + '</span>' +
            '<span class="list-summary">' + esc(b.note || b.synopsis || b.author) + '</span>' +
            '<div class="card-nums">' + renderBadge(b.publicStatus) + '<span>' + (live ? ' · ' + b.queueSize + ' 人排队 · ' + core.received(b) + ' 次' + (b.mode==='LOAN'?'借阅':'漂流') + ' · ' + core.updateTime(b.updatedAt, now) : ' · 已结束') + '</span></div></div>' +
            '<div class="list-bookmark ' + (saved ? 'card-bookmark-on' : '') + '"><span>' + (saved ? '★' : '☆') + '</span></div></div>';
        }).join('') + '</div>'
      : '<div class="grid-collection">' + pageData.items.slice(0, 6).map(b => {
          const saved = savedSet.has(b.bookNo);
          const lastCity = b.stations[b.stations.length - 1]?.city || '';
          const live = core.isLiveStatus(b.publicStatus);
          return '<div class="grid-card"><div class="grid-gallery" style="background-color:' + core.bookTint(b.bookNo) + '">' + renderCover(b, 172) +
            '<div class="card-bookmark ' + (saved ? 'card-bookmark-on' : '') + '"><span>' + (saved ? '★' : '☆') + '</span></div></div>' +
            '<div class="card-caption"><div class="card-title-row"><span class="card-title serif">' + esc(b.title) + '</span><span class="mode-tag ' + (b.mode==='LOAN'?'mode-tag-loan':'') + '">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span></div>' +
            '<div class="card-author-row"><span class="card-author">' + esc(b.author) + '</span><span class="card-city">' + esc(lastCity) + '</span></div>' +
            '<div class="card-nums">' + renderBadge(b.publicStatus) + '<span>' + (live ? ' · ' + b.queueSize + ' 人排队 · ' + core.received(b) + ' 次' : ' · 已结束') + '</span></div>' +
            '<span class="card-updated">' + esc(core.updateTime(b.updatedAt, now)) + '</span></div></div>';
        }).join('') + '</div>';

    const statusOpts = core.validLibraryStatuses('', true);
    const filterSheet = isFilter ? '<div class="sheet-mask"><div class="sheet-panel">' +
      '<div class="sheet-head"><span class="sheet-title">筛选图书</span><div class="sheet-close">✕</div></div>' +
      '<div class="sheet-body" style="overflow:auto">' +
      '<span class="filter-group-title">流转方式</span><div class="filter-grid"><div class="filter-chip filter-chosen">不限</div><div class="filter-chip">漂流</div><div class="filter-chip">借阅</div></div>' +
      '<span class="filter-group-title">当前状态</span><div class="filter-grid">' +
      statusOpts.map(o => '<div class="filter-chip ' + (o.key==='NO_QUEUE'?'filter-chosen':'') + '"><span>' + esc(o.label) + '</span></div>').join('') +
      '</div><span class="r10-hint">仍在流转且当前队列为零，可能正在阅读或借出。</span>' +
      '<span class="filter-group-title">所在城市</span><div class="filter-grid filter-grid-4"><div class="filter-chip filter-chosen">全部</div>' +
      pageData.cities.slice(0, 7).map(c => '<div class="filter-chip"><span>' + esc(c) + '</span></div>').join('') +
      '</div></div><div class="sheet-foot"><button class="btn-secondary">重置</button><button class="btn-primary"><span>查看 ' + est.total + ' 本书</span></button></div></div></div>' : '';

    root.innerHTML = '<div class="library-page" style="padding-bottom:76px">' + renderNav('tab', '书库', true) +
      '<div class="search-wrap"><div class="search-box"><span class="search-icon">⌕</span><input class="search-input" value="' + esc(q) + '" placeholder="搜索书名或作者"/>' + (q ? '<div class="search-clear">✕</div>' : '') + '</div></div>' +
      (q ? '' : '<div class="discovery-banner"><span class="discovery-title serif">让好书，漂向下一站</span><button class="discovery-random-btn"><span>随机遇见一本 ›</span></button></div>') +
      '<div class="lib-sticky-bar"><div class="cat-bar ' + (expanded ? 'cat-expanded' : '') + '">' + catsHtml +
      '<div class="cat-more">' + (expanded ? '收起 ▴' : '更多 ▾') + '</div></div>' +
      '<div class="tools-row"><div class="tool-trigger ' + (isFilter?'tool-selected':'') + '"><span>筛选</span>' + (isFilter?'<span class="filter-badge">1</span>':'') + '</div>' +
      '<div class="tool-trigger"><span>最新上架 ▾</span></div><span class="tools-count">' + pageData.total + ' 本</span>' +
      '<div class="view-switch"><div class="view-btn ' + (!isList?'view-active':'') + '">⊞</div><div class="view-btn ' + (isList?'view-active':'') + '">☰</div></div></div>' +
      (q ? '<div class="chips-row"><div class="cond-chip"><span class="cond-chip-text">' + esc(q) + '</span><span class="cond-chip-x">✕</span></div><div class="btn-link chips-clear"><span>清空条件</span></div></div>' : '') +
      '</div>' + cardsHtml + filterSheet + '</div>' + renderTabBar('library');
  } else if (screen === 'book-detail') {
    const [book, queueRes, neighRes] = await Promise.all([
      fetch('/mp/v1/books/' + encodeURIComponent(bookNo)).then(r => r.json()),
      fetch('/mp/v1/books/' + encodeURIComponent(bookNo) + '/queue').then(r => r.json()),
      fetch('/mp/v1/books/' + encodeURIComponent(bookNo) + '/neighbors?status=ACTIVE&sort=NEWEST').then(r => r.json()),
    ]);
    const built = core.buildJourneyLog(book);
    const first = book.stations[0];
    const last = book.stations[book.stations.length - 1] || first;
    const live = core.isLiveStatus(book.publicStatus);
    const qPreview = (queueRes.items || []).slice(0, 4);
    const conds = book.conditions.length ? book.conditions : ['未标注'];
    const ribbonHtml = built.ribbonStops.length > 1
      ? '<div class="ribbon-scroll" style="overflow-x:auto"><div class="ribbon-track">' + built.ribbonStops.map((s, idx) =>
          '<div class="ribbon-stop ' + (idx === built.ribbonStops.length - 1 ? 'ribbon-stop-active' : '') + '"><div class="ribbon-dot"></div><span class="ribbon-city">' + esc(s.city) + (s.returning ? ' ↩' : '') + '</span></div>'
        ).join('') + '</div></div>'
      : '<span class="note-text">等待第一位读者接过这本书</span>';
    const segsHtml = built.segments.map((seg, idx) =>
      '<div class="record-item ' + (idx === built.segments.length - 1 ? 'record-active' : '') + '"><div class="record-line"></div>' +
      renderAvatar(seg.avatar, 58, seg.anonymous) +
      '<div class="record-body"><div class="record-head"><span class="record-reader">' + esc(seg.reader) + '</span><span class="record-stop">' + esc(seg.city) + ' · ' + esc(seg.badge) + '</span></div>' +
      '<span class="record-date">' + esc(seg.period) + '</span>' +
      (seg.message ? '<span class="record-msg">' + esc(seg.message) + '</span>' : '') +
      (seg.returnNote ? '<span class="record-return-note">' + esc(seg.returnNote) + '</span>' : '') +
      '</div></div>'
    ).join('');

    root.innerHTML = '<div class="book-page">' + renderNav('sub', '书籍详情', false, '书库') +
      '<div class="book-hero" style="background:linear-gradient(180deg,#fcfcf9 0%,' + core.bookTint(book.bookNo) + ' 100%)">' +
      '<div class="book-main"><div class="large-cover-wrap">' + renderCover(book, 210, true) + '<div class="cover-zoom-badge"><span>' + (book.photos.length > 1 ? book.photos.length + ' 图' : '⤢') + '</span></div></div>' +
      '<div class="book-meta"><div class="meta-top-row"><span class="mode-tag ' + (book.mode==='LOAN'?'mode-tag-loan':'') + '">' + (book.mode==='LOAN'?'借阅':'漂流') + '</span><span class="meta-category">' + esc(book.category) + '</span><span class="meta-bookno">' + esc(book.bookNo) + '</span></div>' +
      '<span class="book-title serif">' + esc(book.title) + '</span><span class="book-author">' + esc(book.author) + '</span>' +
      (book.publisher ? '<span class="book-pub">' + esc(book.publisher) + (book.year ? ' · ' + esc(book.year) + ' 年' : '') + '</span>' : '') +
      '<div class="btn-link intro-link"><span>' + (book.synopsis ? '书籍信息与简介 ›' : '书籍信息 ›') + '</span></div></div></div>' +
      (neighRes.items.length >= 2 ? '<div class="flip-bar"><div class="flip-btn"><span>‹ 上一本</span></div><span class="flip-sep">·</span><div class="flip-btn"><span>下一本 ›</span></div></div>' : '') +
      '</div>' +
      '<div class="current-card"><div class="current-top">' + renderBadge(book.publicStatus, true) + '<span class="updated-time">' + esc(core.updateTime(book.updatedAt, Date.now())) + '</span></div>' +
      '<div class="keeper-row"><div class="keeper-left">' + renderAvatar(last.readerId ? (last.avatar ?? 0) : -1, 74, !last.readerId) +
      '<div class="keeper-copy"><div class="keeper-name-line"><span class="keeper-name">' + esc(last.reader) + '</span><span class="keeper-role">当前持有人</span></div><span class="keeper-sub">' + esc(last.city) + ' · 已停留 ' + book.stayDays + ' 天</span></div></div>' +
      '<div class="queue-trigger">' + (qPreview.length ? '<div class="queue-avatars">' + qPreview.map(p => '<div class="queue-avatar-overlap">' + renderAvatar(p.avatar, 42) + '</div>').join('') + '</div>' : '') +
      '<span class="queue-text">' + (live ? (book.queueSize > 0 ? book.queueSize + ' 人排队 ›' : '还没有人排队 ›') : '已结束') + '</span></div></div></div>' +
      '<div class="condition-row"><div class="condition-label-btn"><span class="condition-label">书况 ⓘ</span></div><div class="condition-tags">' + conds.map(c => '<span class="condition-chip">' + esc(c) + '</span>').join('') + '</div></div>' +
      '<div class="paper-card"><div class="paper-head">' + renderAvatar(first.readerId ? (first.avatar ?? 0) : -1, 44, !first.readerId) + '<span class="paper-author">' + esc(first.reader) + '</span><span class="paper-label">放书人的话</span><span class="paper-stamp">书屿邮戳</span></div>' +
      '<span class="paper-body">' + esc(book.note || '放书人没有留下寄语。') + '</span></div>' +
      '<div class="journal-section"><div class="journal-head"><span class="journal-title serif">' + (book.mode==='LOAN'?'借阅':'漂流') + '日志</span><span class="journal-sub">' + built.tripsCount + ' 次' + (book.mode==='LOAN'?'借阅':'漂流') + ' · 途经 ' + built.uniqueCitiesCount + ' 座城市</span></div>' +
      ribbonHtml + '<div class="records-list">' + segsHtml + '</div></div>' +
      '<div class="safe-bottom-spacer"></div><div class="detail-footer"><div class="tool-btn tool-saved"><span class="tool-icon">★</span><span class="tool-text">已收藏</span></div><div class="tool-btn"><span class="tool-icon">↗</span><span class="tool-text">分享</span></div><button class="btn-primary detail-primary"><span>我想读</span></button></div></div>';
  } else if (screen === 'home-city') {
    const [homeRes, visit] = await Promise.all([
      fetch('/mp/v1/home?theme=live').then(r => r.json()),
      fetch('/mp/v1/cities/' + encodeURIComponent(city) + '/books?page=1').then(r => r.json()),
    ]);
    const mapH = 225;
    const hereHtml = (visit.here || []).slice(0, 3).map(b =>
      '<div class="town-row">' + renderCover(b, 72) + '<div class="town-row-info"><div class="town-row-title-line"><span class="town-row-title serif">' + esc(b.title) + '</span><span class="mode-tag ' + (b.mode==='LOAN'?'mode-tag-loan':'') + '">' + (b.mode==='LOAN'?'借阅':'漂流') + '</span></div>' +
      '<span class="town-row-sub">' + esc(b.author) + ' · ' + esc(core.statusLabel[b.publicStatus] || b.publicStatus) + (b.queueSize === 0 && (b.publicStatus==='DRIFT_READY'||b.publicStatus==='LOAN_READY') ? ' · 无人排队' : '') + '</span></div><span class="row-arrow">›</span></div>'
    ).join('');
    const pastHtml = (visit.past || []).length
      ? '<span class="town-group-title">曾经路过 · ' + visit.past.length + '</span>' + visit.past.slice(0, 2).map(b =>
          '<div class="town-row">' + renderCover(b, 72) + '<div class="town-row-info"><span class="town-row-title serif">' + esc(b.title) + '</span><span class="town-row-sub">现已抵达 ' + esc(b.stations[b.stations.length-1]?.city || '') + '</span></div><span class="row-arrow">›</span></div>'
        ).join('')
      : '';

    root.innerHTML = '<div class="home-page" style="padding-bottom:74px">' + renderNav('home', '书屿', true) +
      '<div class="hero-banner"><div class="hero-copy"><div class="hero-h1 serif"><span>此刻，书正在</span><span class="hero-underline">路上</span></div>' +
      '<div class="hero-stats"><span class="stat-num">' + homeRes.stats.books + '</span><span> 本书，在 </span><span class="stat-num">' + (homeRes.stats.cities || []).length + '</span><span> 座城市间，连接 </span><span class="stat-num">' + homeRes.stats.readers + '</span><span> 位读者</span></div></div>' +
      '<button class="wind-btn"><span class="wind-icon">➤</span><span>随风漂流</span></button></div>' +
      '<div class="theme-bar"><div class="theme-item theme-active">漂流现场</div><div class="theme-item">新书出发</div><div class="theme-item">等你接力</div><div class="theme-item">漂流足迹</div></div>' +
      '<div class="map-zone" style="height:' + mapH + 'px"><canvas id="c" class="harbor-canvas" width="' + (vw * 2) + '" height="' + (mapH * 2) + '"></canvas>' +
      '<div class="finder-pill"><span>◎ 找城市</span></div><div class="map-tools"><div class="map-tool-btn map-tool-single">⌖</div><div class="map-zoom-stack"><div class="map-tool-btn">＋</div><div class="map-tool-divider"></div><div class="map-tool-btn">－</div></div></div></div>' +
      '<div class="story-deck"><div class="deck-handle"><div class="handle-bar"></div></div><div class="town-panel">' +
      '<div class="town-head"><div class="town-back">‹ 返回</div><span class="town-name serif">' + esc(city) + '</span><div class="btn-link">换座城市 ▾</div></div>' +
      '<div class="town-scroll"><span class="town-group-title">正在此地 · ' + visit.here.length + '</span>' + hereHtml + pastHtml + '</div>' +
      '<button class="btn-primary town-lib-btn">查看' + esc(city) + '的全部图书 →</button></div></div></div>' + renderTabBar('home');

    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    window.ShuyuMapEngine.drawHarborMap({
      ctx, width: vw, height: mapH, book: homeRes.items[0],
      allCities: homeRes.stats.cities || [], selectedTown: city, selectedStation: -1,
      progress: 0.45, camera: { zoom: 1, panX: 0, panY: 0 },
      nowMs: 1200, reducedMotion: false,
    });
  }
  window.__MP2_RENDERED__ = true;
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
      resolve({ server, port: server.address().port })
    })
  })
}

async function run() {
  await fsp.mkdir(evidenceDir, { recursive: true })
  const dbPass = fs.readFileSync(path.join(shuyuRoot, '.local/db-app-password'), 'utf8').trim()
  const schema = 'test_mp2_e2e_' + crypto.randomBytes(6).toString('hex')
  const testMediaDir = path.join(shuyuRoot, '.local/test-media', schema)
  await fsp.mkdir(testMediaDir, { recursive: true })

  execFileSync('psql', [
    '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
    '-v', 'ON_ERROR_STOP=1', '-c', `CREATE SCHEMA ${schema}`,
  ], { env: { ...process.env, PGPASSWORD: dbPass }, stdio: 'inherit' })

  const javaExe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java.exe') : 'java'
  const m0Pass = fs.existsSync(path.join(shuyuRoot, '.local/m0-pass'))
    ? fs.readFileSync(path.join(shuyuRoot, '.local/m0-pass'), 'utf8').trim()
    : 'local-mp2-e2e-pass'

  const apiPort = 18182
  const webPort = 3102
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
    execFileSync('psql', [
      '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
      '-v', 'ON_ERROR_STOP=1', '-f', path.join(shuyuRoot, 'ops/fixtures/m0.sql'),
      '-f', path.join(shuyuRoot, 'ops/fixtures/m1.sql'),
    ], {
      env: { ...process.env, PGPASSWORD: dbPass, PGOPTIONS: `-c search_path=${schema}`, PGCLIENTENCODING: 'UTF8' },
      stdio: 'inherit',
    })

    webProc = spawn(process.execPath, [path.join(shuyuRoot, 'frontend/web/.output/server/index.mjs')], {
      cwd: shuyuRoot,
      env: { ...process.env, NUXT_API_ORIGIN: apiOrigin, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(webPort) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    await waitHttp(`${webOrigin}/`, webProc)

    // Load compiled Mini Program dist/ cleanly via WeChat-like CJS loader
    const loadMp = createMpRuntimeLoader(distDir)
    const envMod = loadMp('./platform/env.js')
    const runtimeMod = loadMp('./platform/runtime.js')
    const sessionMod = loadMp('./state/session.js')
    const readingMod = loadMp('./state/reading.js')
    const authSvc = loadMp('./services/auth.js')
    const booksSvc = loadMp('./services/books.js')
    const homeSvc = loadMp('./services/home.js')
    const publishSvc = loadMp('./services/publish.js')
    const flowSvc = loadMp('./services/flow.js')

    envMod.setApiOrigin(apiOrigin)
    runtimeMod.setPlatformAdapter({
      async request(opts) {
        const init = { method: opts.method, headers: { ...(opts.header || {}) } }
        if (opts.data !== undefined) init.body = JSON.stringify(opts.data)
        const r = await fetch(opts.url, init)
        const text = await r.text()
        let parsed = text
        try { parsed = text ? JSON.parse(text) : undefined } catch {}
        return { statusCode: r.status, data: parsed }
      },
      async uploadFile() { return { statusCode: 201, data: '{}' } },
      async readFileAsArrayBuffer() { return new ArrayBuffer(0) },
      async login() { return { code: 'wx_stub:mp2_alpha' } },
      async choosePhotos() { return [] },
      async compressImage(p) { return p },
      async scanBarcode() { return { result: '' } },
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
      responsiveChecks: {},
      screenshots: [],
    }

    // 1. Register Alpha on MP, set default Hangzhou address, publish 2 same-title distinct copies (DRIFT & LOAN)
    sessionMod.resetSessionForTests()
    const sessInfo = await authSvc.refreshSession()
    await authSvc.registerByEmail({
      email: 'mp2-e2e-alpha@test.shuyu',
      password: 'AlphaMp2Pass!',
      confirm: 'AlphaMp2Pass!',
      agreementVersion: sessInfo.agreementVersion,
    })
    await booksSvc.createAddress({
      name: '甲读者', phone: '13800002201', province: '浙江省', city: '杭州',
      district: '西湖区', detail: '西溪路书屿 22 号', tag: '家', primary: true,
    })

    const copyDrift = await publishSvc.publishBook({
      requestId: crypto.randomUUID(),
      isbn: '9787540485337',
      title: '山茶文具店',
      author: '小川糸',
      publisher: '湖南文艺出版社',
      year: '2018',
      category: '文学',
      province: '浙江省',
      city: '杭州',
      mode: 'DRIFT',
      conditions: ['无问题'],
      conditionNote: '',
      note: '愿这本温暖的书在西湖边启航，遇见下一位喜欢书信的你。',
      photos: [],
    })
    const copyLoan = await publishSvc.publishBook({
      requestId: crypto.randomUUID(),
      isbn: '9787540485337',
      title: '山茶文具店',
      author: '小川糸',
      publisher: '湖南文艺出版社',
      year: '2018',
      category: '文学',
      province: '江苏省',
      city: '苏州',
      mode: 'LOAN',
      conditions: ['泛黄'],
      conditionNote: '',
      note: '精装借阅册，读完寄回苏州。',
      photos: [],
    })

    // Register Beta to publish 1 book & join queue on copyDrift so copyDrift is queued while copyLoan is unqueued
    const alphaToken = sessionMod.getAuthToken()
    await authSvc.registerByEmail({
      email: 'mp2-e2e-beta@test.shuyu',
      password: 'BetaMp2Pass!',
      confirm: 'BetaMp2Pass!',
      agreementVersion: sessInfo.agreementVersion,
    })
    await publishSvc.publishBook({
      requestId: crypto.randomUUID(),
      isbn: '',
      title: '冬牧场',
      author: '李娟',
      publisher: '新星出版社',
      year: '2012',
      category: '文学',
      province: '北京市',
      city: '北京',
      mode: 'DRIFT',
      conditions: ['无问题'],
      conditionNote: '',
      note: '阿勒泰的冬天很冷，但文字很暖。',
      photos: [],
    })
    await flowSvc.joinQueue(copyDrift.bookNo)

    // Switch back to Alpha
    await authSvc.loginByEmail({ email: 'mp2-e2e-alpha@test.shuyu', password: 'AlphaMp2Pass!' })
    const freshAlphaToken = sessionMod.getAuthToken()

    // 2. Verify Home 4 themes, activity, personal /me/home, city books & myCity
    const themeSizes = {}
    for (const t of ['live', 'fresh', 'next', 'trail']) {
      const h = await homeSvc.fetchHome(t)
      assert.ok(h.stats.books > 0)
      themeSizes[t] = h.items.length
    }
    const act = await homeSvc.fetchHomeActivity()
    assert.ok(act.items.length > 0)
    const personalNext = await homeSvc.fetchPersonalHome()
    assert.ok(!personalNext.items.some(b => b.bookNo === copyDrift.bookNo || b.bookNo === copyLoan.bookNo),
      'Personal next theme must exclude user own published books')
    const hzVisit = await homeSvc.fetchCityBooks('杭州', 1)
    assert.ok(hzVisit.here.some(b => b.bookNo === copyDrift.bookNo), 'Hangzhou city books must include copyDrift')
    const relCityCheck = await booksSvc.fetchBookRelations()
    assert.equal(relCityCheck.city, '杭州', '/me/book-contexts must return user default city')
    summary.checks.homeThemesAndCity = { ok: true, themeSizes, myCity: relCityCheck.city, hangzhouHere: hzVisit.here.length }

    // 3. Verify Library R10 filters, count parity, sorts, search (reject ISBN), strict random
    const [activeRes, noQueueRes, noQueueEst, loanReadyRes, isbnSearch, normSearch, strictRand] = await Promise.all([
      booksSvc.fetchBooks({ status: 'ACTIVE', pageSize: 50 }),
      booksSvc.fetchBooks({ status: 'NO_QUEUE', pageSize: 50 }),
      booksSvc.fetchBooksCount({ status: 'NO_QUEUE' }),
      booksSvc.fetchBooks({ mode: 'LOAN', status: 'LOAN_READY', pageSize: 50 }),
      booksSvc.fetchBooks({ q: '9787540485337', status: 'ALL' }),
      booksSvc.fetchBooks({ q: '《山茶 文具店》', status: 'ACTIVE' }),
      homeSvc.fetchPersonalRandom(''),
    ])
    assert.equal(noQueueRes.noQueue, true)
    assert.equal(noQueueRes.total, noQueueEst.total, 'NO_QUEUE estimate must match actual total')
    assert.ok(!noQueueRes.items.some(b => b.bookNo === copyDrift.bookNo), 'Queued book excluded from NO_QUEUE')
    assert.ok(noQueueRes.items.some(b => b.bookNo === copyLoan.bookNo), 'Unqueued book included in NO_QUEUE')
    assert.ok(loanReadyRes.items.some(b => b.bookNo === copyLoan.bookNo))
    assert.ok(!loanReadyRes.items.some(b => b.bookNo === copyDrift.bookNo))
    assert.equal(isbnSearch.total, 0, 'ISBN must not match library search')
    assert.ok(normSearch.items.some(b => b.bookNo === copyDrift.bookNo) && normSearch.items.some(b => b.bookNo === copyLoan.bookNo))
    assert.ok(strictRand.items.length === 1 && strictRand.items[0].bookNo !== copyDrift.bookNo && strictRand.items[0].bookNo !== copyLoan.bookNo)
    summary.checks.libraryR10AndSearch = {
      ok: true,
      activeTotal: activeRes.total,
      noQueueTotal: noQueueRes.total,
      isbnMatched: isbnSearch.total,
      strictRandomBookNo: strictRand.items[0].bookNo,
    }

    // 4. Per-copy bookmark (V31) + Web cross-client real browser verification
    await booksSvc.saveBookmark(copyDrift.bookNo)
    const relAfterSave = await booksSvc.fetchBookRelations()
    assert.equal(relAfterSave.items.find(i => i.bookNo === copyDrift.bookNo)?.saved, true)
    assert.notEqual(relAfterSave.items.find(i => i.bookNo === copyLoan.bookNo)?.saved, true)

    browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true })
    const webCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPage = await webCtx.newPage()
    await webPage.goto(`${webOrigin}/login`, { waitUntil: 'networkidle' })
    await webPage.locator('#au-email').fill('mp2-e2e-alpha@test.shuyu')
    await webPage.locator('#au-password').fill('AlphaMp2Pass!')
    await webPage.locator('button.au-submit').click()
    await webPage.waitForURL(u => !u.pathname.includes('/login'), { timeout: 15000 })
    const webMeBefore = await webPage.evaluate(() => fetch('/api/v1/me', { cache: 'no-store' }).then(r => r.json()))
    assert.ok(webMeBefore.saved.includes(copyDrift.bookNo), 'Web must show MP-bookmarked copyDrift')
    assert.ok(!webMeBefore.saved.includes(copyLoan.bookNo), 'Web must NOT mark sibling same-title copyLoan as saved')

    // 5. Book detail: neighbors with filtered reading context, queue, 404 fallback
    readingMod.setReadingContext({ source: 'library', backLabel: '书库', libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' } })
    const [neighborsRes, queueRes] = await Promise.all([
      booksSvc.fetchBookNeighbors(copyDrift.bookNo, readingMod.getReadingContext().libraryQuery),
      booksSvc.fetchBookQueue(copyDrift.bookNo),
    ])
    assert.equal(neighborsRes.items.length, 2, 'Filtered neighbors must return prev & next')
    assert.ok(neighborsRes.related.every(r => r.title !== '山茶文具店'), 'Related must exclude same-title copies')
    assert.equal(queueRes.items.length, 1, 'Queue must contain Beta')
    let missingCode = 0
    try { await booksSvc.fetchBook('B99999999') } catch (e) { missingCode = e.status }
    assert.equal(missingCode, 404, 'Missing book must return 404')
    summary.checks.detailNeighborsQueueAndBookmarkSync = {
      ok: true,
      copyDrift: copyDrift.bookNo,
      copyLoan: copyLoan.bookNo,
      neighborCount: neighborsRes.items.length,
      queueCount: queueRes.items.length,
      missingBookStatus: missingCode,
    }

    // 6. Visual comparison: Prototype (390px) vs Compiled MP2 WXSS (360/390/430px) across 5 key MP2 screens
    harness = await startMp2HarnessServer(apiOrigin)
    const harnessOrigin = `http://127.0.0.1:${harness.port}`

    const protoPage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const protoFileUrl = 'file:///' + path.join(p0Root, '原型/微信小程序/index.html').replaceAll('\\', '/')
    await protoPage.goto(protoFileUrl, { waitUntil: 'load' })
    await protoPage.waitForTimeout(350)

    // 1) Prototype: Home city booklist (Hangzhou)
    await protoPage.evaluate(() => { handle('city', '杭州') })
    await protoPage.waitForTimeout(350)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-home-city-390.png') })

    // 2) Prototype: Library grid view
    await protoPage.evaluate(() => { handle('tab', 'library') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-library-grid-390.png') })

    // 3) Prototype: Library search + list view
    await protoPage.evaluate(() => { handle('view', 'list'); const inp = document.getElementById('query'); inp.value = '山茶'; search('山茶') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-library-list-390.png') })

    // 4) Prototype: Library R10 filter drawer (select 无人排队)
    await protoPage.evaluate(() => { handle('clearAll', ''); handle('view', 'grid'); handle('filters', ''); changeFilter('status|无人排队') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-library-filter-390.png') })

    // 5) Prototype: Book detail with flip bar & queue avatars
    await protoPage.evaluate(() => { hideAll(); handle('book', 1) })
    await protoPage.waitForTimeout(350)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-book-detail-390.png') })
    await protoPage.close()

    // Find a seeded multi-station book for richer detail preview, falling back to copyDrift
    const homeLive = await homeSvc.fetchHome('live')
    const richBookNo = (homeLive.items.find(b => b.stations.length >= 2) || homeLive.items[0])?.bookNo || copyDrift.bookNo
    await booksSvc.saveBookmark(richBookNo)

    const shotPlan = [
      { screen: 'home-city', w: 390, h: 844, extra: `&city=${encodeURIComponent('杭州')}` },
      { screen: 'library-categories', w: 390, h: 844, extra: '' },
      { screen: 'library-grid', w: 390, h: 844, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'library-grid', w: 360, h: 667, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'library-grid', w: 430, h: 932, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'library-list', w: 390, h: 844, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'library-filter', w: 390, h: 844, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'library-filter', w: 360, h: 667, extra: `&token=${encodeURIComponent(freshAlphaToken)}` },
      { screen: 'book-detail', w: 390, h: 844, extra: `&bookNo=${encodeURIComponent(richBookNo)}` },
      { screen: 'book-detail', w: 360, h: 667, extra: `&bookNo=${encodeURIComponent(richBookNo)}` },
      { screen: 'book-detail', w: 430, h: 932, extra: `&bookNo=${encodeURIComponent(richBookNo)}` },
    ]
    for (const item of shotPlan) {
      const mpPage = await browser.newPage({ viewport: { width: item.w, height: item.h } })
      await mpPage.goto(`${harnessOrigin}/harness/render?screen=${item.screen}&w=${item.w}${item.extra}`, { waitUntil: 'networkidle' })
      await mpPage.waitForFunction(() => window.__MP2_RENDERED__ === true, { timeout: 15000 })
      const metrics = await mpPage.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      assert.equal(metrics.overflowX, false, `Horizontal overflow on ${item.screen} at ${item.w}px`)
      if (item.screen === 'library-categories') {
        const items = mpPage.locator('.cat-grid .cat-pill')
        assert.equal(await items.count(), 12)
        assert.equal(await mpPage.locator('.cat-active').textContent(), '科普科技')
        const rows = await items.evaluateAll(els => els.map(el => el.getBoundingClientRect().top))
        assert.equal(new Set(rows).size, 3)
        assert.equal(await mpPage.locator('.cat-grid img').count(), 0)
      }
      summary.responsiveChecks[`${item.screen}_${item.w}`] = metrics
      const shotName = `mp-${item.screen}-${item.w}.png`
      await mpPage.screenshot({ path: path.join(evidenceDir, shotName) })
      summary.screenshots.push(shotName)
      await mpPage.close()
    }

    // Remove bookmark and confirm Web sees removal
    await booksSvc.removeBookmark(copyDrift.bookNo)
    const webMeAfter = await webPage.evaluate(() => fetch('/api/v1/me', { cache: 'no-store' }).then(r => r.json()))
    assert.ok(!webMeAfter.saved.includes(copyDrift.bookNo), 'Web must reflect MP unbookmark')
    summary.checks.crossClientUnbookmarkSync = { ok: true }

    // Composite side-by-side comparison board (5 rows: prototype left, compiled MP2 right)
    const pairs = [
      ['1. 书库默认网格（水彩引导 + 随机遇见 + 书卡书签）', 'proto-library-grid-390.png', 'mp-library-grid-390.png'],
      ['2. 书库搜索与列表视图（隐藏引导 + 条件标签）', 'proto-library-list-390.png', 'mp-library-list-390.png'],
      ['3. R10 筛选面板（无人排队说明 + 实时估数）', 'proto-library-filter-390.png', 'mp-library-filter-390.png'],
      ['4. 书籍详情（上下翻册 + 队列头像 + V11 日志）', 'proto-book-detail-390.png', 'mp-book-detail-390.png'],
      ['5. 首页城市书单态（地图聚焦 + 正在此地/曾经路过）', 'proto-home-city-390.png', 'mp-home-city-390.png'],
    ]
    const b64 = (name) => 'data:image/png;base64,' + fs.readFileSync(path.join(evidenceDir, name)).toString('base64')
    const boardPage = await browser.newPage({ viewport: { width: 920, height: 100 } })
    await boardPage.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;padding:28px;background:#eef3ee;font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#193d33}
      h1{font-size:22px;margin:0 0 6px}
      .sub{font-size:13px;color:#5a7066;margin-bottom:22px}
      .row{background:#fff;border-radius:16px;padding:18px;margin-bottom:20px;box-shadow:0 4px 16px rgba(24,64,48,.06)}
      .row h2{font-size:15px;margin:0 0 12px;color:#106451}
      .cols{display:grid;grid-template-columns:1fr 1fr;gap:20px}
      .col{display:flex;flex-direction:column;align-items:center;gap:8px}
      .lbl{font-size:12px;color:#62756b;font-weight:600}
      img{width:390px;border-radius:14px;border:1px solid #dde6df;display:block}
    </style></head><body>
      <h1>书屿小程序 MP2 视觉对照板（390px）</h1>
      <div class="sub">左列：第二阶段交互原型（原型/微信小程序/index.html） · 右列：MP2 编译后真实 WXSS + 真实 Spring Boot /mp/v1 数据渲染</div>
      ${pairs.map(([title, pImg, mImg]) => `<div class="row"><h2>${title}</h2><div class="cols"><div class="col"><div class="lbl">小程序原型 (390px)</div><img src="${b64(pImg)}"/></div><div class="col"><div class="lbl">MP2 真实 WXSS 实现 (390px)</div><img src="${b64(mImg)}"/></div></div></div>`).join('')}
    </body></html>`)
    await boardPage.screenshot({ path: path.join(evidenceDir, 'mp2-visual-comparison.png'), fullPage: true })
    await boardPage.close()

    await fsp.writeFile(path.join(evidenceDir, 'mp2-e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log('MP2 cross-client E2E & visual verification PASSED!')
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
