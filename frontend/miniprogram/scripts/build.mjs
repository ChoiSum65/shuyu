import { rm, mkdir, readdir, readFile, writeFile, copyFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, transform } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const distDir = path.join(root, 'dist')
const clientCoreEntry = path.resolve(root, '../../packages/client-core/index.ts')

const COPY_EXTS = new Set(['.wxml', '.wxss', '.json', '.jpg', '.jpeg', '.png', '.webp', '.svg'])
const MAIN_WARN_BYTES = Math.round(1.6 * 1024 * 1024)
const SUBPKG_LIMIT_BYTES = 2 * 1024 * 1024
const TOTAL_LIMIT_BYTES = 20 * 1024 * 1024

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

function toPosixRelative(fromFile, toFile) {
  let rel = path.relative(path.dirname(fromFile), toFile).replaceAll('\\', '/')
  if (!rel.startsWith('.')) rel = './' + rel
  return rel
}

// 1. Clean dist/
await rm(distDir, { recursive: true, force: true })
await mkdir(path.join(distDir, 'shared'), { recursive: true })

// 2. Pre-bundle shared @shuyu/client-core once into dist/shared/client-core.js
const sharedCoreOut = path.join(distDir, 'shared/client-core.js')
await build({
  entryPoints: [clientCoreEntry],
  outfile: sharedCoreOut,
  bundle: true,
  format: 'cjs',
  platform: 'neutral',
  target: ['es2020'],
  mainFields: ['module', 'main'],
  minify: false,
  legalComments: 'none',
})

// 3. Compile all src/**/*.ts individually (preserving relative structure, zero duplicate bundles)
//    and copy all whitelisted static/template/style files.
const files = await walk(srcDir)
const isProd = process.env.SHUYU_MP_RELEASE === '1'
const apiOrigin = process.env.SHUYU_MP_API_ORIGIN || 'http://127.0.0.1:18080'

for (const abs of files) {
  const rel = path.relative(srcDir, abs)
  const ext = path.extname(abs).toLowerCase()
  const outPath = path.join(distDir, rel)
  await mkdir(path.dirname(outPath), { recursive: true })

  if (ext === '.ts') {
    if (rel.endsWith('.d.ts')) continue
    const source = await readFile(abs, 'utf8')
    const result = await transform(source, {
      loader: 'ts',
      format: 'cjs',
      target: 'es2020',
      sourcefile: rel,
      define: {
        __SHUYU_MP_RELEASE__: JSON.stringify(isProd),
        __SHUYU_MP_DEFAULT_API_ORIGIN__: JSON.stringify(apiOrigin),
      },
    })
    const jsOutPath = outPath.replace(/\.ts$/, '.js')
    const relToCore = toPosixRelative(jsOutPath, sharedCoreOut)
    const rewritten = result.code.replaceAll(
      /require\((['"])@shuyu\/client-core\1\)/g,
      `require("${relToCore}")`,
    )
    if (/require\((['"])@shuyu\//.test(rewritten)) {
      throw new Error(`Unresolved workspace import in ${rel}`)
    }
    await writeFile(jsOutPath, rewritten, 'utf8')
  } else if (COPY_EXTS.has(ext)) {
    await copyFile(abs, outPath)
  }
}

// 4. Verify all declared pages, subpackages, and components have complete 4-piece files.
const appJson = JSON.parse(await readFile(path.join(distDir, 'app.json'), 'utf8'))
const subRoots = (appJson.subpackages || appJson.subPackages || []).map(pkg => pkg.root.replace(/\/+$/, ''))
const allPagePaths = [
  ...(appJson.pages || []),
  ...(appJson.subpackages || appJson.subPackages || []).flatMap(pkg =>
    pkg.pages.map(p => `${pkg.root.replace(/\/+$/, '')}/${p}`),
  ),
]

const checkedComponents = new Set()
async function assertFourPiece(relNoExt, kind) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const filePath = path.join(distDir, relNoExt + ext)
    try {
      await stat(filePath)
    } catch {
      throw new Error(`Missing ${kind} file: dist/${relNoExt}${ext}`)
    }
  }
  const json = JSON.parse(await readFile(path.join(distDir, relNoExt + '.json'), 'utf8'))
  const using = json.usingComponents || {}
  for (const [, compPath] of Object.entries(using)) {
    const resolved = compPath.startsWith('/')
      ? compPath.slice(1)
      : path.posix.normalize(path.posix.join(path.posix.dirname(relNoExt), compPath))
    if (!checkedComponents.has(resolved)) {
      checkedComponents.add(resolved)
      await assertFourPiece(resolved, 'component')
    }
  }
}

for (const p of allPagePaths) {
  await assertFourPiece(p, 'page')
}

// Verify single shared client-core output
const distFiles = await walk(distDir)
const coreCopies = distFiles.filter(f => path.basename(f) === 'client-core.js')
if (coreCopies.length !== 1) {
  throw new Error(`Expected exactly 1 shared client-core.js, found ${coreCopies.length}`)
}

// 5. Compute bundle sizes per package
const buckets = { main: 0 }
for (const r of subRoots) buckets[r] = 0
let totalBytes = 0
const largeFiles = []

for (const abs of distFiles) {
  const rel = path.relative(distDir, abs).replaceAll('\\', '/')
  if (rel === 'bundle-report.json') continue
  const { size } = await stat(abs)
  totalBytes += size
  const matchedSub = subRoots.find(r => rel.startsWith(r + '/'))
  if (matchedSub) buckets[matchedSub] += size
  else buckets.main += size
  if (size >= 20 * 1024) largeFiles.push({ file: rel, bytes: size })
}
largeFiles.sort((a, b) => b.bytes - a.bytes)

const report = {
  generatedAt: new Date().toISOString(),
  releaseMode: isProd,
  pagesCount: allPagePaths.length,
  componentsCount: checkedComponents.size,
  totalBytes,
  totalKiB: Number((totalBytes / 1024).toFixed(2)),
  packages: Object.fromEntries(
    Object.entries(buckets).map(([k, bytes]) => [
      k,
      {
        bytes,
        kib: Number((bytes / 1024).toFixed(2)),
        mib: Number((bytes / (1024 * 1024)).toFixed(3)),
        limitBytes: k === 'main' ? MAIN_WARN_BYTES : SUBPKG_LIMIT_BYTES,
      },
    ]),
  ),
  largeFiles,
}

await writeFile(path.join(distDir, 'bundle-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')

if (buckets.main > MAIN_WARN_BYTES) {
  throw new Error(`Main package ${buckets.main} bytes exceeds 1.6 MiB warning budget (${MAIN_WARN_BYTES})`)
}
for (const r of subRoots) {
  if (buckets[r] > SUBPKG_LIMIT_BYTES) {
    throw new Error(`Subpackage ${r} (${buckets[r]} bytes) exceeds 2 MiB limit`)
  }
}
if (totalBytes > TOTAL_LIMIT_BYTES) {
  throw new Error(`Total package ${totalBytes} bytes exceeds 20 MiB limit`)
}

console.log(
  `Mini Program build succeeded: ${allPagePaths.length} pages, ${checkedComponents.size} components, main=${report.packages.main.kib} KiB, total=${report.totalKiB} KiB`,
)
