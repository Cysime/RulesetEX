# Cysime's RulesetEXtended

项目网站：https://ruleset.rss.ovh

## 了解这个项目

现在网上已经有大量完善且及时更新的规则集，重复地从零开始做已经没有必要，尤其是在 Surgio/Substore 等优秀的订阅管理项目的帮助下，我们只需要维护自己所需的附加规则，再缝合一份互联网上已有的完善的普适性规则集即可定制成最适合自己的配置文件。这就是本项目的来由。

基于上述理念，本项目仅会包含一些非常个性化的规则，且不能独立使用，必须配合其它完善的、普适的规则集进行缝合使用，并推荐使用 Surgio 进行整合。

本项目的网页前端使用了 surge.qingr.moe 构建的 TS 代码，基于 Sukka/Surge 项目。

## 目录结构

```text
RulesetEX/
├── Rulesets/                  # 手工维护的规则与模块（修改规则只改这里）
│   ├── Modules/
│   │   └── Surge_IPV6.sgmodule
│   └── Snippet/
│       ├── Classic/           # Surge / Clash Classical 规则
│       └── Domainset/         # Surge Domainset 规则（构建时自动生成 Clash 版本）
├── scripts/
│   ├── domainset.ts           # Domainset→Clash 转换、Adobe 瘦身、Rulesets→Artifacts 同步
│   └── sync-external.ts       # 上游外部规则拉取与校验
├── src/                       # 静态展示页前端资源（CSS / JS）
├── build.ts                   # 构建入口：同步产物到 Artifacts/ 并输出 public/
├── Artifacts/                 # 构建期生成的规则产物（已 .gitignore）
└── public/                    # 最终部署的静态站点（已 .gitignore）
```

## 构建与部署

- **完整构建**（拉取外部规则、保留原版 `adobe.conf` 并派生折叠 `*.adobestats.io` 的 `adobe_trim.conf`、生成 `Artifacts/` 与 `public/`）：
  ```bash
  npm run build
  ```
- **仅同步手工规则并构建静态页**（复用本地已有 `Artifacts/External/`）：
  ```bash
  npm run build:local
  ```
- **定时每日更新**：在 Vercel 或 Cloudflare Pages 项目设置中为 `main` 分支创建 Deploy Hook，将其 URL 写入 GitHub 仓库 Secret `DEPLOY_HOOK_URL`。GitHub Actions 会在每日 UTC 02:00（北京时间 10:00）自动触发平台重新构建与部署，仓库历史不再产生自动提交。
