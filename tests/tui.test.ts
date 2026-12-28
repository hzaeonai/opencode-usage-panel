import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import ts from "typescript"

import * as compat from "../compat.ts"

type VNode = string | number | null | undefined | boolean | VNode[] | { type: any; props: any; children: VNode[] }

const __testJsx = (type: any, props: any, ...children: VNode[]) => ({ type, props: props ?? {}, children })
const __testFragment = (props: any, ...children: VNode[]) => ({ type: "fragment", props: props ?? {}, children })

function textOf(node: VNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (node && typeof node === "object" && "children" in node) return textOf(node.children)
  return ""
}

function loadTuiPlugin() {
  const source = readFileSync(new URL("../tui.tsx", import.meta.url), "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      jsxFactory: "__testJsx",
      jsxFragmentFactory: "__testFragment",
      esModuleInterop: true,
    },
    reportDiagnostics: true,
  })
  assert.deepEqual(
    (output.diagnostics ?? []).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")),
    [],
  )

  const cleanups: Array<() => void> = []
  const solid = {
    createSignal<T>(initial: T) {
      let value = initial
      return [
        () => value,
        (next: T | ((previous: T) => T)) => {
          value = typeof next === "function" ? (next as (previous: T) => T)(value) : next
        },
      ]
    },
    onCleanup(callback: () => void) {
      cleanups.push(callback)
    },
  }
  let activeTheme: any = {}
  const pluginTui = {
    usePlugin: () => ({ theme: activeTheme }),
  }
  const module = { exports: {} as any }
  const requireStub = (id: string) => {
    if (id === "solid-js") return solid
    if (id === "@opencode/plugin/tui") return pluginTui
    if (id === "./compat.ts") return compat
    throw new Error(`unexpected import in tui.tsx: ${id}`)
  }
  const run = new Function("require", "module", "exports", "__testJsx", "__testFragment", output.outputText)
  run(requireStub, module, module.exports, __testJsx, __testFragment)
  return {
    plugin: module.exports.default,
    setTheme(theme: any) {
      activeTheme = theme
    },
    runCleanup() {
      for (const callback of cleanups.splice(0)) callback()
    },
  }
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(`timed out waiting for ${label}`)
}

function createHost() {
  const sessionID = "ses_usage"
  const slots: any[] = []
  const layers: any[] = []
  const listeners: Array<(input: any) => void> = []
  const usageCalls: Array<{ receiver: unknown; input: any }> = []
  const limitCalls: Array<{ receiver: unknown; input: any }> = []
  const legacyLimitCalls: Array<{ receiver: unknown; input: any }> = []
  const messageCalls: any[] = []
  const syncCalls: string[] = []
  let activePanel: string | undefined

  const payload = {
    window: {
      measured: 12000,
      limit: 100000,
      compactionTrigger: 80000,
      lastOutput: 1000,
      lastReasoning: 500,
      model: { id: "claude-x", providerID: "anthropic" },
    },
    cache: {
      last: { input: 1000, cacheRead: 4000, cacheWrite: 500 },
      session: { input: 1000, cacheRead: 4000, cacheWrite: 500 },
      misses: 1,
    },
    buckets: [
      { id: "shell", tokens: 3000, count: 2 },
      { id: "reasoning", tokens: 2000, count: 1 },
    ],
    steps: [{ prompt: 12000 }, { prompt: 13500 }],
    throughSeq: 4,
  }
  const session = {
    id: sessionID,
    model: { providerID: "anthropic", id: "claude-x" },
    tokens: { input: 2000, output: 3000, reasoning: 1000, cache: { read: 8000, write: 200 } },
    time: { idle: 0, updated: 1000 },
  }

  const experimentalSession = {
    async contextUsage(this: unknown, input: any) {
      usageCalls.push({ receiver: this, input })
      return payload
    },
  }
  const experimentalUsage = {
    async limits(this: unknown, input: any) {
      limitCalls.push({ receiver: this, input })
      return { go: { rolling: { percent: 22 }, weekly: { percent: 33 }, monthly: { percent: 44 } } }
    },
  }
  const legacyUsage = {
    async limits(this: unknown, input: any) {
      legacyLimitCalls.push({ receiver: this, input })
      return { go: { rolling: { percent: 11 }, weekly: { percent: 44 }, monthly: { percent: 45 } } }
    },
  }
  const messageApi = {
    async list(this: unknown, request: any) {
      assert.equal(this, messageApi)
      messageCalls.push(request)
      if (request.type === "user") return { data: [{ id: "u1", type: "user" }], cursor: {} }
      return {
        data: [{ id: "a1", type: "assistant", time: { completed: 1 }, model: { providerID: "anthropic", id: "claude-x" } }],
        cursor: {},
      }
    },
  }

  const host: any = {
    sessionID,
    slots,
    layers,
    listeners,
    usageCalls,
    limitCalls,
    legacyLimitCalls,
    messageCalls,
    syncCalls,
    experimentalSession,
    experimentalUsage,
    legacyUsage,
    messageApi,
    payload,
    session,
    get activePanel() {
      return activePanel
    },
    set activePanel(next: string | undefined) {
      activePanel = next
    },
    context: {
      location: { directory: "/workspace", workspaceID: null },
      theme: {},
      data: {
        listen(handler: (input: any) => void) {
          listeners.push(handler)
          return () => {
            host.disposed.push("listen")
          }
        },
        location: {
          default: () => ({ directory: "/workspace", workspaceID: null }),
          model: {
            list: () => [],
            sync: async () => undefined,
          },
        },
        session: {
          get: (id: string) => (id === sessionID ? session : undefined),
          message: {
            list: () => [],
            sync: async (id: string) => {
              syncCalls.push(id)
            },
          },
        },
      },
      ui: {
        router: {
          current: () => ({ type: "session", sessionID }),
        },
        slot(claim: any) {
          slots.push(claim)
          return () => {
            host.disposed.push(`slot:${claim.append ?? claim.prepend ?? "unknown"}`)
          }
        },
        panel: {
          current: () => (activePanel ? { name: activePanel, sessionID } : undefined),
          open(name: string) {
            activePanel = name
            return true
          },
          close() {
            activePanel = undefined
          },
        },
      },
      keymap: {
        layer(factory: () => any) {
          layers.push(factory())
          return () => {
            host.disposed.push("keymap")
          }
        },
      },
      client: {
        message: messageApi,
        experimental: {
          session: experimentalSession,
          usage: experimentalUsage,
        },
        usage: legacyUsage,
      },
    },
    disposed: [] as string[],
  }
  return host
}

function renderSlot(host: any, placement: "append" | "prepend", target: string, props?: any): VNode {
  const claim = host.slots.find((candidate: any) => candidate[placement] === target)
  if (!claim) return undefined
  return claim.render(props)
}

async function withCapturedErrors<T>(run: (logged: string[]) => Promise<T> | T): Promise<T> {
  const logged: string[] = []
  const original = console.error
  console.error = (...parts: unknown[]) => {
    logged.push(parts.map(String).join(" "))
  }
  try {
    return await run(logged)
  } finally {
    console.error = original
  }
}

test("current host renders footer, sidebar and /ctx detail from the experimental client", async () => {
  const host = createHost()
  const loaded = loadTuiPlugin()
  try {
    loaded.plugin.setup(host.context)
    await waitFor(() => textOf(renderSlot(host, "append", "prompt.footer.status")).includes("上下文"), "footer snapshot")
    assert.equal(host.usageCalls.length, 1)
    assert.equal(host.usageCalls[0].receiver, host.experimentalSession)
    assert.deepEqual(host.usageCalls[0].input, { sessionID: host.sessionID })
    assert.equal(host.limitCalls.length, 0)
    assert.equal(host.legacyLimitCalls.length, 0)

    const footer = textOf(renderSlot(host, "append", "prompt.footer.status"))
    assert.equal(footer, "1轮/1步 · 输出3k · 缓存78.4% · 上下文13.5%")

    const sidebar = textOf(renderSlot(host, "prepend", "sidebar.content", { sessionID: host.sessionID }))
    assert.match(sidebar, /上下文 13\.5% · 健康/)
    assert.match(sidebar, /13\.5k \/ 100k tokens/)
    assert.match(sidebar, /构成 · 已用 13\.5k/)
    assert.match(sidebar, /Shell/)

    const panel = textOf(
      renderSlot(host, "append", "session.panel", {
        name: "usage.detail",
        width: 86,
        sessionID: host.sessionID,
      }),
    )
    assert.match(panel, /上下文窗口/)
    assert.match(panel, /本次会话累计/)
    assert.match(panel, /1轮 \/ 1步|1 轮|轮\/步|1轮/)
    assert.equal(renderSlot(host, "append", "session.panel", { name: "other.panel", width: 86 }), null)

    assert.equal(host.layers.length, 1)
    const commands = host.layers[0].commands
    assert.deepEqual(
      commands.map((command: any) => command.id),
      ["usage.panel", "usage.detail.close"],
    )
    assert.deepEqual(commands[0].slash, { name: "ctx", aliases: ["tokens"] })
    commands[0].run()
    assert.equal(host.activePanel, "usage.detail")
    assert.equal(commands[1].enabled(), true)
    commands[0].run()
    assert.equal(host.activePanel, undefined)
    assert.equal(commands[1].enabled(), false)

    assert.equal(host.listeners.length, 1)
    const before = host.usageCalls.length
    host.session.time.updated = 2000
    host.listeners[0]({ details: { type: "message.updated" } })
    await waitFor(() => host.usageCalls.length > before, "event-driven refresh")
  } finally {
    loaded.runCleanup()
  }
})

test("legacy usage.limits alias keeps OpenCode Go quota visible when the experimental path is absent", async () => {
  const host = createHost()
  host.payload.window.model = { id: "deepseek-v4.1-flash", providerID: "opencode-go" }
  host.session.model = { providerID: "opencode-go", id: "deepseek-v4.1-flash" }
  delete host.context.client.experimental.usage

  const loaded = loadTuiPlugin()
  try {
    await withCapturedErrors(() => {
      loaded.plugin.setup(host.context)
      return Promise.resolve()
    })
    await waitFor(() => textOf(renderSlot(host, "append", "prompt.footer.status")).includes("上下文"), "footer snapshot")
    await waitFor(() => host.legacyLimitCalls.length === 1, "legacy limits call")
    assert.equal(host.limitCalls.length, 0)
    assert.equal(host.legacyLimitCalls[0].receiver, host.legacyUsage)
    assert.deepEqual(host.legacyLimitCalls[0].input, { location: host.context.location })

    const sidebar = textOf(renderSlot(host, "prepend", "sidebar.content", { sessionID: host.sessionID }))
    assert.match(sidebar, /Go 5h/)
    assert.match(sidebar, /11%/)
    assert.match(sidebar, /44%/)
    assert.match(sidebar, /45%/)

    const panel = textOf(
      renderSlot(host, "append", "session.panel", {
        name: "usage.detail",
        width: 90,
        sessionID: host.sessionID,
      }),
    )
    assert.match(panel, /已用 11%/)
    assert.match(panel, /已用 44%/)
    assert.match(panel, /已用 45%/)
  } finally {
    loaded.runCleanup()
  }
})

test("missing context usage APIs leave footer/sidebar hidden but show a clear notice in /ctx", async () => {
  const host = createHost()
  delete host.context.client.experimental.session
  delete host.context.client.session
  const loaded = loadTuiPlugin()
  try {
    await withCapturedErrors(async (logged) => {
      loaded.plugin.setup(host.context)
      assert.equal(host.usageCalls.length, 0)
      const panel = renderSlot(host, "append", "session.panel", {
        name: "usage.detail",
        width: 86,
        sessionID: host.sessionID,
      })
      const panelText = textOf(panel)
      assert.match(panelText, /未提供会话上下文用量接口/)
      assert.match(panelText, /用量面板已暂停/)
      assert.equal(renderSlot(host, "append", "prompt.footer.status"), null)
      assert.equal(renderSlot(host, "prepend", "sidebar.content", { sessionID: host.sessionID }), null)
      assert.ok(logged.some((line) => line.includes("session context usage API unavailable")))
    })
  } finally {
    loaded.runCleanup()
  }
})

test("a renamed footer slot target does not prevent sidebar registration or timer polling", async () => {
  const host = createHost()
  const originalSlot = host.context.ui.slot
  let failed = false
  host.context.ui.slot = (claim: any) => {
    if (!failed && claim.append === "prompt.footer.status") {
      failed = true
      throw new Error("slot prompt.footer.status was removed")
    }
    return originalSlot(claim)
  }
  const loaded = loadTuiPlugin()
  try {
    await withCapturedErrors(async (logged) => {
      assert.doesNotThrow(() => loaded.plugin.setup(host.context))
      assert.deepEqual(
        host.slots.map((claim: any) => claim.append ?? claim.prepend),
        ["sidebar.content", "session.panel"],
      )
      // The initial tick still polls even though no event listener was needed to trigger it.
      await waitFor(
        () => textOf(renderSlot(host, "prepend", "sidebar.content", { sessionID: host.sessionID })).includes("上下文"),
        "sidebar snapshot via polling",
      )
      assert.ok(logged.some((line) => line.includes("footer slot (prompt.footer.status) unavailable")))
      assert.ok(logged.some((line) => line.includes("slot prompt.footer.status was removed")))
    })
  } finally {
    loaded.runCleanup()
  }
})

test("missing keymap, panel, data.listen and message.list only remove those features", async () => {
  const host = createHost()
  delete host.context.keymap
  delete host.context.ui.panel
  delete host.context.data.listen
  delete host.context.client.message
  delete host.context.client.session
  delete host.context.data.session.message
  const loaded = loadTuiPlugin()
  try {
    await withCapturedErrors(async (logged) => {
      assert.doesNotThrow(() => loaded.plugin.setup(host.context))
      assert.equal(host.slots.length, 3)
      assert.equal(host.layers.length, 0)
      assert.equal(host.listeners.length, 0)
      await waitFor(() => textOf(renderSlot(host, "append", "prompt.footer.status")).includes("上下文"), "footer snapshot")
      // Full-session paging is unavailable, so counts fall back to the visible window instead of crashing refresh.
      const footer = textOf(renderSlot(host, "append", "prompt.footer.status"))
      assert.match(footer, /0轮\/0步/)
      assert.match(footer, /上下文13\.5%/)
      assert.ok(logged.some((line) => line.includes("ui.panel API (/ctx command) unavailable")))
      assert.ok(logged.some((line) => line.includes("event listener (data.listen) unavailable")))
      assert.ok(logged.some((line) => line.includes("message list API unavailable")))
    })
  } finally {
    loaded.runCleanup()
  }
})

test("missing ui.slot disables setup cleanly without commands, listeners, or thrown errors", async () => {
  const host = createHost()
  delete host.context.ui.slot
  const loaded = loadTuiPlugin()
  try {
    await withCapturedErrors(async (logged) => {
      assert.doesNotThrow(() => loaded.plugin.setup(host.context))
      assert.equal(host.slots.length, 0)
      assert.equal(host.layers.length, 0)
      assert.equal(host.listeners.length, 0)
      assert.equal(host.usageCalls.length, 0)
      assert.ok(logged.some((line) => line.includes("host ui.slot is unavailable")))
    })
  } finally {
    loaded.runCleanup()
  }
})

test("cleanup accepts function, dispose-object, unsubscribe-object and close-object handles", async () => {
  const host = createHost()
  const disposed: string[] = []
  host.context.ui.slot = (claim: any) => {
    if (claim.append === "prompt.footer.status") {
      return {
        dispose() {
          disposed.push("footer")
        },
      }
    }
    if (claim.prepend === "sidebar.content") {
      return () => disposed.push("sidebar")
    }
    return {
      unsubscribe() {
        disposed.push("panel")
      },
    }
  }
  host.context.keymap.layer = (factory: () => any) => {
    void factory()
    return {
      close() {
        disposed.push("keymap")
      },
    }
  }
  host.context.data.listen = () => () => disposed.push("listen")
  const loaded = loadTuiPlugin()
  loaded.plugin.setup(host.context)
  await waitFor(() => host.usageCalls.length >= 1, "initial refresh")
  loaded.runCleanup()
  assert.deepEqual(disposed.sort(), ["footer", "keymap", "listen", "panel", "sidebar"])
})
