import assert from "node:assert/strict"
import test from "node:test"

import {
  detectUsageHost,
  errorText,
  registerSafely,
  resolveContextUsage,
  resolveMessageList,
  resolveUsageLimits,
  toDisposer,
} from "../compat.ts"

test("context usage resolver prefers experimental.session and keeps the SDK receiver", () => {
  const seen: any[] = []
  const current = {
    contextUsage(input: any) {
      seen.push({ receiver: this, input })
      return { window: { measured: 1, limit: 2 } }
    },
  }
  const legacy = {
    contextUsage() {
      throw new Error("should not be chosen")
    },
  }
  const context = { client: { experimental: { session: current }, session: legacy } }
  const resolved = resolveContextUsage(context)
  assert.equal(resolved?.path, "client.experimental.session.contextUsage")
  assert.deepEqual(resolved?.call({ sessionID: "ses_1" }), { window: { measured: 1, limit: 2 } })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].receiver, current)
  assert.deepEqual(seen[0].input, { sessionID: "ses_1" })
})

test("context usage resolver accepts a promoted stable session namespace and rejects non-callables", async () => {
  const stable = {
    async contextUsage(input: any) {
      return { sessionID: input.sessionID }
    },
  }
  const resolved = resolveContextUsage({ client: { session: stable } })
  assert.equal(resolved?.path, "client.session.contextUsage")
  assert.deepEqual(await resolved?.call({ sessionID: "ses_2" }), { sessionID: "ses_2" })

  assert.equal(resolveContextUsage({ client: { experimental: { session: { contextUsage: null } } } }), undefined)
  assert.equal(resolveContextUsage(undefined), undefined)
  assert.equal(
    resolveContextUsage({
      get client() {
        throw new Error("client unavailable")
      },
    }),
    undefined,
  )
})

test("usage limits resolver uses experimental first and falls back to the deprecated top-level alias", () => {
  const legacy = {
    limits(input: any) {
      return { go: { rolling: { percent: 11 } }, input }
    },
  }
  const onlyLegacy = resolveUsageLimits({ client: { usage: legacy } })
  assert.equal(onlyLegacy?.path, "client.usage.limits")
  assert.deepEqual(onlyLegacy?.call({ location: { directory: "/w" } }), {
    go: { rolling: { percent: 11 } },
    input: { location: { directory: "/w" } },
  })

  const experimental = {
    limits() {
      return { go: { rolling: { percent: 44 } } }
    },
  }
  const both = resolveUsageLimits({ client: { experimental: { usage: experimental }, usage: legacy } })
  assert.equal(both?.path, "client.experimental.usage.limits")
  assert.equal(both?.call({ location: {} }).go.rolling.percent, 44)
  assert.equal(resolveUsageLimits({ client: {} }), undefined)
})

test("message list resolver keeps message.list first and tolerates a future session.message placement", () => {
  const calls: any[] = []
  const primary = {
    list(input: any) {
      calls.push(["primary", this, input])
      return { data: [], cursor: {} }
    },
  }
  const primaryRef = resolveMessageList({ client: { message: primary, session: { message: { list() {} } } } })
  assert.equal(primaryRef?.path, "client.message.list")
  primaryRef?.call({ sessionID: "ses_1", type: "user", limit: 200 })
  assert.equal(calls[0][1], primary)

  const secondary = {
    list() {
      return { data: [] }
    },
  }
  const secondaryRef = resolveMessageList({ client: { session: { message: secondary } } })
  assert.equal(secondaryRef?.path, "client.session.message.list")
  assert.deepEqual(secondaryRef?.call({}), { data: [] })
  assert.equal(resolveMessageList({}), undefined)
})

test("host capability probe reports missing surfaces without throwing", () => {
  assert.deepEqual(detectUsageHost({}), {
    uiSlot: false,
    keymapLayer: false,
    dataListen: false,
    panel: false,
    contextUsage: false,
    usageLimits: false,
    messageList: false,
  })
  const full = detectUsageHost({
    ui: {
      slot() {},
      panel: { current() {}, open() {}, close() {} },
    },
    keymap: { layer() {} },
    data: { listen() {} },
    client: {
      experimental: {
        session: { contextUsage() {} },
        usage: { limits() {} },
      },
      message: { list() {} },
    },
  })
  assert.deepEqual(Object.values(full), Array(7).fill(true))
  const partial = detectUsageHost({ ui: { slot() {}, panel: { current() {} } } })
  assert.equal(partial.uiSlot, true)
  assert.equal(partial.panel, false)
})

test("registerSafely isolates throwing registrations and returns successful values", () => {
  const warnings: Array<{ label: string; error: unknown }> = []
  const onWarning = (label: string, error: unknown) => warnings.push({ label, error })
  assert.equal(
    registerSafely(
      "slot",
      () => {
        throw new Error("renamed target")
      },
      onWarning,
    ),
    undefined,
  )
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].label, "slot")
  assert.equal(errorText(warnings[0].error), "renamed target")
  assert.equal(registerSafely("ok", () => 42, onWarning), 42)
  assert.equal(warnings.length, 1)
  assert.equal(errorText("plain failure"), "plain failure")
  assert.equal(errorText(undefined), "unavailable")
})

test("toDisposer normalizes functions and object handles, ignores absent handles, and swallows teardown errors", () => {
  let calls = 0
  toDisposer(() => void (calls += 1))()
  const objectHandle = {
    dispose() {
      calls += 1
      assert.equal(this, objectHandle)
    },
  }
  toDisposer(objectHandle)()
  let unsubscribed = 0
  toDisposer({ unsubscribe: () => void (unsubscribed += 1) })()
  toDisposer(undefined)()
  toDisposer({})()
  toDisposer(() => {
    throw new Error("already closed")
  })()
  toDisposer({
    dispose() {
      throw new Error("already closed")
    },
  })()
  assert.equal(calls, 2)
  assert.equal(unsubscribed, 1)
})
