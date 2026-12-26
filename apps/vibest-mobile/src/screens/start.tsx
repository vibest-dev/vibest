import { useRouter } from "expo-router"

import { waitingIn } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { newAgentHref } from "../routes.ts"
import { Button, EmptyState, Screen } from "../ui.tsx"
import { useHome } from "../use-home.ts"
import { AttentionScreen } from "./attention.tsx"

export function StartScreen() {
  const router = useRouter()
  const { state, home, loading } = useHome()

  if (waitingIn(home) > 0) return <AttentionScreen />

  const facts = [
    { count: home.working.length, says: "working" },
    { count: home.finished.length, says: "finished" },
  ]
    .flatMap(({ count, says }) => (count === 0 ? [] : `${count} ${says}`))
    .join(", ")

  return (
    <Screen>
      <EmptyState
        icon={ICONS.chats}
        text={facts === "" ? undefined : facts}
        title={state.note === "" && !loading && state.sessions.length > 0 ? "Nothing needs you" : "No agent open"}
      >
        {state.projects.length === 0 ? null : (
          <Button icon={ICONS.add} onPress={() => router.push(newAgentHref())}>
            New agent
          </Button>
        )}
      </EmptyState>
    </Screen>
  )
}
