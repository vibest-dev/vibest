import { Stack } from "expo-router"

import type { HeaderAction, HeaderActionsProps } from "./header-actions-props.ts"
import { useListPlace } from "./list-place.ts"

function Placed({ action, placement }: { action: HeaderAction | undefined; placement: "left" | "right" }) {
  if (action === undefined) return null

  return (
    <Stack.Toolbar placement={placement}>
      <Stack.Toolbar.Button accessibilityLabel={action.label} icon={action.icon.ios} onPress={action.onPress} />
    </Stack.Toolbar>
  )
}

export function HeaderActions({ left, right }: HeaderActionsProps) {
  if (useListPlace() !== null) return null

  return (
    <>
      <Placed action={left} placement="left" />
      <Placed action={right} placement="right" />
    </>
  )
}
