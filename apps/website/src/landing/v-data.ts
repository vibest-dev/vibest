import { allHarnesses, type Harness } from "./HarnessSprite"

export type BlockState = "on" | "rest" | "gone" | "bare"

export interface BlockDefinition {
  readonly row: number
  readonly col: number
  readonly who: Harness
  readonly name: string
  readonly delay: string
}

export const vBlocks: readonly BlockDefinition[] = [
  { row: 1, col: 1, who: "pi", name: "Speed test", delay: "0s" },
  { row: 1, col: 2, who: "claude", name: "Cart", delay: "-0.7s" },
  { row: 1, col: 5, who: "claude", name: "Payment", delay: "-0.4s" },
  { row: 1, col: 6, who: "antigravity", name: "Help pages", delay: "-0.1s" },
  { row: 2, col: 1, who: "opencode", name: "Load test", delay: "-0.8s" },
  { row: 2, col: 2, who: "grok", name: "Catalog", delay: "-0.5s" },
  { row: 2, col: 5, who: "opencode", name: "Checkout page", delay: "-0.2s" },
  { row: 2, col: 6, who: "pi", name: "Review", delay: "-0.9s" },
  { row: 3, col: 2, who: "antigravity", name: "Plant photos", delay: "-0.6s" },
  { row: 3, col: 3, who: "pi", name: "Stock levels", delay: "-0.3s" },
  { row: 3, col: 4, who: "grok", name: "Order emails", delay: "0s" },
  { row: 3, col: 5, who: "claude", name: "Delivery day", delay: "-0.7s" },
  { row: 4, col: 2, who: "grok", name: "Buy a plant", delay: "-0.4s" },
  { row: 4, col: 3, who: "opencode", name: "Price list", delay: "-0.1s" },
  { row: 4, col: 4, who: "pi", name: "Receipts", delay: "-0.8s" },
  { row: 4, col: 5, who: "antigravity", name: "Search", delay: "-0.5s" },
  { row: 5, col: 3, who: "grok", name: "Discounts", delay: "-0.2s" },
  { row: 5, col: 4, who: "claude", name: "Fast checkout", delay: "-0.9s" },
]

export const endStayIndices: ReadonlySet<number> = new Set([1, 7, 10, 14])

export const notesBlocks: readonly { readonly who: Harness; readonly delay: string }[] = [
  { who: "claude", delay: "0s" },
  { who: "pi", delay: "-0.125s" },
  { who: "grok", delay: "-0.25s" },
  { who: "opencode", delay: "-0.375s" },
  { who: "antigravity", delay: "-0.5s" },
  { who: "claude", delay: "-0.625s" },
  { who: "pi", delay: "-0.75s" },
  { who: "grok", delay: "-0.875s" },
]

export const herdrColumnBlocks: readonly { readonly who: Harness; readonly state: "on" | "rest" }[] = [
  { who: "claude", state: "on" },
  { who: "claude", state: "rest" },
  { who: "pi", state: "rest" },
  { who: "opencode", state: "on" },
  { who: "grok", state: "on" },
  { who: "pi", state: "on" },
  { who: "grok", state: "on" },
  { who: "opencode", state: "on" },
]

export const machineGroups: readonly {
  readonly label: string
  readonly blocks: readonly { readonly index: number; readonly who: Harness; readonly name: string }[]
}[] = [
  {
    label: "This Mac",
    blocks: [
      { index: 0, who: "claude", name: "Cart" },
      { index: 1, who: "opencode", name: "Checkout page" },
    ],
  },
  {
    label: "linux-box",
    blocks: [
      { index: 2, who: "opencode", name: "Load test" },
      { index: 3, who: "pi", name: "Speed test" },
    ],
  },
  {
    label: "mac-mini",
    blocks: [{ index: 4, who: "grok", name: "Catalog" }],
  },
]

export const needHarnesses: readonly Harness[] = ["claude", "grok", "pi", "antigravity", "opencode"]

export const vNeighbors: readonly (readonly number[])[] = vBlocks.map((block) => {
  const adjacent: number[] = []

  for (const [index, other] of vBlocks.entries()) {
    if (Math.abs(block.row - other.row) + Math.abs(block.col - other.col) === 1) adjacent.push(index)
  }

  return adjacent
})

const arrowDelta = (key: string): readonly [number, number] | undefined => {
  switch (key) {
    case "ArrowUp":
      return [-1, 0]
    case "ArrowDown":
      return [1, 0]
    case "ArrowLeft":
      return [0, -1]
    case "ArrowRight":
      return [0, 1]
    default:
      return undefined
  }
}

export const findNextBlock = (fromIndex: number, key: string): number | undefined => {
  const delta = arrowDelta(key)
  const origin = vBlocks[fromIndex]

  if (!delta || !origin) return undefined

  const [dr, dc] = delta
  let bestIndex: number | undefined
  let bestScore = Number.POSITIVE_INFINITY

  for (const [index, target] of vBlocks.entries()) {
    const onAxis = (target.row - origin.row) * dr + (target.col - origin.col) * dc

    if (onAxis <= 0) continue

    const offAxis = Math.abs((target.row - origin.row) * dc) + Math.abs((target.col - origin.col) * dr)
    const score = offAxis * 9 + onAxis

    if (score < bestScore) {
      bestScore = score
      bestIndex = index
    }
  }

  return bestIndex
}

export const pickReplacementHarness = (index: number, current: readonly Harness[]): Harness => {
  const own = current[index] ?? "claude"
  const neighbors = vNeighbors[index] ?? []
  const taken = new Set<Harness>()

  for (const neighbor of neighbors) {
    const neighborHarness = current[neighbor]

    if (neighborHarness) taken.add(neighborHarness)
  }

  const free: Harness[] = []
  const distinct: Harness[] = []

  for (const harness of allHarnesses) {
    if (harness === own) continue

    free.push(harness)

    if (!taken.has(harness)) distinct.push(harness)
  }

  const pool = distinct.length > 0 ? distinct : free

  return pool[Math.floor(Math.random() * pool.length)] ?? own
}
