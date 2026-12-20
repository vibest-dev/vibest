import { Button } from "@vibest/ui/components/button"
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@vibest/ui/components/menu"
import { ArrowUpIcon, PlusIcon } from "lucide-react"
import type * as React from "react"

export type Delivery = "queue" | "steer"

const isModEnter = (event: React.KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing

const DELIVERY_LABEL = { queue: "Queue", steer: "Steer" } as const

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
    <form
      className="flex items-end gap-1.5 rounded-2xl border bg-popover p-1.5 shadow-xs/5"
      data-slot="composer"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={<Button aria-label="Delivery" className="rounded-full" size="icon" variant="ghost" />}
        >
          <PlusIcon />
        </MenuTrigger>
        <MenuPopup align="start" side="top">
          <MenuRadioGroup
            onValueChange={(next) => {
              if (next === "queue" || next === "steer") onDeliveryChange(next)
            }}
            value={delivery}
          >
            <MenuRadioItem value="queue">Queue after the current turn</MenuRadioItem>
            <MenuRadioItem value="steer">Steer the current turn</MenuRadioItem>
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
      <textarea
        aria-label="Message"
        className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm outline-none placeholder:text-muted-foreground"
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (!isModEnter(event)) return

          event.preventDefault()
          send()
        }}
        placeholder={placeholder}
        rows={1}
        value={value}
      />
      <span className="flex h-9 shrink-0 items-center px-1 text-muted-foreground text-xs">
        {DELIVERY_LABEL[delivery]}
      </span>
      <Button aria-label="Send" className="rounded-full" disabled={!canSend} size="icon" type="submit">
        <ArrowUpIcon />
      </Button>
    </form>
  )
}
