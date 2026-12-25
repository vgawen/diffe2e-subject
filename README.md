# DiffE2E Subject：受控实验对象

DiffE2E 实验包使用的受控主体（独立仓库，不与实验源码混放）。

## 目录结构

```
diffe2e-subject/
├── base/          6 路由最小 SPA + 7 条 Playwright 用例（c00 基准）
├── sideeffect/    共享状态对照小应用（生产者 promo / 消费者 dashboard）
├── history/
│   ├── seed.mjs       从 base/ 构造 25-commit 历史（c00–c24）到 work/
│   └── manifest.json  提交清单（tag / type / desc / commit）
├── prepare.mjs    一键准备：依赖、Chromium、历史生成、遗留服务清理
└── .gitignore
```

## 使用

```bash
node prepare.mjs          # 幂等：依赖 + Chromium + 生成 work/（25 commit）
node prepare.mjs --force  # 强制重装依赖并重建 work/
node history/seed.mjs     # 只重建 work/（需先安装 base 依赖）
```

- `work/` 是 `seed.mjs` 生成的嵌套 git 仓库（运行产物，不入库），diffe2e 实验脚本按 tag 回放它。
- `node_modules/`、`cov/`、`test-results/`、`pw-report.json` 均为运行产物，不入库。

## 与 diffe2e 的关系

diffe2e 通过 `DIFFE2E_SUBJECT` 定位本仓库（默认同级目录 `../diffe2e-subject`），读取：
- `work/`（提交回放）
- `history/manifest.json`（提交清单）
- `sideeffect/`（共享状态对照 fixture）

本仓库自带依赖与浏览器准备（`prepare.mjs`），与 diffe2e 的 `prepare.mjs`（pipeline 依赖 + 外部克隆仓库）相互独立。
