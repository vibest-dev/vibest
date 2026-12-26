import { useQuery } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { useIsFocused } from "expo-router/react-navigation"
import { useState } from "react"

import { useAppOpen } from "../app-open.ts"
import { ICONS } from "../icon.tsx"
import { useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"
import { DockCard } from "./card.tsx"
import { Sideways } from "./sideways.tsx"
import { Spinner } from "./spinner.tsx"

const LINES = 40

const AGAIN = 3000

const ESCAPE = String.fromCharCode(27)

const SEQUENCE = new RegExp(
  `${ESCAPE}(?:\\[[0-9;?]*[@-~]|\\][^${ESCAPE}\\u0007]*(?:\\u0007|${ESCAPE}\\\\)|[@-Z\\\\^_])`,
  "g",
)

const withoutEdges = (text: string) => {
  const lines = text
    .replace(SEQUENCE, "")
    .split("\n")
    .map((line) => line.trimEnd())

  const from = lines.findIndex((line) => line !== "")
  const to = lines.findLastIndex((line) => line !== "")

  return lines.slice(Math.max(0, from), to + 1).join("\n")
}

export function TerminalCard({
  sessionId,
  environmentId,
  agent,
}: {
  sessionId: string
  environmentId: string
  agent: string
}) {
  const theme = useTheme()
  const { api } = useApp()
  const [open, setOpen] = useState(true)
  const appOpen = useAppOpen()
  const watched = useIsFocused() && appOpen

  const { data, isError } = useQuery({
    queryKey: ["screen", environmentId, sessionId],
    queryFn: () => api.screen({ sessionId, environmentId }, LINES),
    enabled: open && watched,
    refetchInterval: AGAIN,
    staleTime: 0,
  })

  return (
    <DockCard
      fromEnd
      icon={ICONS.command}
      onToggle={() => setOpen(!open)}
      open={open}
      title={`${agent} is waiting in its terminal`}
    >
      {data === undefined && !isError ? <Spinner /> : null}
      {data === undefined ? null : (
        <Sideways>
          <Txt kind="mono" maxFontSizeMultiplier={1.6} selectable>
            {withoutEdges(data)}
          </Txt>
        </Sideways>
      )}
      <Txt color={theme.mutedForeground} kind="footnote">
        {isError ? "Couldn't read the terminal. " : ""}Answer it on the computer. The chat goes on here.
      </Txt>
    </DockCard>
  )
}
