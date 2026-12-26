<!-- stack-readme:masthead -->
<div align="center">

<h1>opencode-usage-panel</h1>

<p><strong>在 OpenCode 终端里常驻显示上下文占用、缓存命中与费用，并用 /ctx 展开完整的窗口构成。用 OpenCode Go 时还会按 Go 定价算出费用并显示剩余额度。</strong></p>

<p><a href="#quick-start"><strong>快速开始</strong></a> &nbsp;·&nbsp; <a href="#how-it-looks"><strong>界面</strong></a> &nbsp;·&nbsp; <a href="#cost"><strong>费用与额度</strong></a> &nbsp;·&nbsp; <a href="#details"><strong>口径与限制</strong></a> &nbsp;·&nbsp; <a href="LICENSE"><strong>许可证</strong></a></p>

<!-- stack-readme:metadata -->
<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-eab308?style=flat-square" alt="许可证 · MIT"></a>
  <img src="https://img.shields.io/badge/OpenCode-2.6%2B-3776ab?style=flat-square" alt="OpenCode 2.6+">
  <img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.2.0-16a34a?style=flat-square" alt="版本 · 0.2.0">
</p>

</div>
<!-- stack-readme:masthead:end -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
  <img src="docs/images/hero-light.svg" width="100%" alt="OpenCode 终端窗口：右侧常驻上下文曲线、构成条、费用与 Go 额度，底栏显示轮次、速率、输出 token、缓存命中、$0.727 与上下文占比">
</picture>

<a name="how-it-looks"></a>

## 界面

**底栏**：一行看完当前会话的量和上下文压力；费用为 0 时不占位置。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/footer-dark.svg">
  <img src="docs/images/footer-light.svg" width="100%" alt="底栏状态行：23轮/606步 · 194t/s · 输出237.3k · 缓存96.9% · $0.727 · 上下文56.4%">
</picture>

**右侧边栏**（常驻，34 列）：占用百分比和健康状态、近 16 步上下文曲线、按 token 面积切分的占比条；使用 OpenCode Go 时还有 Go 计价与额度剩余。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sidebar-dark.svg">
  <img src="docs/images/sidebar-light.svg" width="100%" alt="右侧边栏：上下文 56.4% 健康，563.6k / 1m tokens，16 步增长折线，构成条分为 Shell 输出 44%、模型推理 30%、其他 15%、Code Mode 11%，费用 $0.727 Go 计价，Go 额度 5h 剩 92%、周 57%、月 56%">
</picture>

**`/ctx` 详情面板**：窗口占用与压缩线、增长曲线、整窗面积构成、会话累计、OpenCode Go 三档额度的使用与重置时间。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/panel-dark.svg">
  <img src="docs/images/panel-light.svg" width="100%" alt="用量详情面板：opencode-go/deepseek-v4.1-flash，上下文窗口 563,615 / 1,000,000，自动压缩线 850k，增长曲线，窗口构成面积图含剩余空间，费用 $0.727（Go 计价），OpenCode Go 5 小时 剩 92%、本周 57%、本月 56% 及各自重置时间">
</picture>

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
   底栏出现 `23轮/606步 · 194t/s · 输出237.3k · 缓存96.9% · $0.727 · 上下文56.4%`（模型未配价时没有 `$` 段）。
   首次进入会话要等一次刷新（约 1 秒），之后随消息自动更新。

4. 需要完整构成时输入 `/ctx`；面板打开后按 `Esc` 关闭，`/tokens` 是同一个命令的别名。

**你会得到** · 底栏出现本轮的轮次、速率、输出 token 与上下文占比，右侧边栏出现占用曲线和构成条；输入 `/ctx` 可查看完整构成与会话累计。

## 亮点

- 底栏一行：轮次/步数（全会话分页汇总，超过 200 条也不会截断）、速率（与内置消息头同口径）、输出 token、缓存命中、费用、上下文占比；没有费用时费用项不占位
- 侧栏常驻：占用百分比与健康状态、近 16 步 Braille 折线、2 行高占比条 ＋ 对齐图例、Go 计价与 Go 额度剩余
- `/ctx` 详情面板：整窗面积构成（最大块在左、其余在右堆叠，含剩余空间）、上下文增长曲线、会话累计、OpenCode Go 5 小时 / 本周 / 本月额度与重置时间
- 费用跟随当前供应商：OpenCode Go 订阅消息在 OpenCode 里记 0 元，插件按产出该消息的模型单价折算参考费用；自定义模型在 `opencode.json` 配了 `cost` 后自动显示，没配就不显示费用
- 占比自洽：构成分桶是本地 tokenizer 估算，插件按实测上下文占用做归一，面积、百分比与总量一致且合计 100%
- 颜色在每次渲染时从当前主题现取，运行中切换深浅色立即生效；单色阶 ＋ 文字标签，色盲可读
- 数据只读，不落盘，不保留历史；除首次打开会话分页读取一次消息摘要外，只走 context usage 与 usage limits
- 单文件 `tui.tsx`，除宿主自带的 `solid-js` 与 `@opencode/plugin/tui` 外不依赖第三方包

<a name="cost"></a>

## 费用与额度

**OpenCode Go 订阅**

- OpenCode 把 Go 订阅内模型的消息费用记成 0。插件按每条消息实际使用的 Go 模型单价折算参考费用：
  `input × 单价 + (output + reasoning) × 输出单价 + cache.read × 缓存读单价 + cache.write × 缓存写单价`，单位是美元 / 百万 token；
  带上下文分档（`tier`）的模型在超过分档阈值时用高一档单价。侧栏和 `/ctx` 里标成「Go 计价」。
- 这个数字是按标价折算的用量价值，不是你实际付的钱（订阅月费固定）；侧栏和底栏只显示金额，`/ctx` 里注明「（Go 计价）」。
- 额度来自 `GET /api/experimental/usage/limits`：`go.rolling`（5 小时）、`go.weekly`（本周）、`go.monthly`（本月），每档有已用百分比、是否超限和重置时间。
  侧栏用两行显示剩余百分比，`/ctx` 面板显示每档的已用、剩余和本地时间重置时刻。没登录 OpenCode Console 或接口不可用时只隐藏额度，不影响其他内容。
- 会话里混用多个供应商时按每条消息所属模型的单价分别计算，再相加。

**其他供应商与自定义模型**

- 非 OpenCode Go 的模型，如果 OpenCode 已经算出了费用（模型在目录里或配置里带了 `cost`），面板直接显示该费用；**没配置价格就完全不显示费用**，不会出现「$0.00（未配置价格）」，底栏也不占位。
- 自定义模型（例如自己接的 OpenAI 兼容服务）在 `~/.config/opencode/opencode.json` 的对应 provider 下给它加 `cost` 即可，单位是 **美元 / 百万 token**：

```jsonc
{
  "providers": {
    "haier-test": {
      "models": {
        "DeepSeek-V4-Flash": {
          "cost": {
            "input": 0.15,      // 输入单价
            "output": 0.6,      // 输出（含推理）单价
            "cache": {
              "read": 0.003,    // 缓存读单价，可选
              "write": 0         // 缓存写单价，可选
            }
          }
        }
      }
    }
  }
}
```

  上面只是字段格式示例，数字要换成你自己的价目表。`cost` 里 `input` 和 `output` 必填，`cache` 可省略；支持分档时可以写成数组并给每项加 `tier: { type: "context", size: 200000 }`。改完 `/reload` 或重开 OpenCode 生效，面板和底栏会自动开始显示费用，不需要改插件。没有价格表就不要填，费用项保持隐藏。

<a name="details"></a>

## 口径与限制

**数据来源**

| 指标 | 来源 |
| --- | --- |
| 窗口占用、分桶构成、增长曲线 | `GET /api/experimental/session/:id/context/usage` |
| 会话累计 token | `context.data.session.get(sessionID)` |
| 轮次 / 步数、全会话费用（Go 计价 / 自配价格兜底） | `client.message.list` 按 200 条 / 页分页聚合，按会话缓存；首开时读一次，新消息从内存消息窗口增量合并 |
| OpenCode Go 额度（5 小时 / 本周 / 本月） | `GET /api/experimental/usage/limits`（已登录 Console 时返回） |
| 速率 | 当前轮次的 assistant 消息：`Σ(output + reasoning) / Σ(span)`，span 默认 `streamed − firstToken`；缺少 firstToken、推理文本被截断或推算速率 > 3000 tok/s 时用 `streamed − created`，与 2.6 内置消息头部的 `tok/s` 同口径 |

- 上下文占用 = `measured + lastOutput + lastReasoning`，与 OpenCode 内置数字一致
- 缓存命中 = 缓存读 / (输入 + 缓存读 + 缓存写)
- 构成分桶按 token 数降序，侧栏取前三项 + 「其他」，详情面板取前三项 + 「其他」共四块 + 剩余空间；`estimatedTotal`（本地估算）与 `window.measured`（provider 实测）可能相差约一成，展示时把分桶折算到实测占用 `used`，因此面积、token 与百分比共用同一个分母（整数百分比用最大余数法合计 100%）
- 费用按每条 assistant 消息累加：OpenCode 报告的 `cost > 0` 直接用；报告为 0 时用该消息模型的 `cost` 表按 token 折算（Go 订阅与自配价格的兜底），都没有就计 0；只统计已完成的消息
- 当前供应商取自上下文窗口的模型（缺失时回退到最新一条 assistant 消息）；会话换模型后会重新刷新
- 速率是生成速度，不是墙钟速度：只累计首 token 到流结束或回退窗口，不含工具执行和排队；轮次边界与内置一致（遇到 `user` / `synthetic` 或 `idle` 断开）；新一步还在生成时继续显示上一条已完成消息的速率，不闪成空值
- 轮次/步数与费用来自一次分页聚合缓存（最多保留 8 个会话）；会话回退（throughSeq 变小）时重建；请求失败时退回内存窗口估算，15 秒后重试
- 刷新节流：数据变化时最多每 750ms 刷新一次，流式事件合并为 150ms 的防抖；轮询间隔 1.2s

**主题与配色**

- 每次渲染都从当前主题现取颜色，运行中切换深浅色会立即跟上；文字色低于对比度阈值时按背景亮度换成固定墨色
- 构成条是一个蓝色单色阶：浅底 `#3674A5` → `#B3CEE7`，深底 `#C9E2F7` → `#4F86B3`，只靠明度排序，读起来是一根连续占比条
- 颜色不是唯一编码：分段顺序与图例一致，每行都有名称、token、占比

**已知限制**

- 侧栏内容可用宽度约 34 列，分桶较多时请开 `/ctx` 看完整构成
- 窄终端会自动隐藏侧栏，此时只保留底栏
- 依赖 OpenCode 2.6 的 context usage / usage limits 实验性接口与消息分页接口，已在 2.6.7 验证（2.5.1 可运行，速率与内置差异随版本略有不同）
- 关掉内置 `prompt.footer` 后，OpenCode 自带的 `↓ 1 shell` 指示不再显示
- 非 Go 且模型没有配置 `cost` 时不显示费用；此时底栏、侧栏、`/ctx` 都没有费用项
- OpenCode Go 费用是按模型单价折算的参考值，不等于订阅账单；月度订阅费本身不在面板里
- Go 额度只展示 5 小时 / 本周 / 本月三档，暂不展示 Console workspace 的 budgets
- 未登录 OpenCode Console 或额度接口失败时，只显示 Go 计价金额，不显示额度行
- 首次在某个会话打开面板/状态行时，会用分页请求读取一次该会话的已完成消息（仅用于统计），超长会话首刷会多花一次短暂时间；同一 TUI 进程内再次切回不会重复读取
- 终端较矮时（约 40 行及以下）`/ctx` 面板底部会被宿主裁剪，完整面板建议 50 行以上终端高度
- OpenCode 内置的 `debug.turn_tokens: "verbose"` 在浅色主题下会把 `tool-call` 行渲染成终端默认前景色（上游 bug，几乎看不清）；建议设为 `true`，展开的每步表格仍保留，并改用主题的 muted 颜色

## 许可证

[MIT](LICENSE)
