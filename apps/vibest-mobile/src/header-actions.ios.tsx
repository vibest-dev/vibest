import { Stack } from "expo-router"

import type { HeaderAction, HeaderActionsProps } from "./header-actions-props.ts"

function Placed({ action, placement }: { action: HeaderAction | undefined; placement: "left" | "right" }) {
  if (action === undefined) return null

  return (
    <Stack.Toolbar placement={placement}>
      <Stack.Toolbar.Button accessibilityLabel={action.label} icon={action.icon.ios} onPress={action.onPress} />
    </Stack.Toolbar>
  )
}

export function HeaderActions({ left, right }: HeaderActionsProps) {
  return (
    <>
      <Placed action={left} placement="left" />
      <Placed action={right} placement="right" />
    </>
  )
}
