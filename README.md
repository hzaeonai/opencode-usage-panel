# opencode-usage-panel

OpenCode 终端 TUI 的用量面板插件：右侧常驻上下文图表、底部状态行、`/ctx` 详情面板。

> 不依赖第三方包，单文件 `tui.tsx`，通过 OpenCode V2 的 TUI 插件 API 加载。

## 功能

**右侧边栏（常驻，`sidebar.content` 顶部）**

```
用量 68.4% · 健康
210.1k / 307.2k tokens
███████████░░░░░░░
▁▂▂▃▄▄▅▅▆▇██ 近12步
缓存 97.3% · $0.00 · 20 tok/s
轮次 4 轮 · 123 步
构成
Shell  ████████ 104.2k
推理   ██████ 45.5k
文件   ███ 23.7k
Code   ███ 21.9k
其余   18.5k · 余量 97.1k
```

- 上下文占用用进度条 + 百分比 + 健康状态（健康 / 注意 / 接近压缩 / 已过压缩线）
- 迷你折线（sparkline）显示最近 12 步的上下文增长
- 上下文构成按 token 分桶排序，条形图 + 数值
- 缓存命中、费用、生成速率、轮次/步数

**底部状态行（`prompt.footer.status`）**

```
4轮/123步 · 20t/s · 出40.8k · 缓存97.3% · $0 · ctx 68.4%
```

顺序固定：轮次/步数 → 速率 → 输出 token → 缓存命中 → 费用 → 上下文占比。

**`/ctx` 详情面板（右侧 `session.panel`）**

- 模型、上下文 used/limit、压缩线位置（进度条上的 `│` 标记）、余量、还能容纳几步
- 近 12 步折线
- 上下文构成：每个分桶的条形、token、占比，以及剩余空间
- 会话累计：新增输入 / 输出 / 推理 / 缓存读 / 缓存写 / 未命中次数 / 命中率（含最近一次）
- 轮次、步数、速率、费用、压缩次数

别名 `/tokens`，也可 `Ctrl+P` 搜「用量详情」。

## 安装

`~/.config/opencode/cli.json`：

```json
{
  "plugins": [
    "/Users/whizzy/Documents/workspace/code/_vibecoding/opencode-usage-panel",
    "-opencode.sidebar.context",
    "-opencode.prompt.footer"
  ]
}
```

- 第一项直接指向本仓库目录：改完保存即生效，不需要复制文件。
- 后两项关闭内置的侧栏 Context 块和底部上下文数字，避免与插件重复展示。
  想让内置信息回来，删掉对应的 `-` 行即可。
- 也可以用相对路径 `./plugins/usage-panel`（相对 `~/.config/opencode/`），
  但要自己把 `tui.tsx` 复制过去；**不要同时存在两份**，否则状态行会出现两次。

## 数据来源

| 数据 | 来源 |
| --- | --- |
| 上下文窗口、压缩线、构成分桶、每步 prompt | `GET /api/experimental/session/:id/context/usage`（`client.experimental.session.contextUsage`） |
| 会话累计 tokens、费用 | `context.data.session.get(sessionID)` |
| 轮次 / 步数 | `client.message.list({ sessionID, type: "user" \| "assistant", limit: 200 })` |
| 速率 | 最近最多 5 条 assistant 消息的 `output / (completed - created)` |

上下文占用量 = `window.measured + window.lastOutput + window.lastReasoning`，
与 OpenCode 内置侧栏的 `149,563 tokens / 49% used` 口径一致（已核对）。

## 刷新

- 每 1.2 秒轮询一次，仅在会话 token 数、更新时间、idle 状态变化时重新请求。
- 监听 `message.updated`、`message.part.updated`、`session.execution.succeeded`、`session.idle`。
- 切换会话或新建会话后自动跟随当前路由。

## 主题

图表颜色取 `theme.categorical` 色板，按**背景亮度**选择 400（浅底）或 300（深底），
不依赖 `themeMode`，因此自定义主题或深浅切换都能保持对比度。正文用
`theme.text.base / muted / faint`，警告状态用 `theme.hue.green/yellow/red`。

## 已知限制

- `context/usage` 是 experimental 接口，OpenCode 升级后可能改名或改结构；失效时插件静默隐藏，不影响会话。
- 单次请求超过 200 条用户消息时，轮次/步数按 200 计数（不会显示 `200+`）。
- 费用依赖 provider 的价格表；`haier-test` 未配置价格，所以恒为 `$0.00`（面板标注"未配置价格"）。
- 侧栏宽度由终端决定，窄终端（`session.sidebar` 自动隐藏）下只看底部状态行。
- 侧栏内容过长时由宿主裁剪，不做滚动。

## 开发

```sh
# 编辑
$EDITOR tui.tsx

# 生效：保存后由 OpenCode 热重载；必要时在 TUI 里执行 /reload 或重开终端
```

调试技巧：`context.ui.toast.show({ message })` 打印瞬时信息；
`/ctx` 面板本身可以作为快照对照。

## 许可证

MIT
