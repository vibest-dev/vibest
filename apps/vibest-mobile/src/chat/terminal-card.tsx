import { useQuery } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { useState } from "react"
import { ActivityIndicator, ScrollView } from "react-native"

import { ICONS } from "../icon.tsx"
import { useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"
import { plainText } from "./ansi.ts"
import { DockCard } from "./card.tsx"

const LINES = 40

const AGAIN = 3000

const withoutEdges = (text: string) => {
  const lines = plainText(text)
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

  const { data, isError } = useQuery({
    queryKey: ["screen", environmentId, sessionId],
    queryFn: () => api.screen({ sessionId, environmentId }, LINES),
    refetchInterval: AGAIN,
    staleTime: 0,
  })

  return (
    <DockCard
      icon={ICONS.command}
      onToggle={() => setOpen(!open)}
      open={open}
      title={`${agent} waits for you in its terminal`}
    >
      {data === undefined && !isError ? <ActivityIndicator size="small" /> : null}
      {data === undefined ? null : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Txt kind="mono" maxFontSizeMultiplier={1.6} selectable>
            {withoutEdges(data)}
          </Txt>
        </ScrollView>
      )}
      <Txt color={theme.mutedForeground} kind="footnote">
        {isError ? "Couldn't read the terminal. " : ""}Answer it on the computer. The conversation goes on here.
      </Txt>
    </DockCard>
  )
}
