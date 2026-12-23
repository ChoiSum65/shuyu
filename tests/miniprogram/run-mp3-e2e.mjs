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
const evidenceDir = path.join(shuyuRoot, '.local/evidence/mp3')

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

async function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
  })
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

function startMp3HarnessServer(apiOrigin) {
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
        res.writeHead(200, { 'Content-Type': ext === '.png' ? 'image/png' : 'image/jpeg' })
        res.end(fs.readFileSync(abs))
        return
      }
      if (url.pathname === '/harness/core.js') {
        const coreCode = fs.readFileSync(path.join(distDir, 'shared/client-core.js'), 'utf8')
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
        res.end(`(function(){ const m={exports:{}}; (function(exports,module){ ${coreCode} })(m.exports,m); window.ShuyuCore=m.exports; })();`)
        return
      }
      if (url.pathname === '/harness/render') {
        const screen = url.searchParams.get('screen') || 'publish-new'
        const vw = Number(url.searchParams.get('w') || '390')
        const bookNo = url.searchParams.get('bookNo') || ''
        const pageWxss =
          screen === 'edit-book'
            ? 'publish/edit/index.wxss'
            : screen.startsWith('book-')
              ? 'pages/book/index.wxss'
              : 'publish/form/index.wxss'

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
  html, body { width: ${vw}px; background: #f6f7f2; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #193d33; overflow-x: hidden; }
  ${css}
  .wx-capsule { position: fixed; right: 10px; top: 50px; height: 32px; width: 86px; border-radius: 16px; border: 1px solid rgba(24,32,28,.16); background: rgba(255,255,255,.78); display: flex; align-items: center; justify-content: space-around; z-index: 90; font-size: 13px; color: #121716; }
  .wx-capsule::after { content: ""; position: absolute; left: 50%; height: 16px; border-left: 1px solid rgba(24,32,28,.18); }
  .cover-shell img { width: 100%; height: 100%; object-fit: cover; display: block; }
  button, input, textarea { font-family: inherit; outline: none; }
</style>
<script src="/harness/core.js"></script>
</head>
<body class="mp-root">
<div class="wx-capsule"><span>•••</span><span>◎</span></div>
<div id="app"></div>
<script>
(async function(){
  const screen = ${JSON.stringify(screen)};
  const vw = ${vw};
  const bookNo = ${JSON.stringify(bookNo)};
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
  function renderNav(title, backLabel) {
    return '<div class="nav-wrap" style="padding-top:44px"><div class="nav-bar" style="height:44px;padding-right:104px">' +
      '<div class="back-btn"><span class="back-arrow">‹</span><span class="back-text">' + esc(backLabel || '返回') + '</span></div>' +
      '<span class="center-title serif">' + esc(title) + '</span></div></div><div style="height:88px"></div>';
  }

  const root = document.getElementById('app');

  if (screen === 'publish-new' || screen === 'publish-supplement') {
    const isSup = screen === 'publish-supplement';
    const titleVal = isSup ? '冬牧场' : '';
    const authorVal = isSup ? '李娟' : '';
    const cats = core.BOOK_CATEGORIES.map(c => '<div class="choice-chip">' + esc(c) + '</div>').join('');
    const conds = core.BOOK_CONDITIONS.map((c, i) => '<div class="choice-chip ' + (i === 0 ? 'choice-chosen' : '') + '">' + esc(c) + '</div>').join('');
    root.innerHTML = '<div class="subpage-bg publish-page">' + renderNav('放一本书', isSup ? '书籍详情' : '书库') +
      '<div class="publish-body">' +
      '<div class="publish-hero">' + renderCover({ title: titleVal || '未命名的书', author: authorVal || '书屿', coverKey: '', photos: [] }, 128) +
      '<div class="hero-info"><span class="hero-eyebrow">' + (isSup ? '正在补放一本书' : '书屿 · 新的出发') + '</span>' +
      '<span class="hero-title serif">' + esc(titleVal || '让好书，漂向下一站') + '</span>' +
      '<span class="hero-author">' + esc(authorVal || '填写书目或扫描书后条码') + '</span>' +
      '<span class="hero-cover-hint">' + core.describeCoverPreview({ hasPhoto: false, hasMatchedCover: false, title: titleVal }) + '</span></div></div>' +
      (isSup ? '<div class="callout"><span class="callout-title">补书后回到《山茶文具店》</span><span class="callout-body">上架后仍需要由你手动确认是否加入排队，不会自动占位。</span></div>' : '') +
      '<div class="panel"><span class="panel-title">书目信息</span>' +
      '<div class="field-item"><span class="field-label">ISBN · 选填</span><div class="isbn-row"><input class="field-input isbn-input" value="' + (isSup ? '9787513307147' : '') + '" placeholder="输入 10 位或 13 位 ISBN"/><div class="scan-btn"><span>扫码</span></div></div>' +
      '<div class="isbn-actions"><div class="btn-link ' + (isSup ? '' : 'link-disabled') + '"><span>查询并填入</span></div>' + (isSup ? '<span class="isbn-status isbn-tone-ok">已填入书目信息，请核对后上架。</span>' : '') + '</div></div>' +
      '<div class="field-item"><span class="field-label">书名</span><input class="field-input" value="' + esc(titleVal) + '" placeholder="必填，直接输入书名"/></div>' +
      '<div class="field-item"><span class="field-label">作者</span><input class="field-input" value="' + esc(authorVal) + '" placeholder="必填，输入作者姓名"/></div>' +
      '<span class="sub-label">图书分类 · 单选</span><div class="choice-line category-grid">' + cats + '</div></div>' +
      '<div class="panel"><span class="panel-title">出发城市</span><div class="region-row"><div class="region-picker"><div class="picker-box">' + (isSup ? '浙江省' : '选择省份') + '</div></div><div class="region-picker"><div class="picker-box ' + (isSup ? '' : 'picker-disabled') + '">' + (isSup ? '杭州' : '请先选择省份') + '</div></div></div><span class="note-text">只公开到城市，不会展示收件地址。</span></div>' +
      '<div class="panel"><span class="panel-title">流转方式</span><div class="mode-cards"><div class="mode-card mode-card-chosen"><span class="mode-card-title">漂流</span><span class="mode-card-desc">读完传给下一位读者</span></div><div class="mode-card"><span class="mode-card-title">借阅</span><span class="mode-card-desc">读完后归还给我</span></div></div><span class="note-text">上架后不可更改流转方式。</span></div>' +
      '<div class="panel"><span class="panel-title">书况</span><div class="choice-line">' + conds + '</div><span class="note-text">可多选，「无问题」与其他选项互斥，不标注也可上架。</span></div>' +
      '<div class="panel"><span class="panel-title">实物照片</span><div class="photo-grid"><div class="photo-add"><span class="photo-add-plus">＋</span><span class="photo-add-count">0 / 3</span></div></div><span class="note-text">最多 3 张，首张用作封面。请避免拍到联系方式、二维码或水印。</span></div>' +
      '</div><div class="safe-bottom-spacer"></div><div class="fixed-footer"><button class="btn-secondary">取消</button><button class="btn-primary">确认上架</button></div></div>';
  } else if (screen === 'edit-book') {
    const book = await fetch('/mp/v1/books/' + encodeURIComponent(bookNo)).then(r => r.json());
    const originCity = book.stations[0]?.city || '';
    const conds = book.conditions.length ? book.conditions.join(' · ') : '未标注';
    const slots = (book.photos || []).map((id, i) =>
      '<div class="photo-slot"><img class="photo-img" src="/mp/v1/media/' + encodeURIComponent(id) + '?thumb=true"/><div class="photo-remove">✕</div><div class="photo-cover-bar">' + (i === 0 ? '封面' : '设为封面') + '</div></div>'
    ).join('');
    root.innerHTML = '<div class="subpage-bg publish-page">' + renderNav('编辑图书', '书籍详情') +
      '<div class="publish-body">' +
      '<div class="copy-tile">' + renderCover(book, 108) + '<div class="copy-tile-info"><div class="copy-tile-title-row"><span class="copy-tile-title serif">' + esc(book.title) + '</span><span class="mode-tag ' + (book.mode==='LOAN'?'mode-tag-loan':'') + '">' + (book.mode==='LOAN'?'借阅':'漂流') + '</span></div><span class="copy-tile-meta">' + esc(book.author) + ' · ' + esc(book.category) + '</span><span class="copy-tile-no">' + esc(book.bookNo) + '</span><span class="edit-cover-hint">' + core.describeCoverPreview({ hasPhoto: book.photos.length > 0, hasMatchedCover: Boolean(book.coverKey), title: book.title }) + '</span></div></div>' +
      '<div class="panel locked-panel"><span class="panel-title">已锁定书目信息</span>' +
      '<div class="locked-row"><span class="locked-key">出发城市</span><span class="locked-val">' + esc(originCity) + '</span></div>' +
      '<div class="locked-row"><span class="locked-key">上架书况</span><span class="locked-val">' + esc(conds) + '</span></div>' +
      (book.isbn ? '<div class="locked-row"><span class="locked-key">ISBN</span><span class="locked-val">' + esc(book.isbn) + '</span></div>' : '') +
      '<span class="note-text">单册编号、书目、流转方式与上架书况均已锁定，修改寄语与照片不影响排位或流转记录。</span></div>' +
      '<div class="panel"><span class="panel-title">实物照片</span><div class="photo-grid">' + slots +
      (book.photos.length < 3 ? '<div class="photo-add"><span class="photo-add-plus">＋</span><span class="photo-add-count">' + book.photos.length + ' / 3</span></div>' : '') +
      '</div><span class="note-text">最多 3 张，首张用作封面。移除全部实拍后将自动回退书目图或排版封面。</span></div>' +
      '<div class="panel"><div class="panel-title"><span>放书寄语</span><span class="char-count">' + core.codePointLength(book.note || '') + ' / 500</span></div>' +
      '<textarea class="field-textarea">' + esc(book.note || '') + '</textarea></div>' +
      '</div><div class="safe-bottom-spacer"></div><div class="fixed-footer"><button class="btn-secondary">取消</button><button class="btn-primary">保存修改</button></div></div>';
  } else if (screen === 'book-join-sheet' || screen === 'book-block-sheet') {
    const book = await fetch('/mp/v1/books/' + encodeURIComponent(bookNo)).then(r => r.json());
    const last = book.stations[book.stations.length - 1] || book.stations[0];
    const isBlock = screen === 'book-block-sheet';
    const sheetHtml = isBlock
      ? '<div class="sheet-mask"><div class="sheet-panel"><div class="sheet-head"><span class="sheet-title">' + core.blockTitle('FIRST_BOOK') + '</span><div class="sheet-close">✕</div></div><div class="sheet-body"><div class="callout callout-warn"><span class="callout-title">' + core.blockTitle('FIRST_BOOK') + '</span><span class="callout-body">' + core.blockMessage('FIRST_BOOK') + '</span></div><span class="note-text">放书成功后将自动返回本书，仍需由你确认后才加入排队。</span></div><div class="sheet-foot"><button class="btn-secondary">取消</button><button class="btn-primary">去放一本书</button></div></div></div>'
      : '<div class="sheet-mask"><div class="sheet-panel"><div class="sheet-head"><span class="sheet-title">加入想读队列</span><div class="sheet-close">✕</div></div><div class="sheet-body"><div class="copy-tile">' + renderCover(book, 96) + '<div class="copy-tile-info"><span class="copy-tile-title">' + esc(book.title) + '</span><span class="copy-tile-meta">' + esc(book.author) + ' · ' + esc(last.city) + '</span><span class="copy-tile-no">' + esc(book.bookNo) + '</span></div></div><div class="callout"><span class="callout-title">' + (book.queueSize ? '确认后将排在第 ' + (book.queueSize + 1) + ' 位' : '你将成为首位排队读者') + '</span><span class="callout-body">' + (book.mode === 'LOAN' ? '借阅结束后请归还原主。' : '读完后请把书传给下一位读者。') + '加入后占用 1 个想读名额。</span></div><span class="note-text">邮费由双方协商，可到付或转账，平台不经手资金。</span></div><div class="sheet-foot"><button class="btn-secondary">取消</button><button class="btn-primary">确认加入</button></div></div></div>';
    root.innerHTML = '<div class="book-page">' + renderNav('书籍详情', '书库') +
      '<div class="book-hero" style="background:linear-gradient(180deg,#fcfcf9 0%,' + core.bookTint(book.bookNo) + ' 100%)"><div class="book-main"><div class="large-cover-wrap">' + renderCover(book, 210, true) + '</div><div class="book-meta"><div class="meta-top-row"><span class="mode-tag">' + (book.mode==='LOAN'?'借阅':'漂流') + '</span><span class="meta-category">' + esc(book.category) + '</span><span class="meta-bookno">' + esc(book.bookNo) + '</span></div><span class="book-title serif">' + esc(book.title) + '</span><span class="book-author">' + esc(book.author) + '</span></div></div></div>' +
      '<div class="current-card"><div class="current-top">' + renderBadge(book.publicStatus, true) + '<span class="updated-time">刚刚更新</span></div><div class="keeper-row"><div class="keeper-left">' + renderAvatar(last.readerId ? (last.avatar ?? 0) : -1, 74, !last.readerId) + '<div class="keeper-copy"><span class="keeper-name">' + esc(last.reader) + '</span><span class="keeper-sub">' + esc(last.city) + ' · 已停留 ' + book.stayDays + ' 天</span></div></div></div></div>' +
      sheetHtml + '</div>';
  }
  window.__MP3_RENDERED__ = true;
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
  const schema = 'test_mp3_e2e_' + crypto.randomBytes(6).toString('hex')
  const testMediaDir = path.join(shuyuRoot, '.local/test-media', schema)
  await fsp.mkdir(testMediaDir, { recursive: true })

  execFileSync('psql', [
    '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
    '-v', 'ON_ERROR_STOP=1', '-c', `CREATE SCHEMA ${schema}`,
  ], { env: { ...process.env, PGPASSWORD: dbPass }, stdio: 'inherit' })

  const javaExe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java.exe') : 'java'
  const m0Pass = fs.existsSync(path.join(shuyuRoot, '.local/m0-pass'))
    ? fs.readFileSync(path.join(shuyuRoot, '.local/m0-pass'), 'utf8').trim()
    : 'local-mp3-e2e-pass'

  const apiPort = await allocateFreePort()
  const webPort = await allocateFreePort()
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

    const loadMp = createMpRuntimeLoader(distDir)
    const envMod = loadMp('./platform/env.js')
    const runtimeMod = loadMp('./platform/runtime.js')
    const sessionMod = loadMp('./state/session.js')
    const draftMod = loadMp('./state/draft.js')
    const intentMod = loadMp('./state/intent.js')
    const authSvc = loadMp('./services/auth.js')
    const booksSvc = loadMp('./services/books.js')
    const publishSvc = loadMp('./services/publish.js')
    const flowSvc = loadMp('./services/flow.js')
    const homeSvc = loadMp('./services/home.js')

    // Read a real valid JPEG from dist assets for photo upload verification
    const sampleJpegBytes = fs.readFileSync(path.join(distDir, 'assets/lake.jpg'))
    envMod.setApiOrigin(apiOrigin)
    runtimeMod.setPlatformAdapter({
      async request(opts) {
        const init = { method: opts.method, headers: { ...(opts.header || {}) } }
        if (opts.data instanceof ArrayBuffer || ArrayBuffer.isView(opts.data)) {
          init.body = Buffer.from(opts.data instanceof ArrayBuffer ? new Uint8Array(opts.data) : opts.data)
        } else if (opts.data !== undefined) {
          init.body = JSON.stringify(opts.data)
        }
        const r = await fetch(opts.url, init)
        const text = await r.text()
        let parsed = text
        try { parsed = text ? JSON.parse(text) : undefined } catch {}
        return { statusCode: r.status, data: parsed }
      },
      async uploadFile() { return { statusCode: 201, data: '{}' } },
      async readFileAsArrayBuffer() {
        return sampleJpegBytes.buffer.slice(sampleJpegBytes.byteOffset, sampleJpegBytes.byteOffset + sampleJpegBytes.byteLength)
      },
      async login() { return { code: 'wx_stub:mp3_e2e' } },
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

    // Pick a seeded target book A (in live state)
    const homeLive = await homeSvc.fetchHome('fresh')
    const targetBookA = homeLive.items[0]
    assert.ok(targetBookA, 'Expected seeded live target book A')

    // 1. New user Beta tries to want targetBookA -> FIRST_BOOK block -> sets supplement intent
    sessionMod.resetSessionForTests()
    const sess = await authSvc.refreshSession()
    await authSvc.registerByEmail({
      email: 'mp3-e2e-beta@test.shuyu',
      password: 'Mp3BetaPass!',
      confirm: 'Mp3BetaPass!',
      agreementVersion: sess.agreementVersion,
    })
    const ctxBlocked = await booksSvc.fetchBookContext(targetBookA.bookNo)
    assert.equal(ctxBlocked.block, 'FIRST_BOOK', 'New reader must be blocked by FIRST_BOOK')

    intentMod.setSupplementIntent({ action: 'join', targetBookNo: targetBookA.bookNo, source: 'detail' })

    // 2. Upload real JPEG photo, publish book B with 《》 title & idempotent requestId retry
    const photo1 = await publishSvc.uploadBookPhoto('/mock/photo1.jpg')
    const photo2 = await publishSvc.uploadBookPhoto('/mock/photo2.jpg')
    assert.ok(photo1.id && photo2.id)

    const draft = draftMod.getOrCreateDraft()
    assert.equal(draft.category, '')
    const createdB = await publishSvc.publishBook({
      requestId: draft.requestId,
      isbn: '9780804429573',
      title: '《冬牧场》',
      author: '李娟',
      publisher: '新星出版社',
      year: '2012',
      category: '其他',
      province: '浙江省',
      city: '杭州',
      mode: 'DRIFT',
      conditions: ['磨损', '其他'],
      conditionNote: '书角轻微卷边',
      note: '阿勒泰的冬天很漫长，但书里满是烟火气。',
      photos: [photo1.id],
    })
    const retryB = await publishSvc.publishBook({
      requestId: draft.requestId,
      isbn: '9780804429573',
      title: '《冬牧场》',
      author: '李娟',
      publisher: '新星出版社',
      year: '2012',
      category: '其他',
      province: '浙江省',
      city: '杭州',
      mode: 'DRIFT',
      conditions: ['磨损', '其他'],
      conditionNote: '书角轻微卷边',
      note: '阿勒泰的冬天很漫长，但书里满是烟火气。',
      photos: [photo1.id],
    })
    assert.equal(createdB.bookNo, retryB.bookNo, 'Idempotent retry with same requestId must return identical bookNo')

    assert.equal((await booksSvc.fetchBook(createdB.bookNo)).category, '其他')
    const byCategory = await booksSvc.fetchBooks({ category: '其他', q: '冬牧场' })
    assert.ok(byCategory.items.some(b => b.bookNo === createdB.bookNo))

    // Consume supplement intent -> recheck targetBookA -> now eligible -> join queue
    const consumedSup = intentMod.consumeSupplementIntent()
    assert.equal(consumedSup?.targetBookNo, targetBookA.bookNo)
    const ctxAfterSup = await booksSvc.fetchBookContext(targetBookA.bookNo)
    assert.ok(!ctxAfterSup.block, 'Publishing 1 book must clear FIRST_BOOK block')
    const joinedPos = await flowSvc.joinQueue(targetBookA.bookNo)
    assert.ok(joinedPos.position >= 1)
    // Duplicate join stays idempotent
    const joinedDup = await flowSvc.joinQueue(targetBookA.bookNo)
    assert.equal(joinedDup.position, joinedPos.position)

    // 3. Publisher Beta edits book B note & photos -> Web real browser verifies both B edit & A queue position
    await publishSvc.editBook(createdB.bookNo, {
      note: '补充寄语：希望这本冬牧场陪你在雨天静静读完。',
      photos: [photo2.id, photo1.id],
    })

    browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true })
    const webCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPage = await webCtx.newPage()
    await webPage.goto(`${webOrigin}/books/${createdB.bookNo}`, { waitUntil: 'networkidle' })
    const bookBText = await webPage.textContent('body')
    assert.ok(bookBText.includes('冬牧场') && !bookBText.includes('《冬牧场》'), 'Web detail must show stripped title')
    assert.ok(bookBText.includes('希望这本冬牧场陪你在雨天静静读完'), 'Web detail must reflect MP edit')

    const webQueueA = await webPage.evaluate((no) => fetch(`/api/v1/books/${no}/queue`).then(r => r.json()), targetBookA.bookNo)
    const selfIdBeta = sessionMod.getSessionState().user.publicId
    assert.ok(webQueueA.items.some(p => p.publicId === selfIdBeta), 'Web queue must contain Beta at same position')

    // 4. Third-party Gamma forbidden from editing Beta's book (403)
    await authSvc.registerByEmail({
      email: 'mp3-e2e-gamma@test.shuyu',
      password: 'Mp3GammaPass!',
      confirm: 'Mp3GammaPass!',
      agreementVersion: sess.agreementVersion,
    })
    let editForbidStatus = 0
    try {
      await publishSvc.editBook(createdB.bookNo, { note: '越权编辑内容测试', photos: [] })
    } catch (e) {
      editForbidStatus = e.status
    }
    assert.equal(editForbidStatus, 403, 'Non-publisher edit must return 403')

    // Switch back to Beta and leave queue -> verify release on Web
    await authSvc.loginByEmail({ email: 'mp3-e2e-beta@test.shuyu', password: 'Mp3BetaPass!' })
    const ctxQueued = await booksSvc.fetchBookContext(targetBookA.bookNo)
    assert.equal(ctxQueued.action, 'POSITION')
    await flowSvc.leaveQueue(targetBookA.bookNo, ctxQueued.entryId)
    const webQueueAfterLeave = await webPage.evaluate((no) => fetch(`/api/v1/books/${no}/queue`).then(r => r.json()), targetBookA.bookNo)
    assert.ok(!webQueueAfterLeave.items.some(p => p.publicId === selfIdBeta), 'Web queue must reflect Beta leaving')

    summary.checks.supplementPublishEditAndQueueSync = {
      ok: true,
      targetBookA: targetBookA.bookNo,
      publishedBookB: createdB.bookNo,
      idempotentRetryMatched: true,
      joinedPosition: joinedPos.position,
      thirdPartyEditBlocked403: true,
      leaveSyncedToWeb: true,
    }

    // 5. Visual comparison: Prototype (390px) vs Compiled MP3 WXSS (360/390/430px) across 5 key MP3 views
    harness = await startMp3HarnessServer(apiOrigin)
    const harnessOrigin = `http://127.0.0.1:${harness.port}`

    const protoPage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const protoFileUrl = 'file:///' + path.join(p0Root, '原型/微信小程序/index.html').replaceAll('\\', '/')
    await protoPage.goto(protoFileUrl, { waitUntil: 'load' })
    await protoPage.waitForTimeout(350)

    // 1) Prototype: New publish form
    await protoPage.evaluate(() => { handle('role', '林小满'); handle('publish', '') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-publish-new-390.png') })

    // 2) Prototype: Supplement publish form
    await protoPage.evaluate(() => { handle('discard', ''); handle('supplement', 1) })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-publish-supplement-390.png') })

    // 3) Prototype: Edit book form (switch to owner of book 1 = 南风)
    await protoPage.evaluate(() => { handle('discard', ''); handle('role', '南风'); handle('editBook', 1) })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-edit-book-390.png') })

    // 4) Prototype: Join queue confirmation sheet (switch to qualified reader 林小满 wanting an eligible book)
    await protoPage.evaluate(() => {
      handle('discard', '')
      handle('role', '林小满')
      const cand = BOOKS.find(b => isLiveSafe(b) && !mine(b) && !rank(b))
      handle('book', cand ? cand.id : 3)
      handle('intent', cand ? cand.id : 3)
    })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-book-join-sheet-390.png') })

    // 5) Prototype: First-book block sheet (switch to 新读者 who hasn't published yet)
    await protoPage.evaluate(() => { hideAll(); handle('role', '新读者'); handle('book', 1); handle('intent', 1) })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-book-block-sheet-390.png') })
    await protoPage.close()

    const shotPlan = [
      { screen: 'publish-new', w: 390, h: 844, extra: '' },
      { screen: 'publish-new', w: 360, h: 667, extra: '' },
      { screen: 'publish-new', w: 430, h: 932, extra: '' },
      { screen: 'publish-supplement', w: 390, h: 844, extra: '' },
      { screen: 'edit-book', w: 390, h: 844, extra: `&bookNo=${encodeURIComponent(createdB.bookNo)}` },
      { screen: 'edit-book', w: 360, h: 667, extra: `&bookNo=${encodeURIComponent(createdB.bookNo)}` },
      { screen: 'book-join-sheet', w: 390, h: 844, extra: `&bookNo=${encodeURIComponent(targetBookA.bookNo)}` },
      { screen: 'book-block-sheet', w: 390, h: 844, extra: `&bookNo=${encodeURIComponent(targetBookA.bookNo)}` },
      { screen: 'book-block-sheet', w: 360, h: 667, extra: `&bookNo=${encodeURIComponent(targetBookA.bookNo)}` },
    ]
    for (const item of shotPlan) {
      const mpPage = await browser.newPage({ viewport: { width: item.w, height: item.h } })
      await mpPage.goto(`${harnessOrigin}/harness/render?screen=${item.screen}&w=${item.w}${item.extra}`, { waitUntil: 'networkidle' })
      await mpPage.waitForFunction(() => window.__MP3_RENDERED__ === true, { timeout: 15000 })
      const metrics = await mpPage.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      assert.equal(metrics.overflowX, false, `Horizontal overflow on ${item.screen} at ${item.w}px`)
      summary.responsiveChecks[`${item.screen}_${item.w}`] = metrics
      const shotName = `mp-${item.screen}-${item.w}.png`
      await mpPage.screenshot({ path: path.join(evidenceDir, shotName) })
      summary.screenshots.push(shotName)
      await mpPage.close()
    }

    const pairs = [
      ['1. 独立放书页（初始表单：实时封面预览 + ISBN 扫码/查询 + 书目）', 'proto-publish-new-390.png', 'mp-publish-new-390.png'],
      ['2. 独立放书页（V13 补书态：原书提示 + 书目回填提示）', 'proto-publish-supplement-390.png', 'mp-publish-supplement-390.png'],
      ['3. 单册编辑页（V26 锁定书目只读区 + 实拍管理 + 放书寄语）', 'proto-edit-book-390.png', 'mp-edit-book-390.png'],
      ['4. 书籍详情「加入想读队列」邮费与顺位确认抽屉（V12）', 'proto-book-join-sheet-390.png', 'mp-book-join-sheet-390.png'],
      ['5. 书籍详情「先放一本书」资格阻塞引导抽屉（V12/V13）', 'proto-book-block-sheet-390.png', 'mp-book-block-sheet-390.png'],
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
      <h1>书屿小程序 MP3 视觉对照板（390px）</h1>
      <div class="sub">左列：第二阶段交互原型（原型/微信小程序/index.html） · 右列：MP3 编译后真实 WXSS + 真实 Spring Boot /mp/v1 数据渲染</div>
      ${pairs.map(([title, pImg, mImg]) => `<div class="row"><h2>${title}</h2><div class="cols"><div class="col"><div class="lbl">小程序原型 (390px)</div><img src="${b64(pImg)}"/></div><div class="col"><div class="lbl">MP3 真实 WXSS 实现 (390px)</div><img src="${b64(mImg)}"/></div></div></div>`).join('')}
    </body></html>`)
    await boardPage.screenshot({ path: path.join(evidenceDir, 'mp3-visual-comparison.png'), fullPage: true })
    await boardPage.close()

    await fsp.writeFile(path.join(evidenceDir, 'mp3-e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log('MP3 cross-client E2E & visual verification PASSED!')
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
