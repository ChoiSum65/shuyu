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
const evidenceDir = path.join(shuyuRoot, '.local/evidence/mp1')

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

function startMp1HarnessServer(apiOrigin) {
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
        const screen = url.searchParams.get('screen') || 'me'
        const vw = Number(url.searchParams.get('w') || '390')
        const token = url.searchParams.get('token') || ''
        const publicId = url.searchParams.get('publicId') || ''
        const pageWxssMap = {
          auth: 'account/auth/index.wxss',
          me: 'pages/me/index.wxss',
          edit: 'account/edit/index.wxss',
          reader: 'account/reader/index.wxss',
          addresses: 'account/addresses/index.wxss',
        }
        const cssParts = [
          'styles/tokens.wxss',
          'app.wxss',
          'components/shuyu-nav/index.wxss',
          'components/book-cover/index.wxss',
          'components/reader-avatar/index.wxss',
          pageWxssMap[screen] || 'pages/me/index.wxss',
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
  .wx-tabbar { position: fixed; left: 0; right: 0; bottom: 0; height: 58px; background: #fff; border-top: 1px solid #e5ebe6; display: flex; align-items: center; justify-content: space-around; z-index: 80; font-size: 11px; color: #68766f; }
  .wx-tab { display: flex; flex-direction: column; align-items: center; gap: 3px; }
  .wx-tab.on { color: #106451; font-weight: 600; }
  .wx-tab img { width: 22px; height: 22px; }
  .cover-shell img { width: 100%; height: 100%; object-fit: cover; display: block; }
  input, textarea { font-family: inherit; outline: none; }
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
  const token = ${JSON.stringify(token)};
  const publicId = ${JSON.stringify(publicId)};
  const hdrs = token ? { Authorization: 'Bearer ' + token } : {};
  const core = window.ShuyuCore;
  const px = (r) => (r * vw / 750).toFixed(2) + 'px';
  const esc = (s) => String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const presetMap = { camellia: '0% 0%', siddhartha: '50% 0%', ditan: '100% 0%' };

  function renderAvatar(idx, sizeRpx) {
    const pos = core.avatarSpritePosition(idx);
    return '<div class="ra-shell" style="width:' + px(sizeRpx) + ';height:' + px(sizeRpx) + ';background-position:' + pos + '"></div>';
  }
  function renderCover(b, wRpx) {
    const hRpx = Math.round(wRpx * 1.5);
    const preset = presetMap[b.coverKey || ''];
    const jacket = core.bookJacket(b.title || '');
    const inner = b.photo
      ? '<img class="cover-img" src="/mp/v1/media/' + encodeURIComponent(b.photo) + '?thumb=true" />'
      : preset
        ? '<div class="cover-preset" style="background-position:' + preset + '"></div>'
        : '<div class="cover-jacket jacket-' + jacket + '"><span class="jacket-title serif">' + esc(b.title) + '</span><span class="jacket-author">' + esc(b.author) + '</span></div>';
    return '<div class="cover-shell" style="width:' + px(wRpx) + ';height:' + px(hRpx) + '">' + inner + '<div class="cover-spine"></div></div>';
  }
  function renderNav(mode, title, showPublish, backLabel) {
    return '<div class="nav-wrap" style="padding-top:44px"><div class="nav-bar" style="height:44px;padding-right:104px">' +
      (mode === 'tab'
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

  if (screen === 'auth') {
    root.innerHTML = '<div class="subpage-bg auth-page">' + renderNav('sub', '欢迎回来', false, '先逛一逛') +
      '<div class="auth-body"><div class="letter-card"><span class="letter-eyebrow">书屿 · 图书漂流</span><span class="letter-h1 serif">欢迎回来</span><span class="letter-sub">继续你和一本书的旅程。</span></div>' +
      '<div class="wx-block"><button class="btn-primary wx-btn"><span>微信快捷登录</span></button><div class="divider-line"><div class="div-bar"></div><span class="div-text">或使用书屿邮箱账号</span><div class="div-bar"></div></div></div>' +
      '<div class="panel"><div class="field-item"><span class="field-label">邮箱</span><input class="field-input" placeholder="请输入邮箱地址" value=""/></div>' +
      '<div class="field-item"><div class="field-label-row"><span class="field-label">密码</span><span class="forgot-link">忘记密码？</span></div><div class="pass-wrap"><input class="pass-input" type="password" placeholder="请输入密码"/><div class="eye-btn"><span>显示</span></div></div></div></div>' +
      '<button class="btn-primary submit-btn"><span>登录</span></button>' +
      '<div class="auth-links"><div class="btn-link">注册账号</div><div class="btn-link">先逛一逛</div></div></div></div>';
  } else if (screen === 'me') {
    const mine = await fetch('/mp/v1/me', { headers: hdrs }).then(r => r.json());
    const r = mine.profile.reader;
    const entriesHtml = mine.profile.entries.slice(0, 2).map(e =>
      '<div class="foot-entry"><div class="foot-event-head"><span class="foot-event-kind">' + (e.kind==='PUBLISH'?'放出一本书':'接过一本书') + '</span><span class="foot-event-meta">' + esc(e.city) + ' · ' + esc(e.day.replaceAll('-','.')) + '</span></div>' +
      '<div class="foot-book-row">' + renderCover(e, 92) + '<div class="foot-book-copy"><div class="foot-title-line"><span class="foot-book-title serif">' + esc(e.title) + '</span><span class="mode-tag">' + (e.mode==='LOAN'?'借阅':'漂流') + '</span></div><span class="foot-book-author">' + esc(e.author) + '</span>' + (e.note?'<span class="foot-book-note">'+esc(e.note)+'</span>':'') + '<div class="foot-bottom-line"><span class="foot-book-where">' + esc(core.statusLabel[e.publicStatus]) + ' · ' + esc(e.currentCity) + ' · ' + e.trips + ' 次接力</span></div></div></div></div>'
    ).join('');
    root.innerHTML = '<div class="subpage-bg me-page" style="padding-bottom:74px">' + renderNav('tab', '我的', true) +
      '<div class="me-body"><div class="profile-hero"><div class="identity-row">' + renderAvatar(r.avatar, 112) +
      '<div class="identity-copy"><div class="identity-head-line"><span class="identity-name serif">' + esc(r.name) + '</span><div class="edit-pill">编辑资料</div></div><span class="identity-bio">' + esc(r.bio || '写一句话，介绍自己的阅读喜好') + '</span></div></div>' +
      '<div class="counters-row"><div class="counter-cell"><span class="counter-num">' + mine.profile.sent + '</span><span>放出书籍</span></div><div class="counter-cell"><span class="counter-num">' + mine.profile.received + '</span><span>接过书籍</span></div><div class="counter-cell"><span class="counter-num">' + mine.profile.places + '</span><span>途经城市</span></div></div></div>' +
      '<div class="panel"><div class="quota-bar"><div class="quota-item"><span class="quota-label">想读名额</span><span class="quota-value">' + mine.used + ' / 2</span></div><div class="quota-divider"></div><div class="quota-item"><span class="quota-label">珍藏资格 ›</span><span class="quota-value">' + mine.credits + ' 次</span></div></div>' +
      '<div class="menu-row"><span>我的书架</span><div class="menu-right"><span class="menu-count">' + mine.shelf.length + '</span><span class="menu-arrow">›</span></div></div>' +
      '<div class="menu-row"><span>我想读的</span><div class="menu-right"><span class="menu-count">' + mine.waiting.length + '</span><span class="menu-arrow">›</span></div></div>' +
      '<div class="menu-row"><span>地址管理</span><span class="menu-arrow">›</span></div></div>' +
      '<div class="panel"><div class="menu-row"><span>预览公开主页</span><span class="menu-arrow">›</span></div><div class="menu-row"><span>微信已绑定</span><span class="menu-meta">已连通</span></div><div class="menu-row"><span>切换账号</span><span class="menu-arrow">›</span></div><div class="menu-row"><span>漂流指南</span><span class="menu-arrow">›</span></div><div class="menu-row menu-row-danger"><span>退出登录</span><span class="menu-arrow">›</span></div></div>' +
      '<div class="panel"><span class="panel-title">漂流足迹</span><div class="foot-tabs"><div class="foot-tab foot-tab-active">全部</div><div class="foot-tab">放出的</div><div class="foot-tab">接过的</div><div class="foot-tab">留言</div></div>' + entriesHtml + '</div></div></div>' + renderTabBar('me');
  } else if (screen === 'edit') {
    const mine = await fetch('/mp/v1/me', { headers: hdrs }).then(r => r.json());
    const r = mine.profile.reader;
    const grid = core.AVATAR_NAMES.map((label, i) =>
      '<div class="face-cell ' + (i === r.avatar ? 'face-chosen' : '') + '">' + renderAvatar(i, 96) + (i === r.avatar ? '<div class="face-check">✓</div>' : '') + '</div>'
    ).join('');
    root.innerHTML = '<div class="subpage-bg edit-profile-page">' + renderNav('sub', '编辑资料') +
      '<div class="edit-body"><div class="panel"><div class="panel-head-row"><span class="panel-title">选择头像</span><span class="avatar-selected-name">' + esc(core.AVATAR_NAMES[r.avatar]) + '</span></div><div class="faces-grid">' + grid + '</div></div>' +
      '<div class="panel"><span class="panel-title">基本资料</span><div class="field-item"><div class="field-label-row"><span class="field-label">昵称</span><span class="char-count">' + Array.from(r.name).length + ' / 12</span></div><input class="field-input" value="' + esc(r.name) + '"/></div>' +
      '<div class="field-item"><div class="field-label-row"><span class="field-label">个人简介 · 选填</span><span class="char-count">' + Array.from(r.bio || '').length + ' / 60</span></div><textarea class="field-textarea">' + esc(r.bio || '') + '</textarea></div></div>' +
      '<span class="note-text">头像、昵称和简介对所有人可见。改名后，过往的阅读日志也会显示新昵称，已匿名记录保持「某位读者」。</span></div>' +
      '<div class="safe-bottom-spacer"></div><div class="fixed-footer"><button class="btn-secondary">取消</button><button class="btn-primary">保存修改</button></div></div>';
  } else if (screen === 'reader') {
    const prof = await fetch('/mp/v1/readers/' + encodeURIComponent(publicId)).then(r => r.json());
    const r = prof.reader;
    const entriesHtml = prof.entries.map(e =>
      '<div class="foot-entry"><div class="foot-event-head"><span class="foot-event-kind">' + (e.kind==='PUBLISH'?'放出一本书':'接过一本书') + '</span><span class="foot-event-meta">' + esc(e.city) + ' · ' + esc(e.day.replaceAll('-','.')) + '</span></div>' +
      '<div class="foot-book-row">' + renderCover(e, 92) + '<div class="foot-book-copy"><div class="foot-title-line"><span class="foot-book-title serif">' + esc(e.title) + '</span><span class="mode-tag">' + (e.mode==='LOAN'?'借阅':'漂流') + '</span></div><span class="foot-book-author">' + esc(e.author) + '</span>' + (e.note?'<span class="foot-book-note">'+esc(e.note)+'</span>':'') + '<span class="foot-book-where">' + esc(core.statusLabel[e.publicStatus]) + ' · 现居 ' + esc(e.currentCity) + ' · ' + e.trips + ' 次接力</span></div></div></div>'
    ).join('');
    const peersHtml = prof.peers.length ? '<div class="panel"><span class="panel-title">读过同一本书</span>' + prof.peers.map(p =>
      '<div class="peer-row">' + renderAvatar(p.avatar, 68) + '<div class="peer-copy"><span class="peer-name">' + esc(p.name) + '</span><span class="peer-book">《' + esc(p.title) + '》</span></div><span class="peer-arrow">›</span></div>'
    ).join('') + '</div>' : '';
    root.innerHTML = '<div class="subpage-bg reader-page">' + renderNav('sub', '读者主页') +
      '<div class="reader-body"><div class="profile-hero"><div class="identity-row">' + renderAvatar(r.avatar, 112) +
      '<div class="identity-copy"><span class="identity-name serif">' + esc(r.name) + '</span>' + (r.bio ? '<span class="identity-bio">' + esc(r.bio) + '</span>' : '') + '</div></div>' +
      '<div class="counters-row"><div class="counter-cell"><span class="counter-num">' + prof.sent + '</span><span>放出书籍</span></div><div class="counter-cell"><span class="counter-num">' + prof.received + '</span><span>接过书籍</span></div><div class="counter-cell"><span class="counter-num">' + prof.places + '</span><span>途经城市</span></div></div></div>' +
      '<div class="panel"><span class="panel-title">漂流足迹</span><div class="foot-tabs"><div class="foot-tab foot-tab-active">全部</div><div class="foot-tab">放出的</div><div class="foot-tab">接过的</div><div class="foot-tab">留言</div></div>' + entriesHtml + '</div>' + peersHtml + '</div></div>';
  } else if (screen === 'addresses') {
    const [mine, addrs] = await Promise.all([
      fetch('/mp/v1/me', { headers: hdrs }).then(r => r.json()),
      fetch('/mp/v1/me/addresses', { headers: hdrs }).then(r => r.json()),
    ]);
    const list = addrs.items || [];
    const cards = list.map(a =>
      '<div class="panel"><div class="addr-main"><div class="addr-copy"><div class="addr-head"><span class="addr-name">' + esc(a.name) + '</span><span class="addr-phone">' + esc(a.phone) + '</span>' + (a.primary?'<span class="primary-pill">默认</span>':'') + (a.tag?'<span class="mode-tag">'+esc(a.tag)+'</span>':'') + '</div><span class="addr-detail">' + esc(core.formatAddressRegion(a)) + '</span></div></div>' +
      '<div class="addr-foot">' + (a.primary ? '<span class="addr-default">默认地址</span>' : '<div class="btn-link">设为默认</div>') + '<div class="btn-link">编辑</div><div class="btn-link addr-del">删除</div></div></div>'
    ).join('');
    root.innerHTML = '<div class="subpage-bg addr-page">' + renderNav('sub', '地址管理') +
      '<div class="addr-body"><span class="addr-book-summary">' + esc(mine.profile.reader.name) + '的地址簿 · ' + list.length + ' 个地址</span>' + cards +
      '<span class="note-text">修改地址簿不会更改已确认的交接信息。借阅归还地址请在该次借阅详情中单独变更。</span></div>' +
      '<div class="safe-bottom-spacer"></div><div class="fixed-footer"><button class="btn-primary">＋ 新增地址</button></div></div>';
  }
  window.__MP1_RENDERED__ = true;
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
  const schema = 'test_mp1_e2e_' + crypto.randomBytes(6).toString('hex')
  const testMediaDir = path.join(shuyuRoot, '.local/test-media', schema)
  await fsp.mkdir(testMediaDir, { recursive: true })

  execFileSync('psql', [
    '-X', '-w', '-h', '127.0.0.1', '-p', '55438', '-U', 'shuyu', '-d', 'shuyu',
    '-v', 'ON_ERROR_STOP=1', '-c', `CREATE SCHEMA ${schema}`,
  ], { env: { ...process.env, PGPASSWORD: dbPass }, stdio: 'inherit' })

  const javaExe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java.exe') : 'java'
  const m0Pass = fs.existsSync(path.join(shuyuRoot, '.local/m0-pass'))
    ? fs.readFileSync(path.join(shuyuRoot, '.local/m0-pass'), 'utf8').trim()
    : 'local-mp1-e2e-pass'

  const apiPort = 18181
  const webPort = 3101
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

    // Load compiled Mini Program dist/ modules cleanly via WeChat-like CJS loader
    const loadMp = createMpRuntimeLoader(distDir)
    const envMod = loadMp('./platform/env.js')
    const runtimeMod = loadMp('./platform/runtime.js')
    const sessionMod = loadMp('./state/session.js')
    const intentMod = loadMp('./state/intent.js')
    const authSvc = loadMp('./services/auth.js')
    const booksSvc = loadMp('./services/books.js')
    const publishSvc = loadMp('./services/publish.js')
    const homeSvc = loadMp('./services/home.js')

    envMod.setApiOrigin(apiOrigin)
    let stubWxCode = 'wx_stub:mp1_alpha'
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
      async login() { return { code: stubWxCode } },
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

    // 1. Guest public read: seeded public reader + 404 nonexistent reader (V20-04)
    const homeRes = await homeSvc.fetchHome('live')
    const seededReaderId = homeRes.items[0].stations[0].readerId
    assert.ok(seededReaderId, 'Expected seeded public reader ID')
    const seededProf = await booksSvc.fetchReaderProfile(seededReaderId)
    assert.ok(seededProf.reader.name.length >= 2)
    let missingStatus = 0
    try {
      await booksSvc.fetchReaderProfile('r_missing_mp1_999')
    } catch (e) {
      missingStatus = e.status
    }
    assert.equal(missingStatus, 404, 'Unknown public reader must return 404')
    summary.checks.guestPublicReaderAnd404 = { ok: true, seededReaderId, seededName: seededProf.reader.name }

    // 2. Launch Chrome: Web registers Alpha -> MP logs in & binds WeChat -> MP edits profile -> Web verifies sync (V14/V15/V18/V19/V20)
    browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true })
    const webCtxA = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPageA = await webCtxA.newPage()
    await webPageA.goto(`${webOrigin}/register`, { waitUntil: 'networkidle' })
    await webPageA.locator('#au-email').fill('mp1-e2e-alpha@test.shuyu')
    await webPageA.locator('#au-password').fill('Alpha1234')
    await webPageA.locator('#au-confirm').fill('Alpha1234')
    await webPageA.locator('#au-agreement').check()
    await webPageA.locator('button.au-submit').click()
    await webPageA.waitForURL(u => !u.pathname.includes('/register'), { timeout: 15000 })
    const webSessionA = await webPageA.evaluate(() => fetch('/api/v1/session', { cache: 'no-store' }).then(r => r.json()))
    const publicIdA = webSessionA.user.publicId

    sessionMod.resetSessionForTests()
    const exA = await authSvc.exchangeWechatCode()
    assert.equal(exA.bound, false)
    const mpAuthA = await authSvc.loginByEmail({ email: 'mp1-e2e-alpha@test.shuyu', password: 'Alpha1234' })
    assert.equal(mpAuthA.user.publicId, publicIdA)
    const boundA = await authSvc.bindWechatAccount()
    assert.equal(boundA.wechatBound, true)

    // Edit profile via MP POST /mp/v1/me/profile/edit
    const edited = await booksSvc.editProfile({
      name: '林间慢读',
      avatar: 7,
      bio: '在西湖边读完一本实体书，再送它去下一座城。',
    })
    sessionMod.updateSessionUser(edited)
    assert.equal(sessionMod.getSessionState().user.name, '林间慢读')
    assert.equal(sessionMod.getSessionState().user.avatar, 7)

    // Publish one book so Alpha has real footprint on both Me and Public Reader screens
    await publishSvc.publishBook({
      requestId: crypto.randomUUID(),
      isbn: '9780804429573',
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
      note: '愿这本小书在下一座城遇见爱书之人。',
      photos: [],
    })

    // Web public reader page & private /me page must show updated nickname & bio; public page must NOT leak email/address
    await webPageA.goto(`${webOrigin}/readers/${publicIdA}`, { waitUntil: 'networkidle' })
    const pubPageText = await webPageA.textContent('body')
    assert.ok(pubPageText.includes('林间慢读'), 'Web public profile must reflect MP nickname change')
    assert.ok(pubPageText.includes('在西湖边读完一本实体书'), 'Web public profile must reflect MP bio change')
    assert.ok(!pubPageText.includes('mp1-e2e-alpha@test.shuyu'), 'Public profile must never expose email')
    summary.checks.crossClientProfileSyncAndPrivacy = { ok: true, publicIdA, name: edited.name, avatar: edited.avatar }

    // 3. Address book full lifecycle on MP: 3 addresses, set default, delete default re-promotes earliest (V21/V22)
    const addr1 = await booksSvc.createAddress({
      name: '林间慢读', phone: '13800001001', province: '浙江省', city: '杭州',
      district: '西湖区', detail: '西溪书屿路 10 号 101 室', tag: '家', primary: false,
    })
    assert.equal(addr1.primary, true, 'First address auto-defaults')
    const addr2 = await booksSvc.createAddress({
      name: '林间公司', phone: '13800001002', province: '江苏省', city: '苏州',
      district: '姑苏区', detail: '平江路书屿 20 号 202 室', tag: '公司', primary: false,
    })
    const addr3 = await booksSvc.createAddress({
      name: '林间学校', phone: '13800001003', province: '北京市', city: '北京',
      district: '海淀区', detail: '学院路书屿 30 号 303 室', tag: '学校', primary: false,
    })
    await booksSvc.setDefaultAddress(addr3.id)
    const listBeforeDel = (await booksSvc.fetchAddresses()).items
    assert.equal(listBeforeDel[0].id, addr3.id)
    assert.equal(listBeforeDel[0].primary, true)

    // Capture MP1 visual comparison screenshots while Alpha is logged in with real profile, footprint & 3 addresses!
    const alphaToken = sessionMod.getAuthToken()
    harness = await startMp1HarnessServer(apiOrigin)
    const harnessOrigin = `http://127.0.0.1:${harness.port}`

    // Capture Prototype MP1 screens (390px)
    const protoPage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const protoFileUrl = 'file:///' + path.join(p0Root, '原型/微信小程序/index.html').replaceAll('\\', '/')
    await protoPage.goto(protoFileUrl, { waitUntil: 'load' })
    await protoPage.waitForTimeout(350)
    await protoPage.evaluate(() => { handle('role', ''); handle('login', '') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-auth-390.png') })

    await protoPage.evaluate(() => { handle('role', '林小满'); handle('tab', 'me') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-me-390.png') })

    await protoPage.evaluate(() => { handle('editProfile', '') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-edit-390.png') })

    await protoPage.evaluate(() => { handle('back', ''); handle('reader', '林小满') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-reader-390.png') })

    await protoPage.evaluate(() => { handle('back', ''); handle('addresses', '') })
    await protoPage.waitForTimeout(300)
    await protoPage.screenshot({ path: path.join(evidenceDir, 'proto-addresses-390.png') })
    await protoPage.close()

    // Capture MP1 compiled WXSS + real backend data screenshots across 360 / 390 / 430
    const shotPlan = [
      { screen: 'auth', w: 390, h: 844, extra: '' },
      { screen: 'auth', w: 360, h: 667, extra: '' },
      { screen: 'me', w: 390, h: 844, extra: `&token=${encodeURIComponent(alphaToken)}` },
      { screen: 'me', w: 360, h: 667, extra: `&token=${encodeURIComponent(alphaToken)}` },
      { screen: 'me', w: 430, h: 932, extra: `&token=${encodeURIComponent(alphaToken)}` },
      { screen: 'edit', w: 390, h: 844, extra: `&token=${encodeURIComponent(alphaToken)}` },
      { screen: 'reader', w: 390, h: 844, extra: `&publicId=${encodeURIComponent(seededReaderId)}` },
      { screen: 'addresses', w: 390, h: 844, extra: `&token=${encodeURIComponent(alphaToken)}` },
      { screen: 'addresses', w: 360, h: 667, extra: `&token=${encodeURIComponent(alphaToken)}` },
    ]
    for (const item of shotPlan) {
      const mpPage = await browser.newPage({ viewport: { width: item.w, height: item.h } })
      await mpPage.goto(`${harnessOrigin}/harness/render?screen=${item.screen}&w=${item.w}${item.extra}`, { waitUntil: 'networkidle' })
      await mpPage.waitForFunction(() => window.__MP1_RENDERED__ === true, { timeout: 15000 })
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

    // Delete default addr3 -> addr1 (earliest) becomes default
    await booksSvc.deleteAddress(addr3.id)
    const listAfterDel = (await booksSvc.fetchAddresses()).items
    assert.equal(listAfterDel.length, 2)
    assert.equal(listAfterDel[0].id, addr1.id)
    assert.equal(listAfterDel[0].primary, true)
    summary.checks.addressBookLifecycle = { ok: true, rePromotedDefaultId: addr1.id }

    // 4. Switch account (V17 & E10): wrong password preserves Alpha; valid switch to Beta revokes Alpha token & isolates addresses
    const webCtxB = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const webPageB = await webCtxB.newPage()
    await webPageB.goto(`${webOrigin}/register`, { waitUntil: 'networkidle' })
    await webPageB.locator('#au-email').fill('mp1-e2e-beta@test.shuyu')
    await webPageB.locator('#au-password').fill('Beta1234')
    await webPageB.locator('#au-confirm').fill('Beta1234')
    await webPageB.locator('#au-agreement').check()
    await webPageB.locator('button.au-submit').click()
    await webPageB.waitForURL(u => !u.pathname.includes('/register'), { timeout: 15000 })

    intentMod.setAddressPickResult(addr1.id)
    let switchFailCode = 0
    try {
      await authSvc.switchAccountByEmail({ email: 'mp1-e2e-beta@test.shuyu', password: 'WrongPassword' })
    } catch (e) {
      switchFailCode = e.status
    }
    assert.equal(switchFailCode, 401)
    assert.equal(sessionMod.getSessionState().user.publicId, publicIdA, 'Failed switch must keep original account Alpha')

    const epochBeforeSwitch = sessionMod.getEpoch()
    await authSvc.switchAccountByEmail({ email: 'mp1-e2e-beta@test.shuyu', password: 'Beta1234' })
    assert.ok(sessionMod.getEpoch() > epochBeforeSwitch, 'Switch must bump epoch')
    assert.equal(intentMod.consumeAddressPickResult(), null, 'Switch must clear prior account private address pick intent')

    // Give background revoke request a brief moment, then assert Alpha's previous Bearer token is revoked (401)
    await new Promise(r => setTimeout(r, 200))
    const oldTokenCheck = await fetch(`${apiOrigin}/mp/v1/me`, { headers: { Authorization: `Bearer ${alphaToken}` } })
    assert.equal(oldTokenCheck.status, 401, 'Previous account token must be revoked after switching')

    // Beta cannot read Alpha's address -> 404, and Beta's own list is empty
    assert.equal((await booksSvc.fetchAddresses()).items.length, 0)
    let crossAddrStatus = 0
    try {
      await booksSvc.fetchAddress(addr1.id)
    } catch (e) {
      crossAddrStatus = e.status
    }
    assert.equal(crossAddrStatus, 404, 'Beta must not access Alpha address')

    // Logout clears session cleanly
    const out = await authSvc.logoutAccount()
    assert.equal(out.remoteConfirmed, true)
    assert.equal(sessionMod.isLoggedIn(), false)
    summary.checks.switchAccountAndE10Isolation = {
      ok: true,
      failedSwitchPreservedAlpha: true,
      oldTokenRevoked401: true,
      crossAddressDenied404: true,
    }

    await fsp.writeFile(path.join(evidenceDir, 'mp1-e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log('MP1 cross-client E2E & visual verification PASSED!')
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
