import { StyleSheet } from "react-native"

import { NativeAppleSignInButton } from "../../modules/vibest-push/index.ts"
import { useTheme } from "../theme.ts"
import { Button } from "../ui.tsx"

export function AppleSignInButton({
  onPress,
  disabled,
  busy,
  testID,
}: {
  onPress: () => void
  disabled?: boolean
  busy?: boolean
  testID?: string
}) {
  const theme = useTheme()
  const off = disabled === true || busy === true

  if (NativeAppleSignInButton !== null) {
    return (
      <NativeAppleSignInButton
        accessibilityLabel="Sign in with Apple"
        accessibilityRole="button"
        dark={theme.dark}
        disabled={off}
        onPress={off ? undefined : onPress}
        style={styles.native}
        testID={testID}
      />
    )
  }

  return (
    <Button busy={busy} disabled={disabled} onPress={onPress} testID={testID}>
      Sign in with Apple
    </Button>
  )
}

const styles = StyleSheet.create({
  native: { width: "100%", height: 48 },
})
