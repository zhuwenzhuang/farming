// Minimal build-time shim for Zod schema declarations in shared/*.ts when docs-site
// passes an in-memory mock adapter directly to KanbanSurface (zero HTTP schema parsing needed).
function makeChain(): any {
  const fn: any = (..._args: unknown[]) => chain
  const chain: any = new Proxy(fn, {
    get(_target, prop) {
      if (prop === 'parse') return (v: unknown) => v
      if (prop === 'safeParse') return (v: unknown) => ({ success: true, data: v })
      if (prop === 'then') return undefined
      return chain
    },
    apply() {
      return chain
    },
  })
  return chain
}

export const z: any = makeChain()
export default z
