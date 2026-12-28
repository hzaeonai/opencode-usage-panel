<!-- stack-readme:masthead -->
<div align="center">

<h1>opencode-usage-panel</h1>

<p><strong>在 OpenCode 终端里常驻显示上下文占用、缓存命中与费用，并用 /ctx 展开完整的窗口构成。用 OpenCode Go 时展示官方额度进度，不估算费用。</strong></p>

<p><a href="#quick-start"><strong>快速开始</strong></a> &nbsp;·&nbsp; <a href="#how-it-looks"><strong>界面</strong></a> &nbsp;·&nbsp; <a href="#cost"><strong>费用与额度</strong></a> &nbsp;·&nbsp; <a href="#details"><strong>口径与限制</strong></a> &nbsp;·&nbsp; <a href="#compatibility"><strong>升级兼容</strong></a> &nbsp;·&nbsp; <a href="LICENSE"><strong>许可证</strong></a></p>

<!-- stack-readme:metadata -->
<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-eab308?style=flat-square" alt="许可证 · MIT"></a>
  <img src="https://img.shields.io/badge/OpenCode-2.6.7-3776ab?style=flat-square" alt="OpenCode 2.6.7">
  <img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.3.8-16a34a?style=flat-square" alt="版本 · 0.3.8">
</p>

</div>
<!-- stack-readme:masthead:end -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
  <img src="docs/images/hero-light.svg" width="100%" alt="OpenCode 终端窗口：右侧常驻上下文曲线、构成条与 Go 官方额度进度，底栏显示轮次、速率、输出 token、缓存命中与上下文占比">
</picture>

<a name="how-it-looks"></a>

## 界面

**底栏**：一行看完当前会话的量和上下文压力；费用为 0 时不占位置。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/footer-dark.svg">
  <img src="docs/images/footer-light.svg" width="100%" alt="底栏状态行：23轮/606步 · 194t/s · 输出237.3k · 缓存96.9% · 上下文56.4%">
</picture>

**右侧边栏**（常驻，34 列）：只放核心信息——占用百分比与健康状态、近 16 步上下文曲线、单行占比条（`▂` 下四分之一块）和四项短图例（Shell / 推理 / 其他 / Code）；使用 OpenCode Go 时再加三条官方额度进度条（仍为 16 格等长的 `━` 细线，垂直居中；`/ctx` 里同样 16 格）。缓存明细、费用、轮次速率、剩余 token 等在底栏和 `/ctx` 里，侧栏只占约 15 行（Go）/ 11 行（非 Go），不挤占其他插件。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sidebar-dark.svg">
  <img src="docs/images/sidebar-light.svg" width="100%" alt="右侧边栏：上下文 56.4% 健康，563.6k / 1m tokens，16 步增长折线，单行构成条分为 Shell 44%、推理 30%、其他 15%、Code 11%，Go 官方额度进度 5h 11%、周 44%、月 45%">
</picture>

**`/ctx` 详情面板**：细线窗口占用条与压缩线标记、增长曲线、整窗面积构成（宽面板下左边 treemap、右边对齐的构成清单；窄面板退回 treemap + 图例）、会话累计、OpenCode Go 官方三档额度进度与重置时间。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/panel-dark.svg">
  <img src="docs/images/panel-light.svg" width="100%" alt="用量详情面板：opencode-go/deepseek-v4.1-flash，细线占用条 563,615 / 1,000,000，增长曲线，左侧窗口构成面积图含剩余空间、右侧构成清单列出 Shell 输出 44%、模型推理 30%、其他 15%、Code Mode 11%、剩余 44%，OpenCode Go 官方额度 5 小时已用 11%、本周 44%、本月 45% 及各自重置时间">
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
   底栏出现 `23轮/606步 · 194t/s · 输出237.3k · 缓存96.9% · 上下文56.4%`（非 Go 且配置了价格时才多一段 `$` 费用；OpenCode Go 不显示费用）。
   首次进入会话要等一次刷新（约 1 秒），之后随消息自动更新。

4. 需要完整构成时输入 `/ctx`；面板打开后按 `Esc` 关闭，`/tokens` 是同一个命令的别名。

**你会得到** · 底栏出现本轮的轮次、速率、输出 token 与上下文占比，右侧边栏出现占用曲线和构成条；输入 `/ctx` 可查看完整构成与会话累计。

## 亮点

- 底栏一行：轮次/步数（分页可用时全会话汇总，每页 200 条、每类最多 40 页，超过 200 条也不会被单页截断；分页缺失时退回内存窗口估算）、速率（与内置消息头同口径）、输出 token、缓存命中、费用、上下文占比；没有费用时费用项不占位
- 侧栏只保留核心：占用与健康状态、近 16 步折线、单行占比条（`▂` 下四分之一块）＋ 四项短图例（`● Shell 42%` 两列两行）、Go 官方 5h / 周 / 月 `━` 细线额度进度；其余明细交给底栏和 `/ctx`，不挤占 MCP / 插件列表
- `/ctx` 详情面板：占用条与额度条统一用居中细线 `━`；宽面板下 9 行高的整窗构成图（最大块在左、其余在右堆叠，含剩余空间）右侧并排对齐的构成清单（名称 / token / 占比 / 剩余），窄面板退回构成图 + 图例；增长曲线、会话累计、Go 三档额度进度与重置时间
- 费用只给非 Go 供应商：OpenCode Go 会话不显示、不估算费用；其他模型只有在 `opencode.json` 配了 `cost`（或内置目录已带价格）时才显示，没配就不出现费用项
- 占比自洽：构成分桶是本地 tokenizer 估算，插件按实测上下文占用做归一，面积、百分比与总量一致且合计 100%
- 颜色在每次渲染时从当前主题现取，正常宿主下运行中切换深浅色立即生效；暖色顺序色阶（梅紫→陶土→琥珀→沙金）＋ 文字标签，色盲可读
- 数据只读，不落盘，不保留历史；只读取宿主内存数据并调用兼容层解析的上述客户端接口，首次打开会话时分页读取一次消息摘要用于统计
- 核心界面在 `tui.tsx`、宿主适配在 `compat.ts`；运行时除宿主自带的 `solid-js` 与 `@opencode/plugin/tui` 外不依赖第三方包。测试用的 TypeScript 与 `@types/node` 仅作开发依赖

<a name="cost"></a>

## 费用与额度

**OpenCode Go 官方额度**

- OpenCode Go 是订阅套餐，插件**不显示也不折算费用**，只展示 Console 返回的官方额度进度。
- 额度来自 `GET /api/experimental/usage/limits`：`go.rolling`（5 小时）、`go.weekly`（本周）、`go.monthly`（本月），每档有官方已用百分比 `percent`、是否超限 `limited` 和重置时间 `resetsAt`。
- 侧栏用三条进度条显示已用百分比，`/ctx` 面板用同样三条进度条并列出 `已用 x% · 剩 y% · 重置时刻`；重置时间按本地时区显示。`limited=true`（已用尽）时进度条变为主题红色。
- 没登录 OpenCode Console 或接口不可用时，只隐藏额度块，不影响其他内容。

**其他供应商与自定义模型**

- 非 OpenCode Go 的模型，如果 OpenCode 已经算出了费用（模型在目录里或配置里带了 `cost`），面板和底栏直接显示该费用；**没配置价格就完全不显示费用**，不会出现「$0.00（未配置价格）」，底栏也不占位。
- OpenCode Go 的消息不计入费用；即使会话混用过其他供应商，只要当前模型是 OpenCode Go，也不显示费用。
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
| 窗口占用、分桶构成、增长曲线 | `client.experimental.session.contextUsage`（回退探测 `client.session.contextUsage`），对应当前宿主的实验 context usage 接口 |
| 会话累计 token | `context.data.session.get(sessionID)` |
| 轮次 / 步数、非 Go 会话费用 | `client.message.list`（回退探测 `client.session.message.list`）按 200 条 / 页、每类最多 40 页分页聚合，按会话缓存；首开时读一次，新消息从内存消息窗口增量合并 |
| OpenCode Go 官方额度进度（5 小时 / 本周 / 本月） | `client.experimental.usage.limits`（旧别名 `client.usage.limits`）的 `go` 字段，对应当前宿主的实验额度接口（已登录 Console 时返回） |
| 速率 | 当前轮次的 assistant 消息：`Σ(output + reasoning) / Σ(span)`，span 默认 `streamed − firstToken`；缺少 firstToken、推理文本被截断或推算速率 > 3000 tok/s 时用 `streamed − created`，与 2.6 内置消息头部的 `tok/s` 同口径 |

- 上下文占用 = `measured + lastOutput + lastReasoning`，与 OpenCode 内置数字一致
- 缓存命中 = 缓存读 / (输入 + 缓存读 + 缓存写)
- 构成分桶按 token 数降序，侧栏取前三项 + 「其他」，详情面板取前三项 + 「其他」共四块 + 剩余空间；`estimatedTotal`（本地估算）与 `window.measured`（provider 实测）可能相差约一成，展示时把分桶折算到实测占用 `used`，因此面积、token 与百分比共用同一个分母（整数百分比用最大余数法合计 100%）
- 费用只统计非 Go 的已完成 assistant 消息：OpenCode 报告的 `cost > 0` 直接用；报告为 0 时用该消息模型的 `cost` 表按 token 兜底；OpenCode Go 的消息一律计 0 且当前模型为 Go 时隐藏费用
- 额度进度直接用接口返回的官方 `percent`（已用百分比）画进度条：统一用居中的 box-drawing 重线 `━`（已用 = 主题首色，轨道 = 主题边框色），单行 16 格、全部等长等粗，垂直居中，上下行不会粘连成阶梯；`已用 = round(percent)`，填充格数 `round(已用% × 16)`，非零至少 1 格；`limited=true` 时显示「已用尽」并用主题红色
- 当前供应商取自上下文窗口的模型（缺失时回退到最新一条 assistant 消息）；会话换模型后会重新刷新
- 速率是生成速度，不是墙钟速度：只累计首 token 到流结束或回退窗口，不含工具执行和排队；轮次边界与内置一致（遇到 `user` / `synthetic` 或 `idle` 断开）；新一步还在生成时继续显示上一条已完成消息的速率，不闪成空值
- 轮次/步数与费用来自一次分页聚合缓存（最多保留 8 个会话）；会话回退（throughSeq 变小）时重建；请求失败时退回内存窗口估算，15 秒后重试
- 刷新节流：数据变化时最多每 750ms 刷新一次，流式事件合并为 150ms 的防抖；轮询间隔 1.2s

**主题与配色**

- 每次渲染都从当前主题现取颜色，运行中切换深浅色会立即跟上；文字色低于对比度阈值时按背景亮度换成固定墨色
- 构成条是一组暖色顺序色阶（按占比从大到小：梅紫 → 陶土 → 琥珀 → 沙金）：
  浅底 `#7D3C5A` `#B65B3B` `#C9872A` `#D9B36C`，深底 `#F1C97A` `#E3A458` `#D5856A` `#B2657C`
- 这条色阶明度单调递增/递减，在红绿色盲、蓝黄色盲模拟下相邻色仍可区分（最小 Lab ΔE ≥ 14 浅底 / ≥ 10 深底）；折线、占用条、额度进度条统一用色阶首色，窗口占用条不再混用健康状态色
- 颜色不是唯一编码：分段顺序与图例一致，每行都有名称、token、占比

**已知限制**

- 侧栏固定约 34 列并只展示核心指标：单行占比条用 `▂` 下四分之一块（比额度细线更醒目，上下仍留 3/4 行空隙）和短图例（Shell / 推理 / 其他 / Code）加百分比，完整分桶名称、token 数和剩余 token 看 `/ctx`；额度进度条保持 16 格 `━` 细线、垂直居中，不会出现长短或粗细不一
- 窄终端会自动隐藏侧栏，此时只保留底栏
- 依赖 OpenCode 2.6 的 context usage / usage limits 实验性接口与消息分页接口，当前仅在 2.6.7 实测验证；2.5.1 已升级，不再作为支持版本
- OpenCode 后续次版本若移除/改名这些接口，不再表现为整个 TUI 插件加载失败：`compat.ts` 优先解析当前实验路径，再回退旧别名或防御性候选路径，并在调用时保留 SDK 方法所属对象。底栏、侧栏、详情面板、`/ctx` 命令与 `data.listen` 独立注册，失效只关闭对应能力：缺 `ui.panel` 或 `keymap.layer` 只让 `/ctx` 不可用，底栏与侧栏仍由 1.2s 轮询独立刷新；缺 `data.listen` 只关闭事件触发，轮询继续工作；缺额度接口只隐藏 Go 额度块；消息分页不可用时轮次/步数与非 Go 费用退回当前内存消息窗口估算；context usage 主备路径都不可用时底栏/侧栏隐藏，`/ctx` 显示“用量面板已暂停”的说明。只有连 `ui.slot` 都不存在时才整体停用本插件并写一条日志
- 可选 `usePlugin` 主题钩子同样按命名空间读取，缺失时退回启动时的主题快照，不影响指标渲染。清理句柄同时兼容函数、`{ dispose }`、`{ unsubscribe }`、`{ close }`，单个清理抛错会被隔离，不阻断其余清理
- 关掉内置 `prompt.footer` 后，OpenCode 自带的 `↓ 1 shell` 指示不再显示
- 非 Go 且模型没有配置 `cost` 时不显示费用；此时底栏、侧栏、`/ctx` 都没有费用项
- OpenCode Go 不显示费用（不按单价折算），只展示官方额度进度；订阅月费本身不在面板里
- Go 额度只展示 5 小时 / 本周 / 本月三档，暂不展示 Console workspace 的 budgets
- 未登录 OpenCode Console 或额度接口失败时，只隐藏 Go 额度块，不影响其他指标
- 首次在某个会话打开面板/状态行时，会用分页请求读取一次该会话的已完成消息（仅用于统计），超长会话首刷会多花一次短暂时间；同一 TUI 进程内再次切回不会重复读取
- 终端较矮时（约 40 行及以下）`/ctx` 面板底部会被宿主裁剪，完整面板建议 50 行以上终端高度
- OpenCode 内置的 `debug.turn_tokens: "verbose"` 在浅色主题下会把 `tool-call` 行渲染成终端默认前景色（上游 bug，几乎看不清）；建议设为 `true`，展开的每步表格仍保留，并改用主题的 muted 颜色

<a name="compatibility"></a>

## 升级兼容策略与自检

- **已验证宿主**：OpenCode 2.6.7；`peerDependencies` 未声明（以 `cli.json` 本地路径或目录方式加载）。当前已在真实 TUI（200×55 终端）验证右侧栏、底栏、`/ctx` 详情与 `Esc` 关闭，以及 OpenCode Go 三档额度。徽章 `2.6.7` 只表示已实测版本，不表示已逐一验证其他 2.x 次版本。
- **接口解析顺序**：当前主路径是 `client.experimental.session.contextUsage`、`client.experimental.usage.limits` 与 `client.message.list`。上游类型已把 `client.usage.limits` 标为废弃并指向 `client.experimental.usage.limits`，因此额度优先新路径并保留旧别名回退；另外防御性探测 `client.session.contextUsage` 与 `client.session.message.list` 两个 2.6.7 类型未承诺的候选落点，不把它们当作现行官方接口。`compat.ts` 调用 SDK 方法时保留原对象接收者（`this`），并兼容方法挂在函数对象上的宿主代理；探测或调用抛错时按不可用处理。
- **本地自检**：`npm test`（等价于 `npm run check`）共 14 项，先用 TypeScript 转译真实 `tui.tsx`，再用轻量宿主桩验证当前宿主渲染、废弃 alias 回退、缺失 slot/keymap/listener/panel/message/context-usage 时的降级、轮询刷新与清理句柄；`compat.ts` 另有纯函数单测。这是加载与降级回归测试，不能代替升级后的真实终端验收：以后仍应在真实 TUI 打开一次侧栏、底栏和 `/ctx`，并检查日志无 `[opencode-usage-panel]` 告警。
- **打包**：`compat.ts` 已加入 `package.json#files`，以目录或包方式分发时不会漏文件；`package-lock.json` 固定测试依赖，运行时无需额外安装第三方包。

## 许可证

[MIT](LICENSE)
