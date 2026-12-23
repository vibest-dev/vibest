export interface TitledTab {
  readonly index: number
  readonly name: string
  readonly named: boolean
}

export interface TitledPane {
  readonly terminal: string | null
  readonly title: string
  readonly program?: { readonly key: string; readonly name: string; readonly agent: boolean }
}

const leading = (s: string): string => s.replace(/^[^\p{L}\p{N}]+/u, "").trim()
const looksLikePath = (s: string): boolean => /^[~/]|^[A-Za-z]:\\/.test(s) || s.includes("@")

export const threadTitle = (tab: TitledTab, tabPanes: readonly TitledPane[]): string => {
  if (tab.named) return tab.name
  const lead = tabPanes.find((p) => p.program?.agent) ?? tabPanes.find((p) => p.terminal) ?? tabPanes[0]
  const raw = (lead?.title ?? "").trim()
  const live = leading(raw)

  if (live && live !== lead?.terminal && !looksLikePath(raw) && live.toLowerCase() !== lead?.program?.key) return live

  return lead?.program?.agent ? lead.program.name : `Terminal ${tab.index}`
}
