import { useRouter } from "expo-router"

import { needYou, waitingIn } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { newAgentHref } from "../routes.ts"
import { Button, EmptyState, Screen } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export function StartScreen() {
  const router = useRouter()
  const { state, home, loading } = useHome()
  const waiting = waitingIn(home)
  const calm = state.note === "" && !loading && state.sessions.length > 0 ? "Nothing needs you" : "No agent open"

  const facts = [
    { count: home.working.length, says: "working" },
    { count: home.finished.length, says: "finished" },
  ]
    .flatMap(({ count, says }) => (count === 0 ? [] : `${count} ${says}`))
    .join(", ")

  return (
    <Screen>
      <EmptyState
        icon={waiting === 0 ? ICONS.chats : ICONS.attention}
        text={facts === "" ? undefined : facts}
        title={waiting === 0 ? calm : needYou(waiting)}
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
