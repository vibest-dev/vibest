import { Button } from "@vibest/ui/components/button"
import { Card } from "@vibest/ui/components/card"
import { Kbd } from "@vibest/ui/components/kbd"
import { Textarea } from "@vibest/ui/components/textarea"
import { ToggleGroup, ToggleGroupItem } from "@vibest/ui/components/toggle-group"
import { ArrowUpIcon } from "lucide-react"
import type * as React from "react"

export type Delivery = "queue" | "steer"

const isModEnter = (event: React.KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing

export function Composer({
  value,
  onValueChange,
  delivery,
  onDeliveryChange,
  onSend,
  placeholder,
  disabled = false,
}: {
  value: string
  onValueChange: (value: string) => void
  delivery: Delivery
  onDeliveryChange: (delivery: Delivery) => void
  onSend: () => void
  placeholder: string
  disabled?: boolean
}): React.ReactElement {
  const canSend = !disabled && value.trim() !== ""

  const send = () => {
    if (canSend) onSend()
  }

  return (
    <Card
      className="gap-2 p-2"
      data-slot="composer"
      render={
        <form
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        />
      }
    >
      <Textarea
        aria-label="Message"
        className="border-none shadow-none before:hidden dark:bg-transparent [&_textarea]:max-h-32"
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (!isModEnter(event)) return

          event.preventDefault()
          send()
        }}
        placeholder={placeholder}
        value={value}
      />
      <div className="flex items-center gap-2">
        <ToggleGroup
          aria-label="Delivery"
          disabled={disabled}
          onValueChange={(next) => {
            const [picked] = next

            if (picked === "queue" || picked === "steer") onDeliveryChange(picked)
          }}
          size="sm"
          value={[delivery]}
        >
          <ToggleGroupItem value="queue">Queue</ToggleGroupItem>
          <ToggleGroupItem value="steer">Steer</ToggleGroupItem>
        </ToggleGroup>
        <span className="grow" />
        <Kbd>⌘↵</Kbd>
        <Button disabled={!canSend} size="sm" type="submit">
          Send
          <ArrowUpIcon />
        </Button>
      </div>
    </Card>
  )
}
