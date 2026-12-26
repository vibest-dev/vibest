import type { IconName } from "./icon.tsx"

export interface HeaderAction {
  readonly label: string
  readonly icon: Extract<IconName, object>
  readonly onPress: () => void
}

export interface HeaderActionsProps {
  readonly left?: HeaderAction
  readonly right?: HeaderAction
  readonly demo?: () => void
}
