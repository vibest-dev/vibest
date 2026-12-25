export const pushed: string[] = []

const router = { push: (href: string) => pushed.push(href), back: () => undefined }

export const useRouter = () => router

const navigation = { setOptions: () => undefined }

export const useHeaderHeight = () => 0

export const useIsFocused = () => true

export const useNavigation = () => navigation
