import { type ReactNode, useReducer } from "react"

export const pushed: string[] = []

export const went = { back: 0 }

const go = (href: string) => pushed.push(href)

const router = {
  push: go,
  replace: go,
  dismissTo: go,
  dismissAll: () => undefined,
  canDismiss: () => false,
  back: () => void (went.back += 1),
}

export const useRouter = () => router

export const useLocalSearchParams = () => ({})

interface Options {
  readonly headerSearchBarOptions?: {
    readonly placeholder?: string
    readonly onChangeText: (event: { nativeEvent: { text: string } }) => void
  }
}

interface Search {
  placeholder: string | undefined
  type: (text: string) => void
}

export const search: Search = { placeholder: undefined, type: () => undefined }

const navigation = {
  setOptions: (options: Options) => {
    if (!("headerSearchBarOptions" in options)) return
    const bar = options.headerSearchBarOptions

    search.placeholder = bar?.placeholder
    search.type = bar === undefined ? () => undefined : (text) => bar.onChangeText({ nativeEvent: { text } })
  },
}

export const useHeaderHeight = () => 0

export const useIsFocused = () => true

export const useNavigation = () => navigation

export const path = { now: "/" }

export const usePathname = () => path.now

export const tabs = {
  key: "tabs",
  index: 0,
  routes: [{ name: "(home)" }, { name: "attention" }, { name: "projects" }, { name: "automation" }],
}

const drawn = new Set<() => void>()

export const useRootNavigationState = () => {
  const [, draw] = useReducer((times: number) => times + 1, 0)

  drawn.add(draw)

  return { routes: [{ state: { routes: [{ state: tabs }] } }] }
}

export const TabActions = { jumpTo: (name: string) => ({ type: "JUMP_TO", payload: { name } }) }

const container = {
  dispatch: ({ payload, target }: ReturnType<typeof TabActions.jumpTo> & { target?: string }) => {
    if (target !== tabs.key) return

    tabs.index = tabs.routes.findIndex(({ name }) => name === payload.name)

    for (const draw of drawn) draw()
  },
}

export const useNavigationContainerRef = () => container

export const Stack = {
  Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
}
