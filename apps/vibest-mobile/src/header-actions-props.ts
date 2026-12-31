import type { ActionIcon } from "./icon.tsx"

export interface HeaderAction {
  readonly label: string
  readonly icon: ActionIcon
  readonly onPress: () => void
  readonly disabled?: boolean
}

export interface HeaderActionsProps {
  readonly left?: HeaderAction
  readonly right?: HeaderAction
  readonly demo?: () => void
}
