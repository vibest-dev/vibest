import { useRouter } from "expo-router"

import { needYou, waitingIn } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { newAgentHref } from "../routes.ts"
import { Button, EmptyState, Screen } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export function StartScreen() {
  const router = useRouter()
  const { state, home } = useHome()
  const connected = state.environments.some(({ status }) => status === "connected")
  const waiting = waitingIn(home)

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
        title={waiting === 0 ? "No agent open" : needYou(waiting)}
      >
        {state.projects.length === 0 ? null : (
          <Button disabled={!connected} icon={ICONS.add} onPress={() => router.push(newAgentHref())}>
            New agent
          </Button>
        )}
      </EmptyState>
    </Screen>
  )
}
