import { Stack } from "expo-router"

import type { HeaderActionsProps } from "./header-actions-props.ts"
import { ACTION_ICONS } from "./icons.ts"
import { useListPlace } from "./list-place.ts"

export function HeaderActions({ left, right, demo }: HeaderActionsProps) {
  if (useListPlace() !== null) return null

  return (
    <>
      {left === undefined ? null : (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            accessibilityLabel={left.label}
            disabled={left.disabled}
            icon={ACTION_ICONS[left.icon].ios}
            onPress={left.onPress}
          />
        </Stack.Toolbar>
      )}
      {right === undefined && demo === undefined ? null : (
        <Stack.Toolbar placement="right">
          {demo === undefined ? null : (
            <Stack.Toolbar.Button onPress={demo} separateBackground>
              Demo
            </Stack.Toolbar.Button>
          )}
          {right === undefined ? null : (
            <Stack.Toolbar.Button
              accessibilityLabel={right.label}
              disabled={right.disabled}
              icon={ACTION_ICONS[right.icon].ios}
              onPress={right.onPress}
            />
          )}
        </Stack.Toolbar>
      )}
    </>
  )
}
