import { Switch } from "react-native"

export interface ToggleProps {
  readonly label: string
  readonly value: boolean
  readonly onChange: (value: boolean) => void
  readonly disabled?: boolean
}

export function Toggle({ label, value, onChange, disabled }: ToggleProps) {
  return <Switch accessibilityLabel={label} disabled={disabled} onValueChange={onChange} value={value} />
}
