import type { ReactNode } from "react"

export const pushed: string[] = []

export const went = { back: 0 }

const go = (href: string) => pushed.push(href)

const router = { push: go, replace: go, dismissTo: go, back: () => void (went.back += 1) }

export const useRouter = () => router

interface Options {
  readonly headerSearchBarOptions?: {
    readonly onChangeText: (event: { nativeEvent: { text: string } }) => void
  }
}

interface Search {
  type: (text: string) => void
}

export const search: Search = { type: () => undefined }

const navigation = {
  setOptions: ({ headerSearchBarOptions: bar }: Options) => {
    if (bar !== undefined) search.type = (text) => bar.onChangeText({ nativeEvent: { text } })
  },
}

export const useHeaderHeight = () => 0

export const useIsFocused = () => true

export const useNavigation = () => navigation

export const usePathname = () => "/"

export const Stack = {
  Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
}
