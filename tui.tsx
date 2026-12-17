import { createSignal, onCleanup } from "solid-js"
import { usePlugin } from "@opencode/plugin/tui"

/**
 * OpenCode TUI usage panel.
 *
 * - prompt footer: rounds/steps · speed · output tokens · cache hit · cost · context %
 * - sidebar (prepended): braille line chart, composition strip + legend, key session stats
 * - /ctx: right-side detail panel with the full window treemap and session breakdown
 *
 * Sources
 * - context window + composition: GET /api/experimental/session/:id/context/usage
 * - session totals (tokens, cost): context.data.session.get(sessionID)
 * - rounds/steps: context.client.message.list({ sessionID, type, limit })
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

type GoMeter = { percent?: number; limited?: boolean; resetsAt?: number }

type GoLimits = {
  workspace?: { id?: string; name?: string; usageURL?: string }
  go?: { rolling?: GoMeter; weekly?: GoMeter; monthly?: GoMeter } | null
}

type Snapshot = {
  sessionID: string
  model?: string
  providerID?: string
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
  spark: number[]
  capacity?: number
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

// Remaining quota = 100 - used; round `used` first so 1% used never reads as 100% left.
const goMeterLeft = (meter?: GoMeter) => {
  if (!meter || !Number.isFinite(meter.percent)) return undefined
  const used = Math.max(0, Math.min(100, Math.round(meter.percent as number)))
  return 100 - used
}

const meterShort = (meter: GoMeter | undefined, label: string) => {
  if (!meter || !Number.isFinite(meter.percent)) return `${label} —`
  if (meter.limited) return `${label} 已用尽`
  return `${label} 剩 ${goMeterLeft(meter)}%`
}

const meterSummary = (meter: GoMeter | undefined) => {
  if (!meter || !Number.isFinite(meter.percent)) return "—"
  const used = Math.max(0, Math.min(100, Math.round(meter.percent as number)))
  const reset = meter.resetsAt ? ` · ${formatReset(meter.resetsAt)} 重置` : ""
  const state = meter.limited ? "已用尽" : `剩 ${100 - used}%`
  return `已用 ${used}% · ${state}${reset}`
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

// Same throughput the built-in message header shows: output + reasoning tokens of the
// current turn divided by the summed generation window (firstToken -> streamed) per step.
// It is a generation speed, not wall-clock: tool execution and queueing are excluded.
const turnTps = (messages: any[]) => {
  if (!Array.isArray(messages) || messages.length === 0) return undefined
  let target = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.type === "assistant") {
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
    const started = Number.isFinite(time.firstToken) ? time.firstToken : time.created
    milliseconds += Math.max(0, time.streamed - started)
    tokens += (message?.tokens?.output ?? 0) + (message?.tokens?.reasoning ?? 0)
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

const fillBar = (value: number, max: number, width: number) => {
  const filled = Math.max(0, Math.min(width, Math.round(ratio(value, max) * width)))
  return { filled, head: "█".repeat(filled), tail: "░".repeat(Math.max(0, width - filled)) }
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
 * Squarified treemap: areas are proportional to values, rows are laid along the
 * shorter side so tiles stay close to square. Returns one rect per value.
 */
/**
 * Band treemap: split values into rows (max three per row, no row above ~45% of the
 * area), then divide each row horizontally. Every tile's area stays proportional to
 * its token count while rows keep a readable height for labels.
 */
const squarify = (values: number[], width: number, height: number): Rect[] => {
  const rects: Rect[] = []
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total <= 0 || width <= 0 || height <= 0) return rects
  const bands: Array<{ values: number[]; sum: number }> = []
  let index = 0
  while (index < values.length) {
    const band: number[] = []
    let sum = 0
    while (index + band.length < values.length && band.length < 3) {
      const value = values[index + band.length]
      if (band.length > 0 && (sum + value) / total > 0.6) break
      band.push(value)
      sum += value
    }
    if (band.length === 0) {
      band.push(values[index])
      sum = values[index]
    }
    bands.push({ values: band, sum })
    index += band.length
  }

  let y = 0
  bands.forEach((band, bandIndex) => {
    const isLast = bandIndex === bands.length - 1
    const share = band.sum / total
    const bandHeight = isLast
      ? height - y
      : Math.max(1, Math.min(height - y - (bands.length - bandIndex - 1), Math.round(height * share)))
    let x = 0
    band.values.forEach((value, position) => {
      const isLastTile = position === band.values.length - 1
      const tileWidth = isLastTile
        ? width - x
        : Math.max(1, Math.min(width - x - (band.values.length - position - 1), Math.round((width * value) / band.sum)))
      if (tileWidth > 0 && bandHeight > 0) rects.push({ x, y, w: tileWidth, h: bandHeight })
      x += tileWidth
    })
    y += bandHeight
  })
  return rects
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
  sessionCost: number,
  counts: { rounds: number; steps: number },
  recent: any[],
  models: any[],
  limits?: GoLimits,
): Snapshot => {
  const window = payload.window
  const used = (window?.measured ?? 0) + (window?.lastOutput ?? 0) + (window?.lastReasoning ?? 0)
  const limit = window?.limit ?? 0
  const steps = payload.steps ?? []
  const cache = payload.cache

  const tps = turnTps(recent)

  const prompts = steps.map((step) => Math.max(0, step.prompt ?? 0)).filter((value) => value > 0)
  const avgPrompt = prompts.length > 0 ? prompts.reduce((sum, value) => sum + value, 0) / prompts.length : 0
  const remaining = Math.max(0, limit - used - (window?.reserve ?? 0))
  const capacity = avgPrompt > 0 && remaining > 0 ? Math.floor(remaining / avgPrompt) : undefined

  // Current provider: the context window's model, falling back to the newest assistant message.
  const lastAssistant = recent.find((message: any) => message?.type === "assistant" && message?.model)
  const providerID = window?.model?.providerID ?? lastAssistant?.model?.providerID
  const isGo = providerID === "opencode-go"

  // Session cost: use the host-reported message cost when present; otherwise fall back to
  // the model's price table (OpenCode Go bills a subscription so its messages report 0).
  let computedCost = 0
  for (const message of recent) {
    if (message?.type !== "assistant") continue
    const reported = Number(message?.cost)
    if (Number.isFinite(reported) && reported > 0) {
      computedCost += reported
      continue
    }
    const table = findModel(models, message?.model?.providerID, message?.model?.id)?.cost
    if (!priceTableUsable(table)) continue
    computedCost += costForTokens(table, messageTokens(message))
  }
  const cost = recent.length > 0 ? computedCost : Math.max(0, Number(sessionCost) || 0)
  const showCost = isGo || cost > 0
  const go =
    limits && typeof limits === "object"
      ? { workspace: limits.workspace, go: limits.go ?? undefined }
      : undefined

  return {
    sessionID,
    model: window?.model
      ? `${window.model.providerID}/${window.model.id}${window.model.variant ? `#${window.model.variant}` : ""}`
      : undefined,
    providerID,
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
    rounds: counts.rounds,
    steps: counts.steps || steps.length,
    cost,
    showCost,
    go,
    tps,
    buckets: (payload.buckets ?? []).filter((bucket) => bucket.tokens > 0),
    spark: prompts.slice(-16),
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
    let surface: any
    let surfaceHex = bgHex
    let faintHex = bgHex
    let emptyBg = bgHex

    // One-hue ramp ordered by size: darkest (light theme) / lightest (dark theme) first.
    // Lightness carries the ranking, so the bar reads as one unit instead of four
    // coloured blocks, and it stays readable with any colour vision deficiency.
    const LIGHT_RAMP = ["#3674a5", "#4c86b5", "#6498c3", "#7eaacf", "#99bcdb", "#b3cee7"]
    const DARK_RAMP = ["#c9e2f7", "#adcfed", "#92bde2", "#77abd7", "#6198c6", "#4f86b3"]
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
        live = (usePlugin() as any)?.theme ?? setupTheme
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
      surface = theme.background?.raised?.base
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
        const api = context.client?.experimental?.usage?.limits
        if (typeof api !== "function" || !location) return undefined
        const result = await api({ location })
        const value = result?.data ?? result
        return value && typeof value === "object" ? (value as GoLimits) : undefined
      } catch {
        return undefined
      }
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
        const location = currentLocation()
        const models = await loadModels(location)
        const providerID = payload.window.model?.providerID ?? session?.model?.providerID
        const limits = providerID === "opencode-go" ? await loadGoLimits(location) : undefined
        if (disposed) return
        const recent = context.data?.session?.message?.list?.(sessionID) ?? []
        setSnapshot(
          buildSnapshot(sessionID, payload, totals, session?.cost ?? 0, { rounds, steps }, recent, models, limits),
        )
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
      const key = `${sessionID}|${session?.model?.providerID ?? ""}|${session?.model?.id ?? ""}|${session?.tokens?.input ?? 0}|${session?.tokens?.output ?? 0}|${session?.tokens?.cache?.read ?? 0}|${session?.time?.idle ?? 0}|${session?.time?.updated ?? 0}`
      if (key === lastKey) return
      void refresh(sessionID, key)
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
      const rects = squarify(items.map((item) => item.value), mapWidth, height)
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
        if (w >= 4 && h >= 2 && text) {
          paint(grid, rect.x + 1, rect.y, text, labelFor(item.color), w - 2)
          if (h >= 3 && item.sub && charWidth(item.sub) <= w - 2) {
            paint(grid, rect.x + 1, rect.y + 1, item.sub, muted, w - 2)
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

    // ---- footer: rounds/steps · speed · output · cache hit · cost · context ----
    const footer = context.ui.slot({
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
          data.cost > 0 ? formatCost(data.cost) : undefined,
          `上下文 ${formatPercent(data.pct)}`,
        ].filter(Boolean)
        return (
          <text fg={muted} wrapMode="none">
            {parts.join(" · ")}
          </text>
        )
      },
    })

    // ---- sidebar: line chart + composition treemap + key numbers (34 cells wide) ----
    const SIDEBAR_WIDTH = 34
    const sidebar = context.ui.slot({
      prepend: "sidebar.content",
      render: ({ sessionID }: { sessionID?: string }) => {
        refreshTheme()
        const data = snapshot()
        if (!data || (sessionID && sessionID !== data.sessionID)) return null
        const status = health(data)
        const sorted = [...data.buckets].sort((a, b) => b.tokens - a.tokens)
        const colorFor = new Map<string, any>()
        sorted.forEach((bucket, index) => colorFor.set(bucket.id, palette(index)))
        const shown = sorted.slice(0, 3)
        const shownSum = shown.reduce((sum, bucket) => sum + bucket.tokens, 0)
        const rest = Math.max(0, data.used - shownSum)
        const remaining = Math.max(0, data.limit - data.used)
        const high = data.spark.length > 0 ? Math.max(...data.spark) : 0
        const low = data.spark.length > 0 ? Math.min(...data.spark) : 0
        const tiles = [
          ...shown.map((bucket) => ({
            label: BUCKET_LABELS[bucket.id] ?? bucket.id,
            value: bucket.tokens,
            color: colorFor.get(bucket.id) ?? faint,
          })),
          ...(rest > 1 ? [{ label: "其他", value: rest, color: palette(3) }] : []),
        ]
        const total = Math.max(1, tiles.reduce((sum, tile) => sum + tile.value, 0))
        return (
          <box flexDirection="column" flexShrink={0}>
            <box flexDirection="row">
              <text fg={base} wrapMode="none">{"上下文 "}</text>
              <text fg={status.fg} wrapMode="none">{`${formatPercent(data.pct)} · ${status.label}`}</text>
            </box>
            <text fg={muted} wrapMode="none">{`${compact(data.used)} / ${compact(data.limit)} tokens`}</text>
            <text fg={faint} wrapMode="none"> </text>
            {chartRows(data.spark, SIDEBAR_WIDTH, 4, { chart: palette(0), label: muted, axis: border })}
            <text fg={faint} wrapMode="none">{clip(`近${data.spark.length}步 · 高 ${compact(high)} 低 ${compact(low)}`, SIDEBAR_WIDTH)}</text>
            <text fg={faint} wrapMode="none"> </text>
            <text fg={base} wrapMode="none">{clip(`构成 · 已用 ${compact(data.used)}`, SIDEBAR_WIDTH)}</text>
            {tiles.length > 0 ? (
              <>
                {[0, 1].map(() => (
                  <box flexDirection="row">
                    {tiles.map((tile, index) => {
                      const before = tiles.slice(0, index).reduce((sum, item) => sum + item.value, 0)
                      const after = before + tile.value
                      const start = Math.round((before / total) * SIDEBAR_WIDTH)
                      const end = index === tiles.length - 1 ? SIDEBAR_WIDTH : Math.round((after / total) * SIDEBAR_WIDTH)
                      return (
                        <text fg={tile.color} wrapMode="none">
                          {"█".repeat(Math.max(1, end - start))}
                        </text>
                      )
                    })}
                  </box>
                ))}
                {tiles.map((tile) => (
                  <box flexDirection="row">
                    <text fg={tile.color} wrapMode="none">{"● "}</text>
                    <text fg={base} wrapMode="none">{padRight(clip(tile.label, 10), 10)}</text>
                    <text fg={muted} wrapMode="none">{padLeft(compact(tile.value), 6)}</text>
                    <text fg={faint} wrapMode="none">{padLeft(`${Math.round(ratio(tile.value, data.used) * 100)}%`, 5)}</text>
                  </box>
                ))}
              </>
            ) : (
              <text fg={faint} wrapMode="none">{"暂无构成数据"}</text>
            )}
            <text fg={muted} wrapMode="none">{clip(`剩余 ${compact(remaining)} · ${formatPercent(ratio(remaining, data.limit) * 100)} 可用`, SIDEBAR_WIDTH)}</text>
            <text fg={faint} wrapMode="none"> </text>
            <text fg={muted} wrapMode="none">{clip(`缓存命中 ${formatPercent(data.cacheSessionPct)} · 读 ${compact(data.cacheRead)}`, SIDEBAR_WIDTH)}</text>
            {data.showCost ? (
              <text fg={muted} wrapMode="none">{clip(`费用 ${formatCost(data.cost)}${data.isGo ? " · Go 计价" : ""}`, SIDEBAR_WIDTH)}</text>
            ) : null}
            {data.isGo && data.go?.go ? (
              <>
                <text fg={muted} wrapMode="none">{clip(`Go 额度 ${meterShort(data.go.go.rolling, "5h")}`, SIDEBAR_WIDTH)}</text>
                <text fg={muted} wrapMode="none">{clip(`${meterShort(data.go.go.weekly, "周")} · ${meterShort(data.go.go.monthly, "月")}`, SIDEBAR_WIDTH)}</text>
              </>
            ) : null}
            <text fg={muted} wrapMode="none">{`${data.rounds} 轮 · ${data.steps} 步 · ${data.tps ? `${data.tps.toFixed(0)} tok/s` : "—"}`}</text>
          </box>
        )
      },
    })

    // ---- detail panel: right side panel opened with /ctx ----
    const panelSlot = context.ui.slot({
      append: "session.panel",
      render: (panel: any) => {
        refreshTheme()
        const data = snapshot()
        if (panel?.name !== "usage.detail" || !data) return null
        const width = Math.max(46, Math.min(94, (panel?.width ?? 60) - 4))
        const status = health(data)
        const remaining = Math.max(0, data.limit - data.used)
        const barWidth = width - 8
        const main = fillBar(data.used, data.limit, barWidth)
        const triggerAt = data.trigger ? Math.max(0, Math.min(barWidth, Math.round(ratio(data.trigger, data.limit) * barWidth))) : -1
        const sorted = [...data.buckets].sort((a, b) => b.tokens - a.tokens)
        const colorFor = new Map<string, any>()
        sorted.forEach((bucket, index) => colorFor.set(bucket.id, palette(index)))
        const high = data.spark.length > 0 ? Math.max(...data.spark) : 0
        const low = data.spark.length > 0 ? Math.min(...data.spark) : 0
        const divider = "─".repeat(width)

        // Treemap covers the whole window: buckets plus the unused remainder.
        const mapWidth = width
        const mapHeight = 13
        const usedWidth = Math.max(28, Math.min(width - 22, Math.round((width - 1) * ratio(data.used, Math.max(1, data.limit)))))
        const asideWidth = width - usedWidth - 1
        const mapArea = usedWidth * mapHeight
        const tiles: Array<{ label: string; value: number; sub?: string; color: any; muted?: boolean }> = []
        let other = 0
        sorted.forEach((bucket, index) => {
          const cells = (bucket.tokens / Math.max(1, data.limit)) * mapArea
          if (index < 4 && cells >= 10) {
            tiles.push({
              label: BUCKET_LABELS[bucket.id] ?? bucket.id,
              short: BUCKET_SHORT[bucket.id] ?? bucket.id,
              value: bucket.tokens,
              sub: `${compact(bucket.tokens)} ${Math.round(ratio(bucket.tokens, data.used) * 100)}%`,
              color: colorFor.get(bucket.id) ?? faint,
            })
          } else {
            other += bucket.tokens
          }
        })
        if (other > 1) tiles.push({ label: "其他", value: other, sub: compact(other), color: palette(tiles.length) })
        const ordered = [...tiles].sort((a, b) => b.value - a.value)
        const chips = [
          ...ordered.map((tile) => ({ label: tile.label, value: compact(tile.value), color: tile.color })),
          { label: "剩余", value: compact(remaining), color: faint },
        ]
        return (
          <box flexDirection="column" flexShrink={0}>
            <box flexDirection="row">
              <text fg={base} wrapMode="none">{"用量详情"}</text>
              <text fg={faint} wrapMode="none">{"   esc 关闭"}</text>
            </box>
            <text fg={faint} wrapMode="none">{clip(data.model ?? "未知模型", width)}</text>
            <text fg={border} wrapMode="none">{divider}</text>

            <text fg={base} wrapMode="none">{"上下文窗口"}</text>
            <box flexDirection="row">
              <text fg={muted} wrapMode="none">{"已用 "}</text>
              <text fg={base} wrapMode="none">{`${data.used.toLocaleString()} / ${data.limit.toLocaleString()}`}</text>
              <text fg={status.fg} wrapMode="none">{`  ${formatPercent(data.pct)} · ${status.label}`}</text>
            </box>
            <box flexDirection="row">
              <text fg={status.fg} wrapMode="none">{triggerAt > 0 ? main.head.slice(0, triggerAt) : main.head}</text>
              {triggerAt > 0 ? <text fg={palette(3)} wrapMode="none">{"│"}</text> : null}
              <text fg={faint} wrapMode="none">{triggerAt > 0 ? main.tail.slice(1) : main.tail}</text>
            </box>
            <text fg={muted} wrapMode="none">
              {clip(`自动压缩线 ${data.trigger ? compact(data.trigger) : "—"} · 剩余 ${compact(remaining)}（${formatPercent(ratio(remaining, data.limit) * 100)}）`, width)}
            </text>

            <text fg={faint} wrapMode="none"> </text>
            <text fg={base} wrapMode="none">{`上下文增长 · 近 ${data.spark.length} 步`}</text>
            <text fg={faint} wrapMode="none">{clip(`每步 = 该步实际发出的提示词 token`, width)}</text>
            {chartRows(data.spark, width, 5, { chart: palette(0), label: muted, axis: border })}
            <text fg={faint} wrapMode="none">{clip(`高 ${compact(high)} · 低 ${compact(low)}`, width)}</text>

            <text fg={border} wrapMode="none">{divider}</text>
            <text fg={base} wrapMode="none">{`窗口构成 · ${compact(data.limit)} tokens`}</text>
            <text fg={faint} wrapMode="none">{clip(`面积 = token 数，灰色为未使用空间`, width)}</text>
            {ordered.length > 0 ? (
              treemap(ordered, mapWidth, mapHeight, {
                asideWidth,
                asideLabel: "剩余空间",
                asideSub: `${compact(remaining)} · ${formatPercent(ratio(remaining, data.limit) * 100)} 可用`,
              })
            ) : (
              <text fg={faint} wrapMode="none">{"暂无构成数据"}</text>
            )}
            {legend(chips, width)}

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
              const fee = data.showCost ? `费用 ${formatCost(data.cost)}${data.isGo ? "（Go 计价）" : ""}` : undefined
              const text = [fee, compaction].filter(Boolean).join(" · ")
              return (
                <text fg={muted} wrapMode="none">
                  {clip(text, width)}
                </text>
              )
            })()}
            {data.isGo && data.go?.go ? (
              <>
                <text fg={base} wrapMode="none">
                  {clip(
                    `${data.go?.workspace?.name ? `OpenCode Go · ${data.go.workspace.name}` : "OpenCode Go"} · 5 小时 ${meterSummary(data.go.go.rolling)}`,
                    width,
                  )}
                </text>
                <text fg={muted} wrapMode="none">{clip(`本周 ${meterSummary(data.go.go.weekly)}`, width)}</text>
                <text fg={muted} wrapMode="none">{clip(`本月 ${meterSummary(data.go.go.monthly)}`, width)}</text>
              </>
            ) : data.isGo ? (
              <text fg={faint} wrapMode="none">{clip("OpenCode Go 额度 · 未登录 Console 或暂不可用", width)}</text>
            ) : null}

            <text fg={faint} wrapMode="none"> </text>
            <text fg={faint} wrapMode="none">{clip("说明 · 缓存命中 = 缓存读 / 全部输入", width)}</text>
            <text fg={faint} wrapMode="none">{clip("说明 · 速率 = (输出+推理) / 生成耗时，与内置一致", width)}</text>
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
    }))

    const unlisten = context.data.listen((input: any) => {
      const type = input?.details?.type
      if (
        type === "message.updated" ||
        type === "message.part.updated" ||
        type === "session.updated" ||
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
