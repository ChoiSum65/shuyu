import { execFileSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(root, '../..')

function runNode(scriptPath, args = [], cwd = root) {
  execFileSync(process.execPath, [scriptPath, ...args], { cwd, stdio: 'inherit' })
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const out = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out
}

// 1. Verify OpenAPI contracts (both Web and Mini Program)
runNode(path.join(repoRoot, 'packages/contracts/generate.mjs'), ['--check'], repoRoot)

// 2. Verify WXSS design tokens match packages/design/tokens.css
runNode(path.join(root, 'scripts/gen-tokens.mjs'), ['--check'], root)

// 3. Static hygiene checks on src/: no leaked secrets, no V43 prototype tools, no direct DOM globals
const srcFiles = await walk(path.join(root, 'src'))
for (const abs of srcFiles) {
  if (!/\.(ts|js|wxml|wxss|json)$/.test(abs)) continue
  const rel = path.relative(root, abs).replaceAll('\\', '/')
  const text = await readFile(abs, 'utf8')
  if (/M0_PASSWORD|DB_PASSWORD|SHUYU_TEST_SCHEMA|SHUYU_BACKUP_MARKER/.test(text)) {
    throw new Error(`Forbidden secret or test env reference in ${rel}`)
  }
  if (/切换体验身份|推进时间|体验异常与恢复/.test(text)) {
    throw new Error(`Prototype V43 tool copy must not enter production source: ${rel}`)
  }
  if (abs.endsWith('.ts') && !rel.includes('platform/')) {
    if (/\b(document|window|localStorage|sessionStorage)\b/.test(text)) {
      throw new Error(`Browser DOM/storage global used outside platform layer: ${rel}`)
    }
  }
}

// 4. Verify subpackages do not cross-import each other
const appJson = JSON.parse(await readFile(path.join(root, 'src/app.json'), 'utf8'))
const subRoots = (appJson.subpackages || appJson.subPackages || []).map(p => p.root.replace(/\/+$/, ''))
for (const abs of srcFiles) {
  if (!abs.endsWith('.ts')) continue
  const rel = path.relative(path.join(root, 'src'), abs).replaceAll('\\', '/')
  const ownerSub = subRoots.find(r => rel.startsWith(r + '/'))
  if (!ownerSub) continue
  const text = await readFile(abs, 'utf8')
  for (const otherSub of subRoots) {
    if (otherSub === ownerSub) continue
    if (new RegExp(`from\\s+['"][^'"]*/${otherSub}/`).test(text)) {
      throw new Error(`Cross-subpackage import forbidden: ${rel} imports from ${otherSub}`)
    }
  }
}

// 5. Strict TypeScript check
const tscBin = path.join(repoRoot, 'node_modules/typescript/bin/tsc')
runNode(tscBin, ['--noEmit', '-p', path.join(root, 'tsconfig.json')], root)

// 6. Vitest unit tests (miniprogram + client-core)
const vitestBin = path.join(repoRoot, 'node_modules/vitest/vitest.mjs')
runNode(vitestBin, ['run', 'frontend/miniprogram/tests', 'packages/client-core'], repoRoot)

// 7. Build and validate dist/ + bundle sizes
runNode(path.join(root, 'scripts/build.mjs'), [], root)

console.log('All Mini Program checks passed.')
