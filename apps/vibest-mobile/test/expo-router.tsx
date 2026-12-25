import type { ReactNode } from "react"

export const pushed: string[] = []

const go = (href: string) => pushed.push(href)

const router = { push: go, replace: go, dismissTo: go, back: () => undefined }

export const useRouter = () => router

const navigation = { setOptions: () => undefined }

export const useHeaderHeight = () => 0

export const useIsFocused = () => true

export const useNavigation = () => navigation

export const usePathname = () => "/"

export const Stack = {
  Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
}
