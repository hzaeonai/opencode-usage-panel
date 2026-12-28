import { createSignal, onCleanup } from "solid-js"
import * as tuiRuntime from "@opencode/plugin/tui"
import {
  detectUsageHost,
  errorText,
  registerSafely,
  resolveContextUsage,
  resolveMessageList,
  resolveUsageLimits,
  toDisposer,
} from "./compat.ts"

/**
 * OpenCode TUI usage panel.
 *
 * - prompt footer: rounds/steps · speed · output tokens · cache hit · cost · context %
 * - sidebar (prepended): braille line chart, composition strip + legend, key session stats
 * - /ctx: right-side detail panel with the full window treemap and session breakdown
 *
 * Sources
 * - context window + composition: GET /api/experimental/session/:id/context/usage
 * - session totals (tokens): context.data.session.get(sessionID)
 * - rounds/steps + per-message cost: paged message.list aggregate (cached per session)
 * - OpenCode Go allowance: GET /api/experimental/usage/limits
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
  throughSeq?: number
}

type GoMeter = { percent?: number; limited?: boolean; resetsAt?: number }

type GoLimits = {
  workspace?: { id?: string; name?: string; usageURL?: string }
  go?: { rolling?: GoMeter; weekly?: GoMeter; monthly?: GoMeter } | null
}

type Snapshot = {
  sessionID: string
  model?: string
  isGo: boolean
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
  showCost: boolean
  go?: GoLimits
  tps?: number
  buckets: Bucket[]
  bucketTotal: number
  spark: number[]
}

type SessionStats = { rounds: number; steps: number; cost: number }

type SessionAggregate = {
  ready: boolean
  loading?: Promise<void>
  retryAt?: number
  throughSeq?: number
  user: number
  assistant: number
  cost: number
  seen: Set<string>
}

const BUCKET_SHORT: Record<string, string> = {
  baseline: "系统",
  cm_catalog: "工具",
  skills: "技能",
  agents_global: "规则",
  files: "文件",
  shell: "Shell",
  codemode: "Code",
  reasoning: "推理",
  chat: "对话",
  compaction: "压缩",
  summary: "摘要",
  mcp: "MCP",
  media: "附件",
}

const BUCKET_LABELS: Record<string, string> = {
  baseline: "系统提示",
  cm_catalog: "工具定义",
  skills: "技能索引",
  agents_global: "规则记忆",
  files: "文件读取",
  shell: "Shell 输出",
  codemode: "Code Mode",
  reasoning: "模型推理",
  chat: "对话内容",
  compaction: "压缩摘要",
  summary: "会话摘要",
  mcp: "MCP 工具",
  media: "附件",
}

const compact = (value: number) => {
  if (!Number.isFinite(value)) return "0"
  if (value >= 999_500) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`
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
  const trim = (text: string) => text.replace(/0+$/, "").replace(/\.$/, "")
  if (value >= 0.01) return `$${trim(value.toFixed(3))}`
  if (value < 0.0001) return "<$0.0001"
  return `$${trim(value.toFixed(4))}`
}

const formatReset = (ts?: number) => {
  if (!ts || !Number.isFinite(ts)) return ""
  const date = new Date(ts)
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.toDateString() === now.toDateString()) return `今天 ${time}`
  const day = `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
  return date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()}年${day}`
}

const meterUsed = (meter?: GoMeter) => {
  if (!meter || !Number.isFinite(meter.percent)) return undefined
  return Math.max(0, Math.min(100, Math.round(meter.percent as number)))
}

const quotaCells = (used: number | undefined, width: number) => {
  if (used === undefined || used <= 0) return 0
  return Math.max(1, Math.min(width, Math.round((used / 100) * width)))
}

// Cost tables mirror the host: `cost` entries are USD per million tokens,
// optional `tier` entries apply when the context exceeds `tier.size`.
const priceEntry = (table: any[], contextTokens: number) => {
  if (!Array.isArray(table) || table.length === 0) return undefined
  const tiered = table
    .filter((entry: any) => entry?.tier?.type === "context" && contextTokens > (entry.tier?.size ?? Infinity))
    .sort((a: any, b: any) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
  return tiered ?? table.find((entry: any) => entry?.tier === undefined)
}

const priceTableUsable = (table: any[]) => {
  if (!Array.isArray(table) || table.length === 0) return false
  return table.some(
    (entry: any) =>
      (entry?.input ?? 0) > 0 ||
      (entry?.output ?? 0) > 0 ||
      (entry?.cache?.read ?? entry?.cache_read ?? 0) > 0 ||
      (entry?.cache?.write ?? entry?.cache_write ?? 0) > 0,
  )
}

const messageTokens = (message: any) => ({
  input: message?.tokens?.input ?? 0,
  output: message?.tokens?.output ?? 0,
  reasoning: message?.tokens?.reasoning ?? 0,
  cacheRead: message?.tokens?.cache?.read ?? 0,
  cacheWrite: message?.tokens?.cache?.write ?? 0,
})

const costForTokens = (table: any[], tokens: ReturnType<typeof messageTokens>) => {
  const entry: any = priceEntry(table, tokens.input + tokens.cacheRead + tokens.cacheWrite)
  if (!entry) return 0
  const read = entry.cache?.read ?? entry.cache_read ?? 0
  const write = entry.cache?.write ?? entry.cache_write ?? 0
  return (
    (tokens.input * (entry.input ?? 0) +
      (tokens.output + tokens.reasoning) * (entry.output ?? 0) +
      tokens.cacheRead * read +
      tokens.cacheWrite * write) /
    1_000_000
  )
}

const findModel = (models: any[], providerID?: string, modelID?: string) => {
  if (!providerID || !modelID) return undefined
  return models.find((model: any) => model?.providerID === providerID && (model?.id === modelID || model?.modelID === modelID))
}

// Same throughput the built-in message header shows (OpenCode 2.6): output + reasoning
// tokens of the current turn divided by the summed generation window per step. A step
// falls back from firstToken->streamed to created->streamed when firstToken is missing,
// reasoning text was truncated, or the implied speed is implausibly high (> 3000 tok/s).
const turnTps = (messages: any[]) => {
  if (!Array.isArray(messages) || messages.length === 0) return undefined
  // Latest completed assistant message: while a new step is still streaming, keep
  // showing the last finished generation speed instead of blinking to a dash.
  let target = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type === "assistant" && Number.isFinite(message?.time?.completed)) {
      target = index
      break
    }
  }
  if (target < 0) return undefined
  const legacy = !messages.some((message) => message?.type === "idle")
  let boundary = -1
  for (let index = target; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type === "idle") break
    if (message?.type !== "user" && message?.type !== "synthetic") continue
    boundary = index
    if (legacy) break
  }
  const steps = messages.slice(boundary + 1, target + 1).filter((message) => message?.type === "assistant")
  if (steps.length === 0) return undefined
  let tokens = 0
  let milliseconds = 0
  for (const message of steps) {
    const time = message?.time ?? {}
    if (!Number.isFinite(time.streamed)) return undefined
    const output = message?.tokens?.output ?? 0
    const reasoning = message?.tokens?.reasoning ?? 0
    const stepTokens = output + reasoning
    const full = Math.max(0, time.streamed - time.created)
    let span = full
    if (Number.isFinite(time.firstToken)) {
      let reasoningChars = 0
      const hasContent = Array.isArray(message?.content)
      if (reasoning > 0 && hasContent) {
        for (const part of message.content) {
          if (part?.type === "reasoning") reasoningChars += part.text?.length ?? 0
        }
      }
      const truncatedReasoning = reasoning > 0 && hasContent && reasoningChars < reasoning
      if (!truncatedReasoning) {
        const delta = Math.max(0, time.streamed - time.firstToken)
        span = stepTokens > (delta / 1000) * 3000 ? full : delta
      }
    }
    milliseconds += span
    tokens += stepTokens
  }
  if (tokens <= 0 || milliseconds <= 0) return undefined
  return tokens / (milliseconds / 1000)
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
        (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6))
    width += wide ? 2 : 1
  }
  return width
}

const padRight = (text: string, width: number) => text + " ".repeat(Math.max(0, width - charWidth(text)))
const padLeft = (text: string, width: number) => " ".repeat(Math.max(0, width - charWidth(text))) + text
const clip = (text: string, width: number) => {
  if (charWidth(text) <= width) return text
  let out = ""
  let used = 0
  for (const char of text) {
    const size = charWidth(char)
    if (used + size > width - 1) break
    out += char
    used += size
  }
  return `${out}…`
}

/**
 * Braille line chart: 2x4 dots per cell, lines drawn with Bresenham so the result is a
 * crisp polyline instead of block columns.
 */
const lineChart = (values: number[], width: number, height: number) => {
  if (values.length === 0 || width < 2 || height < 2) return [] as string[]
  const dotsWide = width * 2
  const dotsHigh = height * 4
  const cells = new Uint8Array(width * height)
  const dotBits = [
    [0x01, 0x08],
    [0x02, 0x10],
    [0x04, 0x20],
    [0x40, 0x80],
  ]
  const setDot = (x: number, y: number) => {
    if (x < 0 || x >= dotsWide || y < 0 || y >= dotsHigh) return
    const cx = Math.floor(x / 2)
    const cy = Math.floor(y / 4)
    cells[cy * width + cx] |= dotBits[y % 4][x % 2]
  }

  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min
  const points = values.map((value, index) => ({
    x: values.length === 1 ? 0 : Math.round((index / (values.length - 1)) * (dotsWide - 1)),
    y: span === 0 ? Math.floor((dotsHigh - 1) / 2) : Math.round((1 - (value - min) / span) * (dotsHigh - 1)),
  }))

  // Two dots thick: a single-dot diagonal in braille reads as a dotted line.
  const stroke = (x: number, y: number) => {
    setDot(x, y)
    setDot(x, y + 1)
  }
  stroke(points[0].x, points[0].y)
  for (let index = 1; index < points.length; index += 1) {
    let x0 = points[index - 1].x
    let y0 = points[index - 1].y
    const x1 = points[index].x
    const y1 = points[index].y
    const dx = Math.abs(x1 - x0)
    const dy = Math.abs(y1 - y0)
    const stepX = x0 < x1 ? 1 : -1
    const stepY = y0 < y1 ? 1 : -1
    let error = dx - dy
    for (;;) {
      stroke(x0, y0)
      if (x0 === x1 && y0 === y1) break
      const doubled = error * 2
      if (doubled > -dy) {
        error -= dy
        x0 += stepX
      }
      if (doubled < dx) {
        error += dx
        y0 += stepY
      }
    }
  }

  const rows: string[] = []
  for (let row = 0; row < height; row += 1) {
    let line = ""
    for (let column = 0; column < width; column += 1) {
      line += String.fromCodePoint(0x2800 + cells[row * width + column])
    }
    rows.push(line)
  }
  return rows
}

const chartRows = (
  values: number[],
  width: number,
  height: number,
  colors: { chart: any; label: any; axis: any },
) => {
  // The axis character goes first: leading spaces in a text node get trimmed, which
  // shifts a right-aligned gutter out of alignment.
  const labelWidth = 6
  const gutter = 1 + labelWidth + 1
  const rows = lineChart(values, Math.max(4, width - gutter), height)
  if (rows.length === 0) return [] as any[]
  const high = Math.max(...values)
  const low = Math.min(...values)
  return rows.map((row, index) => {
    const first = index === 0
    const last = index === rows.length - 1
    const label = first ? high : last ? low : undefined
    return (
      <box flexDirection="row">
        <text fg={colors.axis} wrapMode="none">{first || last ? "┤" : "│"}</text>
        <text fg={colors.label} wrapMode="none">{(label === undefined ? " ".repeat(labelWidth) : padLeft(compact(label), labelWidth)) + " "}</text>
        <text fg={colors.chart} wrapMode="none">{row}</text>
      </box>
    )
  })
}

type Rect = { x: number; y: number; w: number; h: number }

const toHex = (color: any): string | undefined => {
  if (typeof color === "string") return color.startsWith("#") ? color : undefined
  const hex = color?.hex
  if (typeof hex === "string" && hex.startsWith("#")) return hex.length === 9 ? hex.slice(0, 7) : hex
  const buffer = color?.buffer
  if (buffer && buffer.length >= 3) {
    const part = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")
    return `#${part(buffer[0])}${part(buffer[1])}${part(buffer[2])}`
  }
  return undefined
}

const mixHex = (from: string, to: string, t: number) => {
  const parse = (value: string) => [1, 3, 5].map((offset) => parseInt(value.slice(offset, offset + 2), 16))
  const [r1, g1, b1] = parse(from)
  const [r2, g2, b2] = parse(to)
  const blend = (a: number, b: number) => Math.round(a + (b - a) * t).toString(16).padStart(2, "0")
  return `#${blend(r1, r2)}${blend(g1, g2)}${blend(b1, b2)}`
}

/**
 * Treemap layout: the largest tile takes the full height on the left; the rest stack
 * on the right with heights proportional to their values. Every tile's area stays
 * proportional to its token count, and with at most four tiles every label has room.
 */
const layoutTreemap = (values: number[], width: number, height: number): Rect[] => {
  const rects: Rect[] = []
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total <= 0 || width <= 0 || height <= 0 || values.length === 0) return rects
  if (values.length === 1) return [{ x: 0, y: 0, w: width, h: height }]
  const leftWidth = Math.max(1, Math.min(width - 1, Math.round((width * values[0]) / total)))
  rects.push({ x: 0, y: 0, w: leftWidth, h: height })
  const rest = values.slice(1)
  const restTotal = rest.reduce((sum, value) => sum + value, 0)
  const rightWidth = width - leftWidth
  if (restTotal <= 0 || rightWidth <= 0) return rects
  let cumulative = 0
  let previous = 0
  rest.forEach((value, index) => {
    cumulative += value
    const isLast = index === rest.length - 1
    const remaining = rest.length - index - 1
    const end = isLast
      ? height
      : Math.max(previous + 1, Math.min(height - remaining, Math.round((height * cumulative) / restTotal)))
    rects.push({ x: leftWidth, y: previous, w: rightWidth, h: Math.max(1, end - previous) })
    previous = end
  })
  return rects
}

// Split an integer number of cells by weight using the largest-remainder method, so
// the widths add up to exactly `total` (unlike rounding each boundary on its own).
const allocateWidths = (weights: number[], total: number) => {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0 || total <= 0) return weights.map(() => 0)
  const raw = weights.map((value) => (value / sum) * total)
  const widths = raw.map(Math.floor)
  let remaining = total - widths.reduce((a, b) => a + b, 0)
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction)
  for (let i = 0; i < order.length && remaining > 0; i += 1, remaining -= 1) {
    widths[order[i].index] += 1
  }
  return widths
}

// Integer percentages that add up to exactly 100 (largest-remainder rounding).
const percentShares = (values: number[]) => {
  const sum = values.reduce((a, b) => a + b, 0)
  if (sum <= 0) return values.map(() => 0)
  const raw = values.map((value) => (value / sum) * 100)
  const out = raw.map(Math.floor)
  let remaining = 100 - out.reduce((a, b) => a + b, 0)
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction)
  for (let i = 0; i < order.length && remaining > 0; i += 1, remaining -= 1) {
    out[order[i].index] += 1
  }
  return out
}

const messageCost = (message: any, models: any[]) => {
  // OpenCode Go is a subscription: its cost is not shown, only the official quota progress.
  if (message?.model?.providerID === "opencode-go") return 0
  const reported = Number(message?.cost)
  if (Number.isFinite(reported) && reported > 0) return reported
  const table = findModel(models, message?.model?.providerID, message?.model?.id)?.cost
  if (!priceTableUsable(table)) return 0
  return costForTokens(table, messageTokens(message))
}

const routeSessionID = (context: any): string | undefined => {
  try {
    const route = context.ui?.router?.current?.()
    return route?.type === "session" && typeof route.sessionID === "string" ? route.sessionID : undefined
  } catch {
    return undefined
  }
}

const buildSnapshot = (
  sessionID: string,
  payload: UsagePayload,
  totals: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number },
  stats: { rounds: number; steps: number; cost: number },
  recent: any[],
  limits?: GoLimits,
): Snapshot => {
  const window = payload.window
  const used = (window?.measured ?? 0) + (window?.lastOutput ?? 0) + (window?.lastReasoning ?? 0)
  const limit = window?.limit ?? 0
  const steps = payload.steps ?? []
  const cache = payload.cache
  const tps = turnTps(recent)

  // Current provider: the context window's model, falling back to the newest assistant message.
  let lastAssistant: any
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const message = recent[index]
    if (message?.type === "assistant" && message?.model) {
      lastAssistant = message
      break
    }
  }
  const providerID = window?.model?.providerID ?? lastAssistant?.model?.providerID
  const isGo = providerID === "opencode-go"
  const cost = Math.max(0, stats.cost)
  const showCost = !isGo && cost > 0
  const go =
    limits && typeof limits === "object"
      ? { workspace: limits.workspace, go: limits.go ?? undefined }
      : undefined
  const buckets = (payload.buckets ?? []).filter((bucket) => bucket.tokens > 0)
  const bucketTotal = buckets.reduce((sum, bucket) => sum + bucket.tokens, 0)

  return {
    sessionID,
    model: window?.model
      ? `${window.model.providerID}/${window.model.id}${window.model.variant ? `#${window.model.variant}` : ""}`
      : undefined,
    isGo,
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
    rounds: stats.rounds,
    steps: stats.steps,
    cost,
    showCost,
    go,
    tps,
    buckets,
    bucketTotal,
    spark: steps.map((step) => Math.max(0, step.prompt ?? 0)).filter((value) => value > 0).slice(-16),
  }
}

export default {
  id: "usage-panel",
  setup(context: any) {
    // Probe before touching host state: a missing slot API disables the whole panel quietly,
    // while every other host surface below degrades independently.
    const capabilities = detectUsageHost(context)
    if (!capabilities.uiSlot) {
      try {
        console.error("[opencode-usage-panel] host ui.slot is unavailable; usage panel disabled until updated")
      } catch {}
      return
    }
    const warned = new Set<string>()
    const warnOnce = (label: string, error?: unknown) => {
      if (warned.has(label)) return
      warned.add(label)
      try {
        console.error(
          `[opencode-usage-panel] ${label} unavailable: ${error === undefined ? "not provided by this OpenCode version" : errorText(error)}`,
        )
      } catch {}
    }
    // Resolve the moving client/experimental APIs once. Calls stay bound to their owner.
    const contextUsageApi = resolveContextUsage(context)
    const usageLimitsApi = resolveUsageLimits(context)
    const messageListApi = resolveMessageList(context)
    if (!contextUsageApi) warnOnce("session context usage API")
    if (!messageListApi) warnOnce("message list API")

    const [snapshot, setSnapshot] = createSignal<Snapshot | undefined>()
    const [notice, setNotice] = createSignal("")
    if (!contextUsageApi) setNotice("当前 OpenCode 版本未提供会话上下文用量接口，用量面板已暂停。")
    let lastKey = ""
    let inFlight = false
    let disposed = false
    let lastRefreshAt = 0

    // The setup snapshot is only a fallback: theme tokens go stale when the user
    // switches theme while the TUI is running, which left dark ink on a dark
    // background. Every slot render re-reads the live theme instead.
    const setupTheme = context.theme ?? {}
    let theme: any = setupTheme
    let luminance = 0.5
    let mode = "400"
    let CB_RAMP = ["#3674a5"]
    let bgHex = "#f7f6f2"
    let base: any
    let muted: any
    let faint: any
    let border: any
    let surfaceHex = bgHex
    let faintHex = bgHex
    let emptyBg = bgHex

    // Warm dusk ramp ordered by size: deepest (light theme) / brightest (dark theme) first.
    // Plum -> terracotta -> amber -> sand keeps lightness monotonic, so the bar reads as
    // one unit, works with any colour vision deficiency, and stays warm instead of cold.
    const LIGHT_RAMP = ["#7d3c5a", "#b65b3b", "#c9872a", "#d9b36c"]
    const DARK_RAMP = ["#f1c97a", "#e3a458", "#d5856a", "#b2657c"]
    const palette = (index: number) => CB_RAMP[Math.min(index, CB_RAMP.length - 1)]
    const labelFor = (color: any) => mixHex(toHex(color) ?? surfaceHex, toHex(base) ?? surfaceHex, 0.72)
    const hue = (name: string) => theme.hue?.[name]?.[mode] ?? theme.hue?.[name]?.["400"] ?? base

    const luminanceOf = (hex: string) => {
      const channel = (offset: number) => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
    }
    const contrastOf = (a: string, b: string) => {
      const la = luminanceOf(a)
      const lb = luminanceOf(b)
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }
    // Keep the theme's own ink when it is readable on the real background, and
    // fall back to a fixed ink when a theme ships a low-contrast text token.
    const ink = (token: any, fallback: string, min: number) => {
      const hex = toHex(token)
      return hex && contrastOf(hex, bgHex) >= min ? hex : fallback
    }
    const refreshTheme = () => {
      let live = setupTheme
      try {
        // Namespace access keeps the panel loadable if the optional live-theme hook is renamed;
        // without it every render simply uses the setup snapshot theme.
        const readPlugin = (tuiRuntime as any).usePlugin
        if (typeof readPlugin === "function") live = (readPlugin() as any)?.theme ?? setupTheme
      } catch {
        live = setupTheme
      }
      theme = live ?? {}
      bgHex = toHex(theme.background?.base) ?? bgHex
      luminance = luminanceOf(bgHex)
      const dark = luminance < 0.5
      mode = dark ? "300" : "400"
      CB_RAMP = dark ? DARK_RAMP : LIGHT_RAMP
      base = ink(theme.text?.base, dark ? "#e4e6ee" : "#262629", 6.5)
      muted = ink(theme.text?.muted, dark ? "#a7aec0" : "#54545c", 4)
      faint = ink(theme.text?.faint, dark ? "#767d90" : "#85858c", 2.6)
      border = ink(theme.border?.base, dark ? "#3a3e4f" : "#d8d8d8", 1.25)
      surfaceHex = bgHex
      faintHex = toHex(faint) ?? surfaceHex
      emptyBg = mixHex(surfaceHex, faintHex, dark ? 0.2 : 0.14)
    }
    refreshTheme()

    const health = (data: Snapshot) => {
      if (data.trigger && data.used >= data.trigger) return { label: "已过压缩线", fg: hue("red") }
      if (data.pct >= 85) return { label: "接近压缩", fg: hue("yellow") }
      if (data.pct >= 70) return { label: "注意", fg: hue("yellow") }
      return { label: "健康", fg: hue("green") }
    }

    const currentLocation = () => context.location ?? context.data?.location?.default?.()

    const readSession = (sessionID: string) => {
      try {
        return context.data?.session?.get?.(sessionID)
      } catch {
        return undefined
      }
    }

    const readRecentMessages = (sessionID: string): any[] => {
      try {
        const list = context.data?.session?.message?.list?.(sessionID)
        return Array.isArray(list) ? list : []
      } catch {
        return []
      }
    }

    const loadModels = async (location: any): Promise<any[]> => {
      try {
        const read = () => {
          const list = context.data?.location?.model?.list?.(location)
          return Array.isArray(list) ? list : []
        }
        let models = read()
        if (models.length === 0) {
          try {
            await context.data?.location?.model?.sync?.(location)
          } catch {}
          models = read()
        }
        return models
      } catch {
        return []
      }
    }

    // OpenCode Go allowance (5-hour rolling, weekly, monthly) for the signed-in Console workspace.
    const loadGoLimits = async (location: any): Promise<GoLimits | undefined> => {
      try {
        // Current hosts expose experimental.usage.limits; older 2.x builds the deprecated usage.limits alias.
        if (!usageLimitsApi || !location) return undefined
        const result = await usageLimitsApi.call({ location })
        const value = result?.data ?? result
        return value && typeof value === "object" ? (value as GoLimits) : undefined
      } catch {
        return undefined
      }
    }

    // Full-session aggregates (rounds, steps, cost). The TUI only keeps the newest
    // window of messages in memory, and the message API caps one page at 200, so page
    // through the session once and then extend the totals from the in-memory window.
    const aggregates = new Map<string, SessionAggregate>()

    const collectMessages = async (
      sessionID: string,
      type: "user" | "assistant",
      visit: (message: any) => void,
    ) => {
      // Without message.list the totals fall back to the in-memory visible window below.
      if (!messageListApi) return
      let cursor: string | undefined
      for (let page = 0; page < 40; page += 1) {
        const request: any = { sessionID, type, limit: 200 }
        if (cursor) request.cursor = cursor
        else request.order = "desc"
        const result = await messageListApi.call(request)
        const rows = result?.data ?? result
        if (!Array.isArray(rows) || rows.length === 0) break
        for (const row of rows) visit(row)
        const next = result?.cursor?.next
        if (!next) break
        cursor = next
      }
    }

    const loadAggregate = async (sessionID: string, models: any[]) => {
      const seen = new Set<string>()
      let user = 0
      let assistant = 0
      let cost = 0
      await Promise.all([
        collectMessages(sessionID, "user", (message) => {
          if (message?.type !== "user" || !message?.id || seen.has(message.id)) return
          seen.add(message.id)
          user += 1
        }),
        collectMessages(sessionID, "assistant", (message) => {
          if (message?.type !== "assistant" || !message?.id || !Number.isFinite(message?.time?.completed)) return
          if (seen.has(message.id)) return
          seen.add(message.id)
          assistant += 1
          cost += messageCost(message, models)
        }),
      ])
      return { user, assistant, cost, seen }
    }

    const windowStats = (recent: any[], models: any[]): SessionStats => {
      const stats: SessionStats = { rounds: 0, steps: 0, cost: 0 }
      const seen = new Set<string>()
      for (const message of recent) {
        if (!message?.id || seen.has(message.id)) continue
        if (message.type === "user") {
          seen.add(message.id)
          stats.rounds += 1
        } else if (message.type === "assistant" && Number.isFinite(message?.time?.completed)) {
          seen.add(message.id)
          stats.steps += 1
          stats.cost += messageCost(message, models)
        }
      }
      return stats
    }

    const mergeWindow = (aggregate: SessionAggregate, recent: any[], models: any[]) => {
      for (const message of recent) {
        if (!message?.id || aggregate.seen.has(message.id)) continue
        if (message.type === "user") {
          aggregate.seen.add(message.id)
          aggregate.user += 1
        } else if (message.type === "assistant" && Number.isFinite(message?.time?.completed)) {
          aggregate.seen.add(message.id)
          aggregate.assistant += 1
          aggregate.cost += messageCost(message, models)
        }
      }
    }

    const ensureAggregate = async (
      sessionID: string,
      models: any[],
      recent: any[],
      throughSeq?: number,
    ): Promise<SessionStats> => {
      let aggregate = aggregates.get(sessionID)
      if (!aggregate) {
        aggregate = { ready: false, user: 0, assistant: 0, cost: 0, seen: new Set() }
        aggregates.set(sessionID, aggregate)
        while (aggregates.size > 8) {
          const oldest = aggregates.keys().next().value
          if (oldest === undefined || oldest === sessionID) break
          aggregates.delete(oldest)
        }
      }
      if (
        aggregate.ready &&
        throughSeq !== undefined &&
        aggregate.throughSeq !== undefined &&
        throughSeq < aggregate.throughSeq
      ) {
        // The session was reverted; rebuild the totals from scratch.
        aggregate.ready = false
        aggregate.user = 0
        aggregate.assistant = 0
        aggregate.cost = 0
        aggregate.seen.clear()
      }
      if (!aggregate.ready) {
        const now = Date.now()
        if (!aggregate.loading && (!aggregate.retryAt || now >= aggregate.retryAt)) {
          aggregate.loading = (async () => {
            try {
              const loaded = await loadAggregate(sessionID, models)
              const target = aggregate as SessionAggregate
              target.user = loaded.user
              target.assistant = loaded.assistant
              target.cost = loaded.cost
              target.seen = loaded.seen
              target.throughSeq = throughSeq
              target.ready = true
              target.retryAt = undefined
              // Messages settled while paging are not in the fetched pages yet.
              mergeWindow(target, recent, models)
            } catch {
              aggregate!.retryAt = Date.now() + 15000
            } finally {
              aggregate!.loading = undefined
            }
          })()
        }
        if (aggregate.loading) await aggregate.loading
      }
      if (!aggregate.ready) return windowStats(recent, models)
      mergeWindow(aggregate, recent, models)
      if (throughSeq !== undefined) aggregate.throughSeq = throughSeq
      return { rounds: aggregate.user, steps: aggregate.assistant, cost: aggregate.cost }
    }

    const refresh = async (sessionID: string, key: string) => {
      if (!contextUsageApi) {
        if (snapshot()) setSnapshot(undefined)
        lastKey = key
        return
      }
      if (inFlight) return
      inFlight = true
      lastRefreshAt = Date.now()
      try {
        const location = currentLocation()
        const [response, models] = await Promise.all([
          contextUsageApi.call({ sessionID }),
          loadModels(location),
        ])
        const payload: UsagePayload | undefined = response?.data ?? response
        if (!payload?.window || disposed) return
        const session = readSession(sessionID)
        const tokens = session?.tokens ?? {}
        const totals = {
          input: tokens.input ?? 0,
          output: tokens.output ?? 0,
          reasoning: tokens.reasoning ?? 0,
          cacheRead: tokens.cache?.read ?? 0,
          cacheWrite: tokens.cache?.write ?? 0,
        }
        let recent = readRecentMessages(sessionID)
        if (recent.length === 0) {
          // The plugin data layer starts unhydrated; load the visible message window once.
          try {
            await context.data?.session?.message?.sync?.(sessionID)
          } catch {}
          recent = readRecentMessages(sessionID)
        }
        const providerID = payload.window.model?.providerID ?? session?.model?.providerID
        const [limits, stats] = await Promise.all([
          providerID === "opencode-go" ? loadGoLimits(location) : Promise.resolve(undefined),
          ensureAggregate(sessionID, models, recent, payload.throughSeq),
        ])
        if (disposed || routeSessionID(context) !== sessionID) return
        setSnapshot(buildSnapshot(sessionID, payload, totals, stats, recent, limits))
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
      const current = snapshot()
      if (current && current.sessionID !== sessionID) setSnapshot(undefined)
      const session = readSession(sessionID)
      const key = `${sessionID}|${session?.model?.providerID ?? ""}|${session?.model?.id ?? ""}|${session?.tokens?.input ?? 0}|${session?.tokens?.output ?? 0}|${session?.tokens?.cache?.read ?? 0}|${session?.time?.idle ?? 0}|${session?.time?.updated ?? 0}`
      if (key === lastKey || inFlight || Date.now() - lastRefreshAt < 750) return
      void refresh(sessionID, key)
    }

    let scheduledTick: any
    const scheduleTick = () => {
      if (scheduledTick) return
      scheduledTick = setTimeout(() => {
        scheduledTick = undefined
        tick()
      }, 150)
      if (typeof scheduledTick?.unref === "function") scheduledTick.unref()
    }

    const timer = setInterval(tick, 1200)
    if (typeof timer?.unref === "function") timer.unref()
    tick()

    // ---- treemap helpers: proportional tiles, reference-style ----
    const tint = (color: any) => mixHex(surfaceHex, toHex(color) ?? surfaceHex, luminance < 0.5 ? 0.28 : 0.22)

    const paint = (
      grid: Array<Array<{ ch: string; fg: any; bg?: string }>>,
      x: number,
      y: number,
      text: string,
      fg: any,
      max: number,
    ) => {
      const row = grid[y]
      if (!row) return
      let cursor = x
      const end = x + max
      for (const char of text) {
        const size = charWidth(char)
        if (cursor + size > end) break
        if (row[cursor]) {
          row[cursor].ch = char
          row[cursor].fg = fg
        }
        if (size === 2 && row[cursor + 1]) {
          row[cursor + 1].ch = ""
          row[cursor + 1].fg = fg
        }
        cursor += size
      }
    }

    const treemap = (
      items: Array<{ label: string; short?: string; value: number; sub?: string; color: any }>,
      width: number,
      height: number,
      options?: { asideWidth?: number; asideLabel?: string; asideSub?: string },
    ) => {
      const asideWidth = Math.min(width - 8, Math.max(0, options?.asideWidth ?? 0))
      const mapWidth = Math.max(4, width - (asideWidth > 0 ? asideWidth + 1 : 0))
      const grid = Array.from({ length: height }, () =>
        Array.from({ length: width }, () => ({ ch: " ", fg: muted, bg: undefined as string | undefined })),
      )
      const rects = layoutTreemap(items.map((item) => item.value), mapWidth, height)
      items.forEach((item, index) => {
        const rect = rects[index]
        if (!rect) return
        // Leave one column and one row of background between tiles.
        const w = Math.max(0, rect.w - 1)
        const h = Math.max(0, rect.h - 1)
        if (w < 1 || h < 1) return
        const bg = tint(item.color)
        for (let dy = 0; dy < h; dy += 1) {
          for (let dx = 0; dx < w; dx += 1) {
            const cell = grid[rect.y + dy]?.[rect.x + dx]
            if (cell) cell.bg = bg
          }
        }
        const text = charWidth(item.label) <= w - 2 ? item.label : item.short && charWidth(item.short) <= w - 2 ? item.short : undefined
        if (w >= 4 && h >= 1 && text) {
          const inline = item.sub ? `${text} ${item.sub}` : undefined
          if (h === 1 && inline && charWidth(inline) <= w - 2) {
            // One content row: keep the value visible next to the name.
            paint(grid, rect.x + 1, rect.y, inline, labelFor(item.color), w - 2)
          } else {
            paint(grid, rect.x + 1, rect.y, text, labelFor(item.color), w - 2)
            if (h >= 2 && item.sub && charWidth(item.sub) <= w - 2) {
              paint(grid, rect.x + 1, rect.y + 1, item.sub, muted, w - 2)
            }
          }
        }
      })

      if (asideWidth > 0) {
        const ax = mapWidth + 1
        for (let dy = 0; dy < height; dy += 1) {
          for (let dx = 0; dx < asideWidth; dx += 1) {
            const cell = grid[dy]?.[ax + dx]
            if (!cell) continue
            cell.bg = emptyBg
            if (dx % 6 === 1 && dy % 2 === 1) {
              cell.ch = "·"
              cell.fg = faint
            }
          }
        }
        const inner = asideWidth - 2
        if (options?.asideLabel && inner > 0) paint(grid, ax + 1, 0, clip(options.asideLabel, inner), muted, inner)
        if (options?.asideSub && height >= 2 && inner > 0) paint(grid, ax + 1, 1, clip(options.asideSub, inner), faint, inner)
      }

      return grid.map((row) => {
        const runs: Array<{ text: string; fg: any; bg?: string }> = []
        for (const cell of row) {
          const last = runs[runs.length - 1]
          if (last && last.fg === cell.fg && last.bg === cell.bg) last.text += cell.ch
          else runs.push({ text: cell.ch, fg: cell.fg, bg: cell.bg })
        }
        return (
          <box flexDirection="row">
            {runs.map((run) => (
              <text fg={run.fg} bg={run.bg} wrapMode="none">
                {run.text}
              </text>
            ))}
          </box>
        )
      })
    }

    const legend = (items: Array<{ label: string; value: string; color: any }>, width: number) => {
      const rows: any[] = []
      let current: any[] = []
      let used = 0
      const flush = () => {
        if (current.length === 0) return
        rows.push(<box flexDirection="row">{current}</box>)
        current = []
        used = 0
      }
      for (const item of items) {
        const chip = 2 + charWidth(item.label) + 1 + charWidth(item.value) + 2
        if (used > 0 && used + chip > width) flush()
        current.push(
          <text fg={item.color} wrapMode="none">
            {"● "}
          </text>,
        )
        current.push(
          <text fg={muted} wrapMode="none">
            {`${item.label} `}
          </text>,
        )
        current.push(
          <text fg={base} wrapMode="none">
            {`${item.value}  `}
          </text>,
        )
        used += chip
      }
      flush()
      return rows
    }

    // Buckets are local tokenizer estimates (they can exceed the provider-measured
    // occupancy). Scale them to the measured `used` so tile areas, token labels and
    // percentages all share one denominator and add up to 100%.
    const composition = (data: Snapshot) => {
      const scale = data.bucketTotal > 0 && data.used > 0 ? data.used / data.bucketTotal : 1
      return [...data.buckets]
        .sort((a, b) => b.tokens - a.tokens)
        .map((bucket) => ({ ...bucket, tokens: bucket.tokens * scale }))
    }

    // ---- footer: rounds/steps · speed · output · cache hit · cost · context ----
    const footer = registerSafely("footer slot (prompt.footer.status)", () => context.ui.slot({
      append: "prompt.footer.status",
      render: () => {
        refreshTheme()
        const data = snapshot()
        if (!data) return null
        const parts = [
          `${data.rounds}轮/${data.steps}步`,
          data.tps ? `${data.tps.toFixed(0)}t/s` : undefined,
          `输出${compact(data.output)}`,
          `缓存${formatPercent(data.cacheSessionPct)}`,
          data.showCost && data.cost > 0 ? formatCost(data.cost) : undefined,
          `上下文${formatPercent(data.pct)}`,
        ].filter(Boolean)
        return (
          <text fg={muted} wrapMode="none">
            {parts.join(" · ")}
          </text>
        )
      },
    }), warnOnce)

    // ---- sidebar: line chart + composition strip + key numbers (34 cells wide) ----
    const SIDEBAR_WIDTH = 34
    const sidebar = registerSafely("sidebar slot (sidebar.content)", () => context.ui.slot({
      prepend: "sidebar.content",
      render: ({ sessionID }: { sessionID?: string }) => {
        refreshTheme()
        const data = snapshot()
        if (!data || (sessionID && sessionID !== data.sessionID)) return null
        const status = health(data)
        const sorted = composition(data)
        const shown = sorted.slice(0, 3)
        const shownSum = shown.reduce((sum, bucket) => sum + bucket.tokens, 0)
        const rest = sorted.length > 3 ? Math.max(0, data.used - shownSum) : 0
        const rawTiles = [
          ...shown.map((bucket) => ({
            label: BUCKET_LABELS[bucket.id] ?? bucket.id,
            short: BUCKET_SHORT[bucket.id] ?? bucket.id,
            value: bucket.tokens,
          })),
          ...(rest > 1 ? [{ label: "其他", short: "其他", value: rest }] : []),
        ].sort((a, b) => b.value - a.value)
        const tiles = rawTiles.map((tile, index) => ({ ...tile, color: palette(index) }))
        const widths = allocateWidths(tiles.map((tile) => tile.value), SIDEBAR_WIDTH)
        const shares = percentShares(tiles.map((tile) => tile.value))
        return (
          <box flexDirection="column" flexShrink={0}>
            <box flexDirection="row">
              <text fg={base} wrapMode="none">{"上下文 "}</text>
              <text fg={status.fg} wrapMode="none">{`${formatPercent(data.pct)} · ${status.label}`}</text>
            </box>
            <text fg={muted} wrapMode="none">{`${compact(data.used)} / ${compact(data.limit)} tokens`}</text>
            <text fg={faint} wrapMode="none"> </text>
            {chartRows(data.spark, SIDEBAR_WIDTH, 4, { chart: palette(0), label: muted, axis: border })}
            <text fg={faint} wrapMode="none"> </text>
            <text fg={base} wrapMode="none">{clip(`构成 · 已用 ${compact(data.used)}`, SIDEBAR_WIDTH)}</text>
            {tiles.length > 0 ? (
              <>
                <box flexDirection="row">
                  {tiles.map((tile, index) =>
                    widths[index] > 0 ? (
                      <text fg={tile.color} wrapMode="none">
                        {"▂".repeat(widths[index])}
                      </text>
                    ) : null,
                  )}
                </box>
                {[0, 1].map((row) => {
                  const pair = tiles.slice(row * 2, row * 2 + 2)
                  if (pair.length === 0) return null
                  return (
                    <box flexDirection="row">
                      {pair.map((tile, col) => {
                        const index = row * 2 + col
                        return (
                          <>
                            {col > 0 ? <text fg={faint} wrapMode="none">{"   "}</text> : null}
                            <text fg={tile.color} wrapMode="none">{"● "}</text>
                            <text fg={base} wrapMode="none">{padRight(clip(tile.short, 6), 6)}</text>
                            <text fg={muted} wrapMode="none">{padLeft(`${shares[index]}%`, 4)}</text>
                          </>
                        )
                      })}
                    </box>
                  )
                })}
              </>
            ) : (
              <text fg={faint} wrapMode="none">{"暂无构成数据"}</text>
            )}
            {data.isGo && data.go?.go ? (
              <>
                <text fg={faint} wrapMode="none"> </text>
                {([
                  ["Go 5h ", data.go.go.rolling],
                  ["Go 周 ", data.go.go.weekly],
                  ["Go 月 ", data.go.go.monthly],
                ] as Array<[string, GoMeter | undefined]>).map(([label, meter]) => {
                  const used = meterUsed(meter)
                  const cells = quotaCells(used, 16)
                  const fill = meter?.limited ? hue("red") : palette(0)
                  return (
                    <box flexDirection="row">
                      <text fg={muted} wrapMode="none">{label}</text>
                      {cells > 0 ? <text fg={fill} wrapMode="none">{"━".repeat(cells)}</text> : null}
                      {16 - cells > 0 ? <text fg={border} wrapMode="none">{"━".repeat(16 - cells)}</text> : null}
                      <text fg={muted} wrapMode="none">{padLeft(used === undefined ? "—" : `${used}%`, 5)}</text>
                    </box>
                  )
                })}
              </>
            ) : null}
          </box>
        )
      },
    }), warnOnce)

    // ---- detail panel: right side panel opened with /ctx ----
    const panelSlot = registerSafely("session panel slot (session.panel)", () => context.ui.slot({
      append: "session.panel",
      render: (panel: any) => {
        refreshTheme()
        if (panel?.name !== "usage.detail") return null
        const width = Math.max(46, Math.min(94, (panel?.width ?? 60) - 4))
        const data = snapshot()
        if (!data) {
          const message = notice()
          if (!message) return null
          return (
            <box flexDirection="column" flexShrink={0}>
              <text fg={muted} wrapMode="none">{clip(message, width)}</text>
              <text fg={faint} wrapMode="none">{clip("上下文、缓存与费用统计会在 OpenCode 恢复接口后自动出现。", width)}</text>
            </box>
          )
        }
        const status = health(data)
        const remaining = Math.max(0, data.limit - data.used)
        const barWidth = width - 8
        const filled = Math.max(0, Math.min(barWidth, Math.round(ratio(data.used, data.limit) * barWidth)))
        const triggerAt = data.trigger ? Math.max(0, Math.min(barWidth - 1, Math.round(ratio(data.trigger, data.limit) * barWidth))) : -1
        const preFilled = triggerAt >= 0 ? Math.min(filled, triggerAt) : filled
        const preEmpty = triggerAt >= 0 ? Math.max(0, triggerAt - filled) : 0
        const postFilled = triggerAt >= 0 ? Math.max(0, filled - triggerAt - 1) : 0
        const postEmpty = triggerAt >= 0 ? Math.max(0, barWidth - triggerAt - 1 - postFilled) : Math.max(0, barWidth - filled)
        const sorted = composition(data)
        const divider = "─".repeat(width)

        // Composition: bucket values are estimates, scaled to the measured `used`.
        const top = sorted.slice(0, 3)
        const rest = sorted.slice(3).reduce((sum, bucket) => sum + bucket.tokens, 0)
        const rawTiles = [
          ...top.map((bucket) => ({
            label: BUCKET_LABELS[bucket.id] ?? bucket.id,
            short: BUCKET_SHORT[bucket.id] ?? bucket.id,
            value: bucket.tokens,
          })),
          ...(rest > 1 ? [{ label: "其他", short: "其他", value: rest }] : []),
        ].sort((a, b) => b.value - a.value)
        const tileShares = percentShares(rawTiles.map((tile) => tile.value))
        const ordered = rawTiles.map((tile, index) => ({
          ...tile,
          color: palette(index),
          sub: `${compact(tile.value)} ${tileShares[index]}%`,
        }))
        const chips = [
          ...ordered.map((tile) => ({ label: tile.label, value: compact(tile.value), color: tile.color })),
          { label: "剩余", value: compact(remaining), color: faint },
        ]
        const sideLayout = width >= 72
        const listWidth = 26
        const mapWidth = sideLayout ? width - listWidth - 2 : width
        const mapHeight = 9
        const usedWidth = Math.max(1, Math.min(mapWidth - 1, Math.round((mapWidth - 1) * ratio(data.used, Math.max(1, data.limit)))))
        const asideWidth = mapWidth - usedWidth - 1
        const asideSub = compact(remaining)
        const list = ordered.length > 0 ? (
          <box flexDirection="column">
            {ordered.map((tile, index) => (
              <box flexDirection="row">
                <text fg={tile.color} wrapMode="none">{"● "}</text>
                <text fg={base} wrapMode="none">{padRight(clip(tile.label, 10), 10)}</text>
                <text fg={muted} wrapMode="none">{padLeft(compact(tile.value), 8)}</text>
                <text fg={muted} wrapMode="none">{padLeft(`${tileShares[index]}%`, 5)}</text>
              </box>
            ))}
            <box flexDirection="row">
              <text fg={faint} wrapMode="none">{"● "}</text>
              <text fg={muted} wrapMode="none">{padRight("剩余", 10)}</text>
              <text fg={muted} wrapMode="none">{padLeft(compact(remaining), 8)}</text>
              <text fg={muted} wrapMode="none">{padLeft(`${Math.round(ratio(remaining, data.limit) * 100)}%`, 5)}</text>
            </box>
          </box>
        ) : null
        return (
          <box flexDirection="column" flexShrink={0}>
            <box flexDirection="row">
              <text fg={base} wrapMode="none">{"用量详情"}</text>
              <text fg={faint} wrapMode="none">{"   esc 关闭"}</text>
            </box>
            <text fg={muted} wrapMode="none">{clip(data.model ?? "未知模型", width)}</text>
            <text fg={border} wrapMode="none">{divider}</text>

            <text fg={base} wrapMode="none">{"上下文窗口"}</text>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">{"已用 "}</text>
              <text fg={base} wrapMode="none">{`${data.used.toLocaleString()} / ${data.limit.toLocaleString()}`}</text>
              <text fg={status.fg} wrapMode="none">{`  ${formatPercent(data.pct)} · ${status.label}`}</text>
            </box>
            <box flexDirection="row">
              {preFilled > 0 ? <text fg={palette(0)} wrapMode="none">{"━".repeat(preFilled)}</text> : null}
              {triggerAt >= 0 ? (
                <>
                  {preEmpty > 0 ? <text fg={border} wrapMode="none">{"━".repeat(preEmpty)}</text> : null}
                  <text fg={base} wrapMode="none">{"|"}</text>
                  {postFilled > 0 ? <text fg={palette(0)} wrapMode="none">{"━".repeat(postFilled)}</text> : null}
                  {postEmpty > 0 ? <text fg={border} wrapMode="none">{"━".repeat(postEmpty)}</text> : null}
                </>
              ) : postEmpty > 0 ? (
                <text fg={border} wrapMode="none">{"━".repeat(postEmpty)}</text>
              ) : null}
            </box>
            <text fg={muted} wrapMode="none">
              {clip(`自动压缩线 ${data.trigger ? compact(data.trigger) : "—"} · 剩余 ${compact(remaining)}（${formatPercent(ratio(remaining, data.limit) * 100)}）`, width)}
            </text>

            <text fg={faint} wrapMode="none"> </text>
            <text fg={base} wrapMode="none">{`上下文增长 · 近 ${data.spark.length} 步`}</text>
            <text fg={faint} wrapMode="none">{clip(`每步 = 该步实际发出的提示词 token`, width)}</text>
            {chartRows(data.spark, width, 4, { chart: palette(0), label: muted, axis: border })}

            <text fg={border} wrapMode="none">{divider}</text>
            <text fg={base} wrapMode="none">{`窗口构成 · ${compact(data.limit)} tokens`}</text>
            <text fg={faint} wrapMode="none">{clip(`面积 = token 数，灰色为未使用空间`, width)}</text>
            {ordered.length > 0 ? (
              sideLayout ? (
                <box flexDirection="row">
                  <box flexDirection="column">
                    {treemap(ordered, mapWidth, mapHeight, { asideWidth })}
                  </box>
                  <text fg={border} wrapMode="none">{"| "}</text>
                  <box flexDirection="column">{list}</box>
                </box>
              ) : (
                <>
                  {treemap(ordered, mapWidth, mapHeight, {
                    asideWidth,
                    asideLabel: "剩余",
                    asideSub,
                  })}
                  {legend(chips, width)}
                </>
              )
            ) : (
              <text fg={faint} wrapMode="none">{"暂无构成数据"}</text>
            )}

            <text fg={border} wrapMode="none">{divider}</text>
            <text fg={base} wrapMode="none">{"本次会话累计"}</text>
            <text fg={muted} wrapMode="none">{clip(`新增输入 ${compact(data.newInput)} · 输出 ${compact(data.output)} · 推理 ${compact(data.reasoning)}`, width)}</text>
            <text fg={muted} wrapMode="none">{clip(`缓存读 ${compact(data.cacheRead)} · 缓存写 ${compact(data.cacheWrite)} · 未命中 ${data.misses} 次`, width)}</text>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">{"缓存命中 "}</text>
              <text fg={hue("green")} wrapMode="none">{formatPercent(data.cacheSessionPct)}</text>
              <text fg={faint} wrapMode="none">{clip(`（最近一次 ${formatPercent(data.cacheLastPct)}）`, Math.max(0, width - 14))}</text>
            </box>
            <text fg={muted} wrapMode="none">{clip(`${data.rounds} 轮 · ${data.steps} 步 · ${data.tps ? `${data.tps.toFixed(1)} tok/s` : "速率 —"}`, width)}</text>
            {(() => {
              const compaction = `压缩 ${data.compactionCount} 次${data.compacted ? " · 当前已压缩" : ""}`
              const fee = data.showCost ? `费用 ${formatCost(data.cost)}` : undefined
              const text = [fee, compaction].filter(Boolean).join(" · ")
              return (
                <text fg={muted} wrapMode="none">
                  {clip(text, width)}
                </text>
              )
            })()}
            {data.isGo ? (
              <>
                <text fg={base} wrapMode="none">
                  {clip(`OpenCode Go 官方额度${data.go?.workspace?.name ? ` · ${data.go.workspace.name}` : ""}`, width)}
                </text>
                {data.go?.go ? (
                  ([
                    ["5 小时", data.go.go.rolling],
                    ["本周", data.go.go.weekly],
                    ["本月", data.go.go.monthly],
                  ] as Array<[string, GoMeter | undefined]>).map(([label, meter]) => {
                    const used = meterUsed(meter)
                    const barCells = 16
                    const cells = quotaCells(used, barCells)
                    const fill = meter?.limited ? hue("red") : palette(0)
                    const state =
                      used === undefined
                        ? "—"
                        : meter?.limited
                          ? `已用 ${used}% · 已用尽`
                          : `已用 ${used}% · 剩 ${100 - used}%`
                    const reset = meter?.resetsAt ? ` · ${formatReset(meter.resetsAt)} 重置` : ""
                    return (
                      <box flexDirection="row">
                        <text fg={muted} wrapMode="none">{padRight(label, 7)}</text>
                        {cells > 0 ? <text fg={fill} wrapMode="none">{"━".repeat(cells)}</text> : null}
                        {barCells - cells > 0 ? <text fg={border} wrapMode="none">{"━".repeat(barCells - cells)}</text> : null}
                        <text fg={muted} wrapMode="none">{clip(`  ${state}${reset}`, Math.max(0, width - 25))}</text>
                      </box>
                    )
                  })
                ) : (
                  <text fg={faint} wrapMode="none">{clip("未登录 OpenCode Console 或额度暂不可用", width)}</text>
                )}
              </>
            ) : null}

            <text fg={faint} wrapMode="none"> </text>
            <text fg={faint} wrapMode="none">{clip("说明 · 缓存命中 = 缓存读 / 全部输入 · 构成按估算占比折算", width)}</text>
            <text fg={faint} wrapMode="none">{clip("说明 · 速率 = (输出+推理) / 生成耗时（不含工具时间）", width)}</text>
          </box>
        )
      },
    }), warnOnce)

    // /ctx needs both the panel service and the keymap service. Either one missing only
    // removes the command; the footer and sidebar slots keep working.
    let keymap: unknown
    if (capabilities.panel) {
      keymap = registerSafely(
        "keymap layer (/ctx command)",
        () =>
          context.keymap.layer(() => ({
            mode: "global",
            commands: [
              {
                id: "usage.panel",
                title: "用量详情",
                group: "Usage",
                palette: true,
                slash: { name: "ctx", aliases: ["tokens"] },
                run: () => {
                  const active = context.ui.panel.current()
                  if (active?.name === "usage.detail") return context.ui.panel.close()
                  return context.ui.panel.open("usage.detail")
                },
              },
              {
                id: "usage.detail.close",
                title: "关闭用量详情",
                group: "Usage",
                bind: "escape",
                enabled: () => context.ui.panel.current()?.name === "usage.detail",
                run: () => context.ui.panel.close(),
              },
            ],
          })),
        warnOnce,
      )
    } else {
      warnOnce("ui.panel API (/ctx command)")
    }

    // Event-driven refreshes are an optimization; the timer still polls without data.listen.
    const unlisten = registerSafely(
      "event listener (data.listen)",
      () =>
        context.data.listen((input: any) => {
          const type = input?.details?.type
          if (
            type === "message.updated" ||
            type === "message.part.updated" ||
            type === "session.updated" ||
            type === "session.execution.succeeded" ||
            type === "session.idle"
          ) {
            scheduleTick()
          }
        }),
      warnOnce,
    )

    onCleanup(() => {
      disposed = true
      clearInterval(timer)
      if (scheduledTick) clearTimeout(scheduledTick)
      for (const handle of [footer, sidebar, panelSlot, keymap, unlisten]) toDisposer(handle)()
    })
  },
}
