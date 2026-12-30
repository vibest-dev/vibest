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
  return (
    <Button busy={busy} disabled={disabled} onPress={onPress} testID={testID}>
      Sign in with Apple
    </Button>
  )
}
