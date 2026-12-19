# GitHub Pages 部署与核对

[在线试玩](https://lv5accelerator-xy.github.io/xian-emperor-simulator/) 直接由 GitHub Pages 从 `main` 的仓库根目录发布，不需要构建。现有设置为 **Deploy from a branch → main → /(root)**；日常维护不用重新设置 Pages，也不要在 GitHub 网页上全选上传本地目录。

## 合并前

1. 在开发分支调整需要的文件，按[维护说明](../CONTRIBUTING.md)运行检查并开 PR。保持 `index.html`、`styles.css`、`src/`、`assets/` 与 `.nojekyll` 在原路径。线上版本仍来自 `main`。
2. 如果是正式发新版本，用下列命令预览；产品版本以 `src/data.js` 为准。审查预览后再执行实际版本更新，核对页面、缓存参数、README 和版本记录的变更。**仅修改文档或忽略规则不必升版本。**

```text
node scripts/bump-version.cjs <新版本> --notes-file <说明文件> --dry-run
node scripts/check.cjs
node scripts/check-doc-links.cjs
```

3. 等 PR 的 [Release check](../.github/workflows/release-check.yml)结果；合并和上线由负责人决定。历史 ZIP 继续留在 `history/`，不随日常维护迁移或删除。详见[历史包迁移与版本管理](RELEASE_MIGRATION.md)。

## 合并后

看仓库 Actions 的 Pages 部署是否完成，再打开试玩页确认页脚版本和菜单可用。若仍显示旧版本，先等待部署完成，再强制刷新；若按钮或样式异常，检查刚改动的静态资源路径和浏览器控制台。不要为了刷新版本清除站点数据：玩家进度在浏览器里，换设备或浏览器前可用游戏的「导出」保存 JSON。
