#!/usr/bin/env node
// DiffE2E 受控实验对象准备：依赖安装、Chromium、25-commit 历史（work/）与遗留服务清理。
//
// 用法：
//   node prepare.mjs                # 幂等：已就绪的步骤自动跳过
//   node prepare.mjs --force        # 强制重装 / 重建历史
//   node prepare.mjs --only=deps    # 只做一组（deps|browsers|history）
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FORCE = process.argv.includes('--force');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || null;

const ok = (m) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const info = (m) => console.log(`  \x1b[36m·\x1b[0m ${m}`);
const warn = (m) => console.log(`  \x1b[33m!\x1b[0m ${m}`);
const bad = (m) => console.log(`  \x1b[31m✗\x1b[0m ${m}`);
const exists = (p) => fs.existsSync(p);

function run(cmd, cwd = ROOT, timeout = 1800000) {
  return execSync(cmd, { cwd, stdio: 'pipe', timeout, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } }).toString();
}

const steps = [];
const failures = [];

steps.push({
  group: 'deps', name: 'Node 版本',
  check: () => {
    const major = parseInt(process.versions.node.split('.')[0], 10);
    if (major < 24) throw new Error(`需要 Node 24+，当前 ${process.versions.node}`);
  },
});

for (const dir of ['base', 'sideeffect']) {
  steps.push({
    group: 'deps', name: `npm install · ${dir}`,
    check: () => {
      if (!exists(path.join(ROOT, dir, 'package.json'))) { warn(`${dir} 无 package.json，跳过`); return; }
      if (exists(path.join(ROOT, dir, 'node_modules')) && !FORCE) { ok(`${dir}/node_modules 已存在，跳过`); return; }
      run('npm install', path.join(ROOT, dir));
      ok(`${dir} 依赖安装完成`);
    },
  });
}

const LOCK_TARGETS = [
  { dir: 'base', keys: ['@playwright/test'] },
  { dir: 'sideeffect', keys: ['@playwright/test'] },
];

steps.push({
  group: 'deps', name: 'lock 一致性 + 关键版本自检',
  check: () => {
    for (const t of LOCK_TARGETS) {
      const dirAbs = path.join(ROOT, t.dir);
      const lockPath = path.join(dirAbs, 'package-lock.json');
      const pkgPath = path.join(dirAbs, 'package.json');
      if (!exists(lockPath)) throw new Error(`${t.dir} 缺少 package-lock.json`);
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const declared = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      for (const key of t.keys) {
        const want = declared[key];
        if (!want) throw new Error(`${t.dir}/package.json 未声明 ${key}`);
        // 受控主体要求精确锁定（不允许 ^ / ~），否则不同时间安装会得到不同版本
        if (/[~^*]/.test(want)) {
          throw new Error(`${t.dir}: ${key} 声明为 "${want}"，应精确锁定（去掉 ~/^/*）`);
        }
        const entry = lock.packages[`node_modules/${key}`];
        if (!entry) throw new Error(`${t.dir}: package-lock.json 中缺少 ${key}`);
        const locked = entry.version;
        const installed = (() => {
          try { return JSON.parse(fs.readFileSync(path.join(dirAbs, 'node_modules', key, 'package.json'), 'utf8')).version; }
          catch { return null; }
        })();
        if (installed && installed !== locked) {
          throw new Error(`${t.dir}: ${key} 已安装 ${installed} ≠ lock ${locked}（先 npm ci）`);
        }
        if (!installed) throw new Error(`${t.dir}: ${key} 未安装（先在 ${t.dir} 执行 npm ci）`);
        info(`${t.dir}: ${key} ${locked}（精确锁定）`);
      }
    }
    ok('lock 与 node_modules 一致');
  },
});

steps.push({
  group: 'browsers', name: 'Playwright Chromium',
  check: () => {
    try {
      const v = run('npx playwright --version', path.join(ROOT, 'base')).trim();
      info(v);
      run('npx playwright install chromium', path.join(ROOT, 'base'), 1800000);
      ok('Chromium 就绪（HEAD 版本）');
    } catch (e) {
      bad(`浏览器安装失败：${String(e.message).split('\n')[0].slice(0, 120)}`);
    }
  },
});

steps.push({
  group: 'history', name: '清理遗留 demo 服务器',
  check: () => {
    // Playwright 的 webServer 在 reuseExistingServer=true 时会一直存活；若 work 已被 seed 重建，
    // 旧进程仍持有原 cwd，容易造成"准备→运行"链路不确定。这里清掉。
    let pids = '';
    try { pids = run('lsof -nP -iTCP:5181 -sTCP:LISTEN -t', ROOT, 10000).trim(); } catch { /* 端口空闲 */ }
    if (!pids) { ok('端口 5181 空闲，无需清理'); return; }
    for (const pid of pids.split('\n')) { try { execSync(`kill ${pid}`, { stdio: 'pipe' }); } catch { /* 已退出 */ } }
    ok(`已清理占用 5181 的遗留进程（${pids.split('\n').join(', ')}）`);
  },
});

steps.push({
  group: 'history', name: '受控主体 git 历史',
  check: () => {
    if (exists(path.join(ROOT, 'work/.git')) && !FORCE) { ok('work/ 已存在（node history/seed.mjs 可重建）'); return; }
    run('node history/seed.mjs', ROOT, 600000);
    ok('work/ 已生成（25 commit）');
  },
});

const groups = ['deps', 'browsers', 'history'];
for (const g of groups) {
  if (ONLY && ONLY !== g) continue;
  console.log(`\n\x1b[1m[${g}]\x1b[0m`);
  for (const s of steps.filter((x) => x.group === g)) {
    try { await s.check(); }
    catch (e) { bad(`${s.name}: ${String(e.message).split('\n')[0].slice(0, 160)}`); failures.push(s.name); }
  }
}

console.log('\n\x1b[1m=== 准备结果 ===\x1b[0m');
const summary = [
  ['base/node_modules', exists(path.join(ROOT, 'base/node_modules'))],
  ['sideeffect/node_modules', exists(path.join(ROOT, 'sideeffect/node_modules'))],
  ['work（25 commit）', exists(path.join(ROOT, 'work/.git'))],
];
for (const [k, v] of summary) (v ? ok : warn)(k);

if (failures.length) {
  console.log(`\n\x1b[33m${failures.length} 个步骤未完成\x1b[0m（网络问题可重跑本脚本，已完成项会自动跳过）：`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
} else {
  console.log('\n\x1b[32m全部就绪\x1b[0m');
}
