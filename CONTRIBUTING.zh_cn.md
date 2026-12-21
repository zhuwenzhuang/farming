# 贡献指南

> English version: [CONTRIBUTING.md](./CONTRIBUTING.md)

感谢你帮助改进 Farming。

## 开发环境

```bash
npm install
npm start
```

源码启动会在每次前端构建后恢复固定版本的 Browser Runtime。首次准备前，请安装
`backend/data/agent-browser-source.json` 中固定的 Rust 工具链；原生构建还需要网络访问。
若已有经过验证的原生构建输出，可将 `FARMING_AGENT_BROWSER_ARTIFACTS` 设置为制品根目录。
后续启动复用 `node_modules/.cache/farming/agent-browser` 中的已验证缓存。

拉取新代码后，运行以下命令即可自动补齐缺失的依赖、同步版本，再停止当前用户的
所有 Farming 进程，重新构建并启动本地 Server。若依赖同步失败，命令会在停服前退出。

```bash
npm restart
```

仅在可信本地开发环境中，可以关闭 token 校验：

```bash
npm run start:no-auth
```

## 提交 PR 前

根据改动范围运行对应检查：

```bash
npm test
npm run typecheck
npm run lint
```

如果改动影响浏览器界面或交互，也运行：

```bash
npm run test:e2e:playwright
```

同时请实际打开产品走一遍受影响流程，确认使用效果。涉及可见界面或交互变化时，建议在 PR 中附上截图或短视频。

如果改动影响产品截图或产品文档，也运行：

```bash
npm run docs:product:screenshots
```

## 重构

重构应保持行为、精确所有权和有界失败／恢复语义，除非另有明确范围的产品变更。
每个切片保留一条正式执行路径，并移除被替代的实现。审查总复杂度和状态归属，而不只看
拆分后文件大小；不能为了移动代码而削弱行为测试。物理拆分应沿已有组件或纯函数边界，
不增加新的可变状态。

## 文档同步

请按受影响的读者更新权威文档：

- 产品入口：`README.md` 和 `README.zh_cn.md`
- 用户文档：`docs-site/` 下对应的中英文页面
- 仓库文档入口：`docs/README.md` 与 `docs/README.zh_cn.md`
- 产品入口页：`docs/products/*/README.md`
- 长期架构与验证契约：`docs/development/`
- Agent 工程规则：`AGENTS.md` 和 `AGENTS.zh_cn.md`

除非理解产品、完成安装或选择下一份文档确实需要，否则不要把实现细节写进 README。

不要把公开聊天记录或临时调试记录加入仓库。

## 发布卫生

不要提交 release binary、内部机器地址、个人机器路径、token、真实 `.env` 文件，或包含隐私信息的截图。

产品截图应使用示例主机名、匿名路径，或者在内容适合公开时使用 Farming 仓库本身。
