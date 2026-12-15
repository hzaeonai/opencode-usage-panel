import { createSignal, onCleanup } from "solid-js"

/**
 * OpenCode TUI usage panel.
 *
 * - prompt footer: rounds/steps · speed · output tokens · cache hit · cost · context %
 * - sidebar (prepended): compact context chart, cache, cost, composition
 * - /ctx: right-side detail panel with the full usage breakdown
 *
 * Sources
 * - context window + composition: GET /api/experimental/session/:id/context/usage
 *   via context.client.experimental.session.contextUsage({ sessionID })
 * - session totals (tokens, cost): context.data.session.get(sessionID)
 * - rounds/steps: context.client.message.list({ sessionID, type: "user" | "assistant", limit })
 */

type Bucket = { id: string; tokens: number; count: number }

type UsagePayload = {
  window?: {
    measured: number
    limit: number
    compactionTrigger?: number
    reserve?: number
    lastOutput?: number
    lastReasoning?: number
    model?: { id: string; providerID: string; variant?: string }
  }
  cache?: {
    last: { input: number; cacheRead: number; cacheWrite: number }
    session: { input: number; cacheRead: number; cacheWrite: number }
    misses?: number
  }
  compacted?: boolean
  compactionCount?: number
  buckets?: Bucket[]
  steps?: Array<{ prompt: number }>
}

type Snapshot = {
  sessionID: string
  model?: string
  used: number
  limit: number
  pct: number
  trigger?: number
  compacted: boolean
  compactionCount: number
  cacheLastPct?: number
  cacheSessionPct?: number
  cacheRead: number
  cacheWrite: number
  newInput: number
  misses: number
  output: number
  reasoning: number
  rounds: number
  steps: number
  cost: number
  hasPricing: boolean
  tps?: number
  buckets: Bucket[]
  spark: number[]
  capacity?: number
}

const BUCKET_LABELS: Record<string, string> = {
  baseline: "系统",
  cm_catalog: "工具",
  skills: "技能",
  agents_global: "规则",
  files: "文件",
  shell: "Shell",
  codemode: "Code",
  reasoning: "推理",
  chat: "对话",
  media: "附件",
}

const compact = (value: number) => {
  if (!Number.isFinite(value)) return "0"
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`
  return String(Math.round(value))
}

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0)

const formatPercent = (value?: number) => {
  if (value === undefined || !Number.isFinite(value)) return "—"
  if (value >= 99.95) return "100%"
  if (value >= 1) return `${value.toFixed(1)}%`
  return `${value.toFixed(2)}%`
}

const formatCost = (value: number) => {
  if (value <= 0) return "$0.00"
  if (value >= 1) return `$${value.toFixed(2)}`
  if (value >= 0.01) return `$${value.toFixed(3)}`
  return `$${value.toFixed(4)}`
}

// CJK glyphs occupy two terminal columns; pad by display width so columns stay aligned.
const charWidth = (text: string) => {
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const wide =
      code >= 0x1100 &&
      (code <= 0x115f ||
        (code >= 0x2e80 && code <= 0xa4cf) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe30 && code <= 0xfe4f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6))
    width += wide ? 2 : 1
  }
  return width
}

const padLabel = (text: string, width: number) => text + " ".repeat(Math.max(0, width - charWidth(text)))

const fillBar = (value: number, max: number, width: number) => {
  const filled = Math.max(0, Math.min(width, Math.round(ratio(value, max) * width)))
  return { filled, head: "█".repeat(filled), tail: "░".repeat(Math.max(0, width - filled)) }
}

const sparkline = (values: number[]) => {
  if (values.length === 0) return ""
  const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"]
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min
  return values
    .map((value) => {
      if (span <= 0) return blocks[3]
      const index = Math.min(blocks.length - 1, Math.max(0, Math.round(((value - min) / span) * (blocks.length - 1))))
      return blocks[index]
    })
    .join("")
}

const routeSessionID = (context: any): string | undefined => {
  try {
    const route = context.ui?.router?.current?.()
    return route?.type === "session" && typeof route.sessionID === "string" ? route.sessionID : undefined
  } catch {
    return undefined
  }
}

const countMessages = async (context: any, sessionID: string, type: "user" | "assistant") => {
  try {
    const result = await context.client?.message?.list?.({ sessionID, type, limit: 200 })
    const data = result?.data ?? result
    return Array.isArray(data) ? data.length : 0
  } catch {
    return 0
  }
}

const buildSnapshot = (
  sessionID: string,
  payload: UsagePayload,
  totals: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number },
  cost: number,
  counts: { rounds: number; steps: number },
  recent: any[],
): Snapshot => {
  const window = payload.window
  const used = (window?.measured ?? 0) + (window?.lastOutput ?? 0) + (window?.lastReasoning ?? 0)
  const limit = window?.limit ?? 0
  const steps = payload.steps ?? []
  const cache = payload.cache

  const span = (message: any) => {
    const time = message?.time ?? {}
    if (Number.isFinite(time.created) && Number.isFinite(time.completed) && time.completed > time.created) {
      return time.completed - time.created
    }
    if (Number.isFinite(time.firstToken) && Number.isFinite(time.streamed) && time.streamed > time.firstToken) {
      return time.streamed - time.firstToken
    }
    return undefined
  }
  const timed = recent
    .filter((message: any) => message?.type === "assistant" && Number.isFinite(message?.tokens?.output) && message.tokens.output > 0)
    .map((message: any) => ({ output: message.tokens.output as number, ms: span(message) }))
    .filter((entry: any) => entry.ms !== undefined)
    .slice(0, 5)
  const timedOutput = timed.reduce((sum: number, entry: any) => sum + entry.output, 0)
  const timedMs = timed.reduce((sum: number, entry: any) => sum + entry.ms, 0)
  const tps = timed.length > 0 && timedMs > 0 ? (timedOutput / timedMs) * 1000 : undefined

  const prompts = steps.map((step) => Math.max(0, step.prompt ?? 0)).filter((value) => value > 0)
  const avgPrompt = prompts.length > 0 ? prompts.reduce((sum, value) => sum + value, 0) / prompts.length : 0
  const remaining = Math.max(0, limit - used - (window?.reserve ?? 0))
  const capacity = avgPrompt > 0 && remaining > 0 ? Math.floor(remaining / avgPrompt) : undefined

  return {
    sessionID,
    model: window?.model
      ? `${window.model.providerID}/${window.model.id}${window.model.variant ? `#${window.model.variant}` : ""}`
      : undefined,
    used,
    limit,
    pct: ratio(used, limit) * 100,
    trigger: window?.compactionTrigger,
    compacted: payload.compacted === true,
    compactionCount: payload.compactionCount ?? 0,
    cacheLastPct: cache ? ratio(cache.last.cacheRead, cache.last.input + cache.last.cacheRead + cache.last.cacheWrite) * 100 : undefined,
    cacheSessionPct: ratio(totals.cacheRead, totals.input + totals.cacheRead + totals.cacheWrite) * 100,
    cacheRead: totals.cacheRead,
    cacheWrite: totals.cacheWrite,
    newInput: totals.input,
    misses: cache?.misses ?? 0,
    output: totals.output,
    reasoning: totals.reasoning,
    rounds: counts.rounds,
    steps: counts.steps || steps.length,
    cost,
    hasPricing: cost > 0,
    tps,
    buckets: (payload.buckets ?? []).filter((bucket) => bucket.tokens > 0),
    spark: prompts.slice(-12),
    capacity,
  }
}

export default {
  id: "usage-panel",
  setup(context: any) {
    const [snapshot, setSnapshot] = createSignal<Snapshot | undefined>()
    let lastKey = ""
    let inFlight = false
    let disposed = false

    const theme = context.theme ?? {}
    // Pick chart shades from the actual background luminance, not the theme mode flag,
    // so custom/derived themes stay readable either way.
    const background = theme.background?.base?.buffer
    const luminance = background ? (0.2126 * background[0] + 0.7152 * background[1] + 0.0722 * background[2]) / 255 : 0.5
    const mode = luminance < 0.5 ? "300" : "400"
    const palette = (index: number) => {
      const families = theme.categorical ?? []
      if (families.length === 0) return theme.text?.base
      const family = families[index % families.length]
      return family?.[mode] ?? family?.["400"] ?? theme.text?.base
    }
    const hue = (name: string) => theme.hue?.[name]?.[mode] ?? theme.hue?.[name]?.["400"] ?? theme.text?.base
    const base = theme.text?.base
    const muted = theme.text?.muted
    const faint = theme.text?.faint
    const rule = theme.background?.raised?.high ?? theme.border?.base

    const health = (data: Snapshot) => {
      if (data.trigger && data.used >= data.trigger) return { label: "已过压缩线", fg: hue("red") }
      if (data.pct >= 85) return { label: "接近压缩", fg: hue("yellow") }
      if (data.pct >= 70) return { label: "注意", fg: hue("yellow") }
      return { label: "健康", fg: hue("green") }
    }

    const refresh = async (sessionID: string, key: string) => {
      if (inFlight) return
      inFlight = true
      try {
        const [response, rounds, steps] = await Promise.all([
          context.client?.experimental?.session?.contextUsage?.({ sessionID }),
          countMessages(context, sessionID, "user"),
          countMessages(context, sessionID, "assistant"),
        ])
        const payload: UsagePayload | undefined = response?.data ?? response
        if (!payload?.window || disposed) return
        const session = context.data?.session?.get?.(sessionID)
        const tokens = session?.tokens ?? {}
        const totals = {
          input: tokens.input ?? 0,
          output: tokens.output ?? 0,
          reasoning: tokens.reasoning ?? 0,
          cacheRead: tokens.cache?.read ?? 0,
          cacheWrite: tokens.cache?.write ?? 0,
        }
        const recent = context.data?.session?.message?.list?.(sessionID) ?? []
        setSnapshot(buildSnapshot(sessionID, payload, totals, session?.cost ?? 0, { rounds, steps }, recent))
        lastKey = key
      } catch {
        // Usage is diagnostic only; never break the transcript or footer.
      } finally {
        inFlight = false
      }
    }

    const tick = () => {
      const sessionID = routeSessionID(context)
      if (!sessionID) {
        if (snapshot()) setSnapshot(undefined)
        lastKey = ""
        return
      }
      const session = context.data?.session?.get?.(sessionID)
      const key = `${sessionID}|${session?.tokens?.input ?? 0}|${session?.tokens?.output ?? 0}|${session?.tokens?.cache?.read ?? 0}|${session?.time?.idle ?? 0}|${session?.time?.updated ?? 0}`
      if (key === lastKey) return
      void refresh(sessionID, key)
    }

    const timer = setInterval(tick, 1200)
    if (typeof timer?.unref === "function") timer.unref()
    tick()

    // ---- footer: rounds/steps · speed · output · cache · cost · context ----
    const footer = context.ui.slot({
      append: "prompt.footer.status",
      render: () => {
        const data = snapshot()
        if (!data) return null
        const parts = [
          `${data.rounds}轮/${data.steps}步`,
          data.tps ? `${data.tps.toFixed(0)}t/s` : undefined,
          `出${compact(data.output)}`,
          `缓存${formatPercent(data.cacheSessionPct)}`,
          data.cost > 0 ? formatCost(data.cost) : "$0",
          `ctx ${formatPercent(data.pct)}`,
        ].filter(Boolean)
        return (
          <text fg={muted} wrapMode="none">
            {parts.join(" · ")}
          </text>
        )
      },
    })

    // ---- sidebar: compact chart, always visible ----
    const sidebar = context.ui.slot({
      prepend: "sidebar.content",
      render: ({ sessionID }: { sessionID?: string }) => {
        const data = snapshot()
        if (!data || (sessionID && sessionID !== data.sessionID)) return null
        const status = health(data)
        const main = fillBar(data.used, data.limit, 18)
        const top = [...data.buckets].sort((a, b) => b.tokens - a.tokens).slice(0, 4)
        const topSum = top.reduce((sum, bucket) => sum + bucket.tokens, 0)
        const maxBucket = top[0]?.tokens ?? 1
        const rest = Math.max(0, data.used - topSum)
        const spark = sparkline(data.spark)
        return (
          <box flexDirection="column" flexShrink={0}>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                用量{" "}
              </text>
              <text fg={status.fg} wrapMode="none">{`${formatPercent(data.pct)} · ${status.label}`}</text>
            </box>
            <text fg={base} wrapMode="none">{`${compact(data.used)} / ${compact(data.limit)} tokens`}</text>
            <box flexDirection="row">
              <text fg={status.fg} wrapMode="none">
                {main.head}
              </text>
              <text fg={faint} wrapMode="none">
                {main.tail}
              </text>
            </box>
            {spark ? (
              <box flexDirection="row">
                <text fg={palette(1)} wrapMode="none">
                  {spark}
                </text>
                <text fg={faint} wrapMode="none">{` 近${data.spark.length}步`}</text>
              </box>
            ) : null}
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                缓存{" "}
              </text>
              <text fg={base} wrapMode="none">
                {`${formatPercent(data.cacheSessionPct)} · ${formatCost(data.cost)} · ${data.tps ? `${data.tps.toFixed(0)} tok/s` : "—"}`}
              </text>
            </box>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                轮次{" "}
              </text>
              <text fg={base} wrapMode="none">{`${data.rounds} 轮 · ${data.steps} 步`}</text>
            </box>
            <text fg={faint} wrapMode="none">
              构成
            </text>
            {top.map((bucket, index) => {
              const bar = fillBar(bucket.tokens, maxBucket, 8)
              return (
                <box flexDirection="row">
                  <text fg={muted} wrapMode="none">
                    {padLabel(BUCKET_LABELS[bucket.id] ?? bucket.id, 7)}
                  </text>
                  <text fg={palette(index)} wrapMode="none">
                    {bar.head}
                  </text>
                  <text fg={faint} wrapMode="none">{` ${compact(bucket.tokens)}`}</text>
                </box>
              )
            })}
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                {padLabel("其余", 7)}
              </text>
              <text fg={faint} wrapMode="none">{`${compact(rest)} · 余量 ${compact(Math.max(0, data.limit - data.used))}`}</text>
            </box>
          </box>
        )
      },
    })

    // ---- detail panel: right side panel opened with /ctx ----
    const panelSlot = context.ui.slot({
      append: "session.panel",
      render: (panel: any) => {
        const data = snapshot()
        if (panel?.name !== "usage.detail" || !data) return null
        const width = Math.max(26, Math.min(66, (panel?.width ?? 48) - 2))
        const status = health(data)
        const barWidth = Math.max(16, width - 6)
        const main = fillBar(data.used, data.limit, barWidth)
        const triggerAt = data.trigger ? Math.max(0, Math.min(barWidth, Math.round(ratio(data.trigger, data.limit) * barWidth))) : -1
        const buckets = [...data.buckets].sort((a, b) => b.tokens - a.tokens)
        const maxBucket = buckets[0]?.tokens ?? 1
        const bucketBarWidth = Math.max(8, Math.min(16, width - 24))
        const usedBuckets = buckets.reduce((sum, bucket) => sum + bucket.tokens, 0)
        const rest = Math.max(0, data.used - usedBuckets)
        const spark = sparkline(data.spark)
        const divider = "─".repeat(width)
        return (
          <box flexDirection="column" flexShrink={0}>
            <text fg={base} wrapMode="none">
              用量详情
            </text>
            <text fg={faint} wrapMode="none">
              {data.model ?? "未知模型"}
            </text>
            <text fg={rule} wrapMode="none">
              {divider}
            </text>

            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                上下文{" "}
              </text>
              <text fg={base} wrapMode="none">{`${data.used.toLocaleString()} / ${data.limit.toLocaleString()}`}</text>
              <text fg={status.fg} wrapMode="none">{`  ${formatPercent(data.pct)} ${status.label}`}</text>
            </box>
            <box flexDirection="row">
              <text fg={status.fg} wrapMode="none">
                {triggerAt > 0 ? main.head.slice(0, triggerAt) : main.head}
              </text>
              {triggerAt > 0 ? (
                <text fg={palette(3)} wrapMode="none">
                  │
                </text>
              ) : null}
              <text fg={faint} wrapMode="none">
                {triggerAt > 0 ? main.tail.slice(1) : main.tail}
              </text>
            </box>
            <text fg={muted} wrapMode="none">
              {`压缩线 ${data.trigger ? compact(data.trigger) : "—"} · 余量 ${compact(Math.max(0, data.limit - data.used))}${
                data.capacity !== undefined && data.capacity >= 1 ? ` · 约 ${data.capacity} 步` : ""
              }`}
            </text>
            {spark ? (
              <box flexDirection="row">
                <text fg={faint} wrapMode="none">{`近${data.spark.length}步 `}</text>
                <text fg={palette(1)} wrapMode="none">
                  {spark}
                </text>
              </box>
            ) : null}

            <text fg={rule} wrapMode="none">
              {divider}
            </text>
            <text fg={base} wrapMode="none">
              上下文构成
            </text>
            {buckets.map((bucket, index) => {
              const bar = fillBar(bucket.tokens, maxBucket, bucketBarWidth)
              const share = formatPercent(ratio(bucket.tokens, data.used) * 100)
              return (
                <box flexDirection="row">
                  <text fg={muted} wrapMode="none">
                    {padLabel(BUCKET_LABELS[bucket.id] ?? bucket.id, 8)}
                  </text>
                  <text fg={palette(index)} wrapMode="none">
                    {bar.head}
                  </text>
                  <text fg={faint} wrapMode="none">
                    {bar.tail}
                  </text>
                  <text fg={base} wrapMode="none">{` ${compact(bucket.tokens).padStart(6)} ${share.padStart(5)}`}</text>
                </box>
              )
            })}
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                {padLabel("剩余", 8)}
              </text>
              <text fg={faint} wrapMode="none">
                {`${compact(Math.max(0, data.limit - data.used))} · ${formatPercent(ratio(data.limit - data.used, data.limit) * 100)}`}
              </text>
            </box>

            <text fg={rule} wrapMode="none">
              {divider}
            </text>
            <text fg={base} wrapMode="none">
              会话累计
            </text>
            <text fg={muted} wrapMode="none">
              {`新增输入 ${compact(data.newInput)} · 输出 ${compact(data.output)} · 推理 ${compact(data.reasoning)}`}
            </text>
            <text fg={muted} wrapMode="none">
              {`缓存读 ${compact(data.cacheRead)} · 写 ${compact(data.cacheWrite)} · 未命中 ${data.misses}`}
            </text>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">
                缓存命中{" "}
              </text>
              <text fg={hue("green")} wrapMode="none">
                {formatPercent(data.cacheSessionPct)}
              </text>
              <text fg={faint} wrapMode="none">{`（最近一次 ${formatPercent(data.cacheLastPct)}）`}</text>
            </box>
            <text fg={muted} wrapMode="none">{`${data.rounds} 轮 · ${data.steps} 步 · 速率 ${data.tps ? `${data.tps.toFixed(1)} tok/s` : "—"}`}</text>
            <text fg={muted} wrapMode="none">
              {`费用 ${formatCost(data.cost)}${data.hasPricing ? "" : "（未配置价格）"} · 压缩 ${data.compactionCount} 次${
                data.compacted ? " · 当前已压缩" : ""
              }`}
            </text>
          </box>
        )
      },
    })

    const keymap = context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "usage.panel",
          title: "用量详情",
          group: "Usage",
          palette: true,
          slash: { name: "ctx", aliases: ["tokens"] },
          run: () => context.ui.panel.open("usage.detail"),
        },
      ],
    }))

    const unlisten = context.data.listen((input: any) => {
      const type = input?.details?.type
      if (
        type === "message.updated" ||
        type === "message.part.updated" ||
        type === "session.execution.succeeded" ||
        type === "session.idle"
      ) {
        tick()
      }
    })

    onCleanup(() => {
      disposed = true
      clearInterval(timer)
      for (const handle of [footer, sidebar, panelSlot, keymap, unlisten]) {
        if (typeof handle === "function") handle()
      }
    })
  },
}
