<!-- stack-readme:masthead -->
<div align="center">

<h1>opencode-usage-panel</h1>

<p><strong>在 OpenCode 终端里常驻显示上下文占用、缓存命中与费用，并用 /ctx 展开完整的窗口构成。</strong></p>

<p><a href="#quick-start"><strong>快速开始</strong></a> &nbsp;·&nbsp; <a href="#how-it-looks"><strong>界面</strong></a> &nbsp;·&nbsp; <a href="#details"><strong>口径与限制</strong></a> &nbsp;·&nbsp; <a href="LICENSE"><strong>许可证</strong></a></p>

<!-- stack-readme:metadata -->
<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-eab308?style=flat-square" alt="许可证 · MIT"></a>
  <img src="https://img.shields.io/badge/OpenCode-2.5%2B-3776ab?style=flat-square" alt="OpenCode 2.5+">
  <img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.1.0-16a34a?style=flat-square" alt="版本 · 0.1.0">
</p>

</div>
<!-- stack-readme:masthead:end -->

<a name="how-it-looks"></a>

## 界面

**底栏**：一行看完当前会话的量和上下文压力，费用为 0 时不占位置。

```
16轮/200步 · 38t/s · 输出144.9k · 缓存97.2% · 上下文 53.2%
```

**右侧边栏**（常驻，34 列）：占用百分比和健康状态、近 16 步上下文曲线、按 token 面积切分的占比条。

```
上下文 53.2% · 健康
163.3k / 307.2k tokens

┤163.1k ⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣠⣤⣤⡴⠶⠞⠛⠛
│       ⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣠⠶⠋⠁⠀⠀⠀⠀⠀⠀⠀
│       ⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣀⣤⠶⠛⠋⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
┤147.6k ⣀⣀⣀⣤⣤⣤⣤⣤⠶⠛⠉
近16步 · 高 163.1k 低 147.6k

构成 · 已用 163.3k
██████████████████████████████████
██████████████████████████████████
● Shell 输出 79.4k  49%
● 模型推理   37.3k  23%
● 压缩摘要   21.2k  13%
● 其他       25.4k  16%
剩余 143.9k · 46.8% 可用

缓存命中 97.2% · 读 47.3m
费用 $0.00（未配置价格）
16 轮 · 200 步 · 38 tok/s
```

**`/ctx` 详情面板**：窗口占用与压缩线、增长曲线、整窗面积构成、会话累计。

```
用量详情   esc 关闭
haier-test/DeepSeek-V4-Flash#high
──────────────────────────────────────────────
上下文窗口
已用 163,316 / 307,200  53.2% · 健康
█████████████████████████████████████│░░░░░░░░░░░░░░░
自动压缩线 261.1k · 剩余 143.9k（46.8%）

上下文增长 · 近 16 步
每步 = 该步实际发出的提示词 token
┤163.1k ⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣀⣀⣀⣀⣤⣤⣤⣤⡴⠶⠶⠶⠶⠛⠛⠛⠛⠛
│       ⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣀⣀⣠⣤⣤⡴⠶⠛⠋⠉⠉⠉
┤147.6k ⣀⣀⣀⣀⣀⣀⣀⣤⣤⣤⣤⣤⣤⣤⣤⣤⡴⠶⠶⠶⠶⠛⠛⠛⠋⠉⠁
高 163.1k · 低 147.6k
──────────────────────────────────────────────
窗口构成 · 307.2k tokens
面积 = token 数，灰色为未使用空间
 Shell 输出                       剩余空间
 79.4k 49%                        143.9k · 46.8% 可用
 模型推理        压缩摘要   其他
 37.3k 23%                 18.2k
● Shell 输出 79.4k  ● 模型推理 37.3k  ● 压缩摘要 21.2k  ● 其他 18.2k
● 剩余 143.9k
──────────────────────────────────────────────
本次会话累计
新增输入 1.4m · 输出 144.9k · 推理 209k
缓存读 47.3m · 缓存写 0 · 未命中 5 次
缓存命中 97.2%（最近一次 99.9%）
16 轮 · 200 步 · 37.7 tok/s
费用 $0.00（此模型未配置价格） · 压缩 2 次 · 当前已压缩
说明 · 缓存命中 = 缓存读 / 全部输入
说明 · 速率 = 输出 token / 生成耗时
```

<a name="quick-start"></a>

## 快速开始

1. 把仓库放到一个固定目录，例如 `~/plugins/opencode-usage-panel`：

   ```sh
   git clone https://github.com/hzaeonai/opencode-usage-panel.git ~/plugins/opencode-usage-panel
   ```

2. 在 `~/.config/opencode/cli.json` 的 `plugins` 里加入该目录的绝对路径，
   同时关掉 OpenCode 内置的上下文块和底栏用量，避免重复显示：

   ```json
   {
     "plugins": [
       "/Users/you/plugins/opencode-usage-panel",
       "-opencode.sidebar.context",
       "-opencode.prompt.footer"
     ]
   }
   ```

   路径必须是绝对路径，把 `/Users/you` 换成自己的家目录。

3. 重新打开 OpenCode 并进入任意会话。右侧 34 列出现上下文曲线与构成条，
   底栏出现 `16轮/200步 · 38t/s · 输出144.9k · 缓存97.2% · 上下文 53.2%`。
   首次进入会话要等一次刷新（约 1 秒），之后随消息自动更新。

4. 需要完整构成时输入 `/ctx`；面板打开后按 `Esc` 关闭，`/tokens` 是同一个命令的别名。

**你会得到** · 底栏出现本轮的轮次、速率、输出 token 与上下文占比，右侧边栏出现占用曲线和构成条；输入 `/ctx` 可查看完整构成与会话累计。

## 亮点

- 底栏一行：轮次/步数、速率、输出 token、缓存命中、上下文占比；只有真的产生费用时才显示金额
- 侧栏常驻：占用百分比与健康状态、近 16 步 Braille 折线、2 行高占比条 ＋ 对齐图例
- `/ctx` 详情面板：整窗面积构成（含剩余空间）、上下文增长曲线、会话累计与统计口径说明
- 颜色在每次渲染时从当前主题现取，运行中切换深浅色立即生效；单色阶 ＋ 文字标签，色盲可读
- 数据取自会话 context usage 接口与 session 汇总，不落盘，不保留历史
- 单文件 `tui.tsx`，除宿主自带的 `solid-js` 与 `@opencode/plugin/tui` 外不依赖第三方包

<a name="details"></a>

## 口径与限制

**数据来源**

| 指标 | 来源 |
| --- | --- |
| 窗口占用、分桶构成、增长曲线 | `GET /api/experimental/session/:id/context/usage` |
| 会话累计 token、费用 | `context.data.session.get(sessionID)` |
| 轮次 / 步数 | `context.client.message.list({ sessionID, type })` |
| 速率 | 优先 `completed - created`，回退 `streamed - firstToken`（最近 5 条 assistant） |

- 上下文占用 = `measured + lastOutput + lastReasoning`，与 OpenCode 内置数字一致
- 缓存命中 = 缓存读 / (输入 + 缓存读 + 缓存写)
- 分桶按 token 数降序，侧栏取前三项 + 「其他」；详情面板最多显示四个分块 + 剩余空间

**主题与配色**

- 每次渲染都从当前主题现取颜色，运行中切换深浅色会立即跟上；文字色低于对比度阈值时按背景亮度换成固定墨色
- 构成条是一个蓝色单色阶：浅底 `#3674A5` → `#B3CEE7`，深底 `#C9E2F7` → `#4F86B3`，只靠明度排序，读起来是一根连续占比条
- 颜色不是唯一编码：分段顺序与图例一致，每行都有名称、token、占比

**已知限制**

- 侧栏内容可用宽度约 34 列，分桶较多时请开 `/ctx` 看完整构成
- 窄终端会自动隐藏侧栏，此时只保留底栏
- 依赖 OpenCode 2.x 的实验性 context usage 接口，已在 2.5.1 验证
- 关掉内置 `prompt.footer` 后，OpenCode 自带的 `↓ 1 shell` 指示不再显示
- 费用需要 provider 配置了价格，否则显示「未配置价格」

## 许可证

[MIT](LICENSE)
