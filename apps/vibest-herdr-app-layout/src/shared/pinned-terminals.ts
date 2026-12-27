import type { terminals } from "herdr"

type Terminals = ReturnType<typeof terminals>

export const isPinned = ({ labels }: Terminals[number]): boolean => Boolean(labels?.["herdr.pinned"])

export const pinnedTerminals = (all: Terminals): Set<string> =>
  new Set(all.flatMap((terminal) => (isPinned(terminal) ? [terminal.address] : [])))
