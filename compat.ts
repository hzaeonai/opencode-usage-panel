/**
 * Host adapters for the OpenCode TUI usage plugin.
 *
 * Usage data is only diagnostic: a renamed command surface, event bus, or
 * experimental SDK method must hide/degrade one feature rather than abort TUI
 * plugin setup. Every lookup here is duck-typed against the live context.
 */

export type AnyRecord = Record<string, any>

export const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === "object" && value !== null

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return typeof error === "string" ? error : "unavailable"
}

export interface MethodRef {
  readonly path: string
  call(...args: any[]): any
}

/**
 * Resolve the first callable dot-path and keep its owning receiver so SDK
 * methods that depend on `this` keep working when called from a wrapper.
 */
export function resolveMethod(root: unknown, paths: readonly string[]): MethodRef | undefined {
  for (const path of paths) {
    try {
      const parts = path.split(".")
      let owner: any = root
      for (let index = 0; index < parts.length - 1; index += 1) {
        if (owner === null || owner === undefined) break
        owner = owner[parts[index]]
      }
      const fn = owner?.[parts[parts.length - 1]]
      if (typeof fn === "function") {
        return { path, call: (...args: any[]) => fn.apply(owner, args) }
      }
    } catch {
      // A throwing getter counts as unavailable; try the next candidate path.
    }
  }
  return undefined
}

/**
 * Experimental client APIs move between namespaces within a major release.
 * Prefer the current documented path, then known/older placements.
 */
export function resolveContextUsage(context: unknown): MethodRef | undefined {
  return resolveMethod(context, ["client.experimental.session.contextUsage", "client.session.contextUsage"])
}

export function resolveUsageLimits(context: unknown): MethodRef | undefined {
  return resolveMethod(context, ["client.experimental.usage.limits", "client.usage.limits"])
}

export function resolveMessageList(context: unknown): MethodRef | undefined {
  return resolveMethod(context, ["client.message.list", "client.session.message.list"])
}

export interface UsageHostCapabilities {
  uiSlot: boolean
  keymapLayer: boolean
  dataListen: boolean
  panel: boolean
  contextUsage: boolean
  usageLimits: boolean
  messageList: boolean
}

function hasFunction(root: unknown, path: readonly string[]): boolean {
  try {
    let current: any = root
    for (const part of path) {
      if (current === null || current === undefined) return false
      current = current[part]
    }
    return typeof current === "function"
  } catch {
    return false
  }
}

export function detectUsageHost(context: unknown): UsageHostCapabilities {
  return {
    uiSlot: hasFunction(context, ["ui", "slot"]),
    keymapLayer: hasFunction(context, ["keymap", "layer"]),
    dataListen: hasFunction(context, ["data", "listen"]),
    panel: ["current", "open", "close"].every((name) => hasFunction(context, ["ui", "panel", name])),
    contextUsage: Boolean(resolveContextUsage(context)),
    usageLimits: Boolean(resolveUsageLimits(context)),
    messageList: Boolean(resolveMessageList(context)),
  }
}

/** Run one optional registration, reporting and isolating its failure. */
export function registerSafely<T>(
  label: string,
  register: () => T,
  onWarning?: (label: string, error: unknown) => void,
): T | undefined {
  try {
    return register()
  } catch (error) {
    onWarning?.(label, error)
    return undefined
  }
}

/**
 * Normalize cleanup handles across host versions: older TUI surfaces return an
 * unsubscribe function, newer object APIs may return { dispose() }.
 */
export function toDisposer(handle: unknown): () => void {
  if (typeof handle === "function") {
    return () => {
      try {
        ;(handle as () => void)()
      } catch {
        // Cleanup is best-effort while the TUI or plugin generation is tearing down.
      }
    }
  }
  if (isRecord(handle)) {
    for (const key of ["dispose", "unsubscribe", "close"]) {
      const fn = handle[key]
      if (typeof fn === "function") {
        return () => {
          try {
            fn.call(handle)
          } catch {
            // See above.
          }
        }
      }
    }
  }
  return () => undefined
}
