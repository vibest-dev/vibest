import { Button } from "@vibest/ui/components/button"
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@vibest/ui/components/menu"
import { ArrowUpIcon, PlusIcon, XIcon } from "lucide-react"
import * as React from "react"

export type Delivery = "queue" | "steer"

const isModEnter = (event: React.KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing

const DELIVERY_LABEL = { queue: "Queue", steer: "Steer" } as const

export function Composer({
  value,
  onValueChange,
  files,
  onFilesAdd,
  onFileRemove,
  delivery,
  onDeliveryChange,
  onSend,
  placeholder,
  disabled = false,
}: {
  value: string
  onValueChange: (value: string) => void
  files: readonly string[]
  onFilesAdd: (files: readonly File[]) => void
  onFileRemove: (index: number) => void
  delivery: Delivery
  onDeliveryChange: (delivery: Delivery) => void
  onSend: () => void
  placeholder: string
  disabled?: boolean
}): React.ReactElement {
  const picker = React.useRef<HTMLInputElement>(null)
  const canSend = !disabled && (value.trim() !== "" || files.length > 0)

  const send = () => {
    if (canSend) onSend()
  }

  return (
    <form
      className="rounded-2xl border bg-popover p-1.5 shadow-xs/5"
      data-slot="composer"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      {files.length === 0 ? null : (
        <div className="flex flex-wrap gap-1 px-1 pb-1.5">
          {files.map((name, i) => (
            <Button
              aria-label={`Remove ${name}`}
              disabled={disabled}
              key={i}
              onClick={() => onFileRemove(i)}
              size="xs"
              variant="outline"
            >
              {name}
              <XIcon />
            </Button>
          ))}
        </div>
      )}
      <input
        aria-label="Files"
        className="hidden"
        multiple
        onChange={(event) => {
          onFilesAdd([...(event.target.files ?? [])])
          event.target.value = ""
        }}
        ref={picker}
        type="file"
      />
      <div className="flex items-end gap-1.5">
        <Menu>
          <MenuTrigger
            disabled={disabled}
            render={<Button aria-label="Delivery" className="rounded-full" size="icon" variant="ghost" />}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="start" side="top">
            <MenuItem onClick={() => picker.current?.click()}>Attach files</MenuItem>
            <MenuSeparator />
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
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files]

            if (pasted.length === 0 || event.clipboardData.getData("text/plain") !== "") return

            event.preventDefault()
            onFilesAdd(pasted)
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
      </div>
    </form>
  )
}
