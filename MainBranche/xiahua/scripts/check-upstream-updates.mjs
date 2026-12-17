#!/usr/bin/env node
/**
 * 虾滑 V2 基层核心组件（DeepSeek Harness + Univer + Electron/ExcelJS）上游版本巡检脚本。
 *
 * 用法：
 *   node MainBranche/xiahua/scripts/check-upstream-updates.mjs
 *   node MainBranche/xiahua/scripts/check-upstream-updates.mjs --json
 *   （或在 MainBranche/xiahua-desktop 下执行 `node ../xiahua/scripts/check-upstream-updates.mjs` / `npm run check:upstream`）
 *
 * 特点：
 * - 纯只读检测（不修改本地工作区、不触发自动切分支），离线或单个源超时时优雅降级报错；
 * - 精准对比：
 *   1) DeepSeek Harness：对比本地子模块版本/Commit 与 GitHub 官方最新 `dsh-v*` Release Tag 及 `master` 分支；
 *   2) Univer 表格套件：对比本地已安装 `@univerjs/presets`、`@univerjs/preset-sheets-core`、`@univerjs/preset-sheets-filter`
 *      与 npm 官方 `latest` 稳定版（刻意过滤未稳定 alpha/nightly 以保障线上表格数据安全）；
 *   3) 配套运行时依赖：顺带巡检 `exceljs` 与 `electron` 稳定版状态。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MAIN_ROOT = path.resolve(__dirname, '..', '..')
const DSH_DIR = path.join(MAIN_ROOT, 'deepseek-harness')
const DESKTOP_DIR = path.join(MAIN_ROOT, 'xiahua-desktop')

const JSON_MODE = process.argv.includes('--json')

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function parseSemverKey(verStr) {
  const clean = String(verStr || '').trim().replace(/^dsh-v/i, '').replace(/^v/i, '')
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
  if (!m) return null
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3])
  const pre = m[4] || ''
  // 正式版 > rc > beta > alpha
  let preRank = 100
  let preNum = 0
  if (pre) {
    if (pre.startsWith('rc')) preRank = 30
    else if (pre.startsWith('beta')) preRank = 20
    else if (pre.startsWith('alpha')) preRank = 10
    else preRank = 5
    const nm = pre.match(/(\d+)$/)
    if (nm) preNum = Number(nm[1])
  }
  return { raw: clean, major, minor, patch, pre, preRank, preNum }
}

function compareSemver(aStr, bStr) {
  const a = parseSemverKey(aStr)
  const b = parseSemverKey(bStr)
  if (!a || !b) return String(aStr).localeCompare(String(bStr))
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  if (a.preRank !== b.preRank) return a.preRank - b.preRank
  if (a.preNum !== b.preNum) return a.preNum - b.preNum
  return a.raw.localeCompare(b.raw)
}

function checkDeepSeekHarness() {
  const localPkg = readJsonSafe(path.join(DSH_DIR, 'package.json'))
  const localVersion = localPkg?.version || 'unknown'
  let localCommit = ''
  let dirtyFiles = 0

  try {
    localCommit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], {
      cwd: DSH_DIR,
      encoding: 'utf8',
    }).trim()
    const statusOut = execFileSync('git', ['status', '--porcelain'], {
      cwd: DSH_DIR,
      encoding: 'utf8',
    }).trim()
    dirtyFiles = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0
  } catch (err) {
    return {
      component: 'DeepSeek Harness',
      localVersion,
      error: `无法读取本地 git 状态: ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  let latestTag = ''
  let latestTagVersion = ''
  let latestTagCommit = ''
  let masterCommit = ''

  try {
    const lsOut = execFileSync('git', ['ls-remote', '--tags', '--heads', 'origin'], {
      cwd: DSH_DIR,
      encoding: 'utf8',
      timeout: 15_000,
    })
    const tags = []
    for (const line of lsOut.split(/\r?\n/)) {
      if (!line.trim()) continue
      const [sha, ref] = line.trim().split(/\s+/)
      if (ref === 'refs/heads/master' || ref === 'refs/heads/main') {
        masterCommit = sha.slice(0, 10)
      }
      const tagMatch = ref.match(/^refs\/tags\/(dsh-v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)??)(\^\{\})?$/)
      if (tagMatch) {
        tags.push({
          tag: tagMatch[1],
          version: tagMatch[1].replace(/^dsh-v/, ''),
          sha: sha.slice(0, 10),
          deref: Boolean(tagMatch[2]),
        })
      }
    }

    // 合并带 ^{} 的 annotated tag，取真实 commit sha
    const byTag = new Map()
    for (const t of tags) {
      const prev = byTag.get(t.tag)
      if (!prev || t.deref) byTag.set(t.tag, t)
    }
    const sorted = [...byTag.values()].sort((a, b) => compareSemver(a.version, b.version))
    const best = sorted[sorted.length - 1]
    if (best) {
      latestTag = best.tag
      latestTagVersion = best.version
      latestTagCommit = best.sha
    }
  } catch (err) {
    return {
      component: 'DeepSeek Harness',
      localVersion,
      localCommit,
      dirtyFiles,
      error: `无法连接 GitHub 远端查询最新 Tag: ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  const updateAvailable = latestTagVersion
    ? compareSemver(localVersion, latestTagVersion) < 0
    : (masterCommit && masterCommit !== localCommit)

  return {
    component: 'DeepSeek Harness',
    localVersion,
    localCommit,
    dirtyFiles,
    latestTag,
    latestVersion: latestTagVersion || localVersion,
    latestTagCommit,
    remoteMasterCommit: masterCommit,
    upToDate: !updateAvailable,
    updateAvailable: Boolean(updateAvailable),
    upgradeSteps: updateAvailable
      ? [
          `cd MainBranche/deepseek-harness && git fetch origin --tags && git checkout ${latestTag || 'origin/master'}`,
          `corepack pnpm install --frozen-lockfile && corepack pnpm run build:artifacts`,
          `核对 packages/bundle/web-app 下内置插件或实验包是否改名，同步 MainBranche/xiahua/scripts/bootstrap-profile.cjs`,
          `运行实机冒烟测试验证会话、表格工作台与社区插件无异常后在主仓库提交子模块指针`,
        ]
      : [],
  }
}

async function checkNpmPackages(packages) {
  const results = await Promise.all(
    packages.map(async ({ name, group }) => {
      const installedPkg = readJsonSafe(path.join(DESKTOP_DIR, 'node_modules', ...name.split('/'), 'package.json'))
      const installedVersion = installedPkg?.version || 'not-installed'
      try {
        const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
          headers: { accept: 'application/vnd.npm.install-v1+json' },
          signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        const distTags = data?.['dist-tags'] || {}
        const latestStable = distTags.latest || ''
        const nextPreview = distTags.alpha || distTags.beta || distTags.rc || ''
        const updateAvailable = Boolean(
          latestStable && installedVersion !== 'not-installed' && compareSemver(installedVersion, latestStable) < 0,
        )
        return {
          group,
          name,
          installedVersion,
          latestStable,
          nextPreview,
          upToDate: !updateAvailable,
          updateAvailable,
        }
      } catch (err) {
        return {
          group,
          name,
          installedVersion,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }),
  )
  return results
}

async function main() {
  const dshReport = checkDeepSeekHarness()
  const npmReports = await checkNpmPackages([
    { group: 'Univer', name: '@univerjs/presets' },
    { group: 'Univer', name: '@univerjs/preset-sheets-core' },
    { group: 'Univer', name: '@univerjs/preset-sheets-filter' },
    { group: 'Runtime', name: 'exceljs' },
    { group: 'Runtime', name: 'electron' },
  ])

  const univerUpdates = npmReports.filter((r) => r.group === 'Univer' && r.updateAvailable)
  const summary = {
    checkedAt: new Date().toISOString(),
    allCoreUpToDate: Boolean(dshReport.upToDate && univerUpdates.length === 0 && !dshReport.error),
    deepseekHarness: dshReport,
    univer: {
      upToDate: univerUpdates.length === 0 && npmReports.filter((r) => r.group === 'Univer').every((r) => !r.error),
      updateAvailable: univerUpdates.length > 0,
      packages: npmReports.filter((r) => r.group === 'Univer'),
      upgradeSteps:
        univerUpdates.length > 0
          ? [
              `cd MainBranche/xiahua-desktop && npm install @univerjs/presets@latest @univerjs/preset-sheets-core@latest @univerjs/preset-sheets-filter@latest`,
              `node scripts/build-tables-editor.mjs`,
              `启动桌面端验证表格打开、无损保存、「只看自己」筛选与并发合并无异常`,
            ]
          : [],
    },
    auxiliary: npmReports.filter((r) => r.group === 'Runtime'),
  }

  if (JSON_MODE) {
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  console.log('==================================================================')
  console.log('  虾滑（XiaHua）基层组件版本巡检报告')
  console.log(`  巡检时间: ${new Date().toLocaleString('zh-CN', { hour12: false })}`)
  console.log('==================================================================\n')

  // 1. DeepSeek Harness
  console.log('【1】DeepSeek Harness (Agent 宿主与前端框架)')
  if (dshReport.error) {
    console.log(`  - 本地版本 : ${dshReport.localVersion} (${dshReport.localCommit || '?'})`)
    console.log(`  - 检查异常 : ${dshReport.error}`)
  } else {
    const statusBadge = dshReport.upToDate ? '✅ 已是最新官方发布版' : '⬆️ 发现新版本可升级'
    console.log(`  - 状态     : ${statusBadge}`)
    console.log(`  - 本地版本 : ${dshReport.localVersion} (commit ${dshReport.localCommit}, 上游源码修改数: ${dshReport.dirtyFiles})`)
    console.log(`  - 官方最新 : ${dshReport.latestVersion} (tag ${dshReport.latestTag} @ ${dshReport.latestTagCommit})`)
    if (dshReport.upgradeSteps.length > 0) {
      console.log('  - 升级指引 :')
      dshReport.upgradeSteps.forEach((s, idx) => console.log(`      ${idx + 1}. ${s}`))
    }
  }

  // 2. Univer
  console.log('\n【2】Univer 官方开源表格引擎 (独立表格工作台)')
  const univerStatus = summary.univer.updateAvailable ? '⬆️ 发现新稳定版可升级' : '✅ 已是最新稳定版 (npm latest)'
  console.log(`  - 状态     : ${univerStatus}`)
  for (const pkg of summary.univer.packages) {
    if (pkg.error) {
      console.log(`  - ${pkg.name.padEnd(32)} 本地: ${pkg.installedVersion} | 查询失败: ${pkg.error}`)
    } else {
      const mark = pkg.updateAvailable ? '⬆️ 可升级' : '✓ 最新'
      const previewNote = pkg.nextPreview ? ` (预览分支: ${pkg.nextPreview}，生产环境保持稳定版)` : ''
      console.log(`  - ${pkg.name.padEnd(32)} 本地: ${pkg.installedVersion} | 最新稳定版: ${pkg.latestStable} [${mark}]${previewNote}`)
    }
  }
  if (summary.univer.upgradeSteps.length > 0) {
    console.log('  - 升级指引 :')
    summary.univer.upgradeSteps.forEach((s, idx) => console.log(`      ${idx + 1}. ${s}`))
  }

  // 3. 配套运行时
  console.log('\n【3】配套基础运行时参考')
  for (const pkg of summary.auxiliary) {
    if (pkg.error) {
      console.log(`  - ${pkg.name.padEnd(32)} 本地: ${pkg.installedVersion} | 查询失败: ${pkg.error}`)
    } else {
      console.log(`  - ${pkg.name.padEnd(32)} 本地: ${pkg.installedVersion} | npm latest: ${pkg.latestStable}`)
    }
  }
  console.log('\n==================================================================')
}

main().catch((err) => {
  console.error('[check-upstream-updates] 执行异常:', err)
  process.exitCode = 1
})
