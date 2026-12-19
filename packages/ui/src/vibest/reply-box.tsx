import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@vibest/ui/components/alert-dialog"
import { Button } from "@vibest/ui/components/button"
import { Input } from "@vibest/ui/components/input"
import * as React from "react"

export function ReplyBox({
  placeholder,
  onReply,
  onDismiss,
  dismissTitle,
  dismissDescription,
  disabled = false,
}: {
  placeholder: string
  onReply?: (text: string) => void
  onDismiss: () => void
  dismissTitle: string
  dismissDescription: React.ReactNode
  disabled?: boolean
}): React.ReactElement {
  const [text, setText] = React.useState("")
  const reply = text.trim()

  return (
    <form
      className="flex w-full flex-wrap gap-2"
      data-slot="reply-box"
      onSubmit={(event) => {
        event.preventDefault()

        if (reply === "" || disabled || onReply === undefined) return

        onReply(reply)
        setText("")
      }}
    >
      {onReply === undefined ? null : (
        <>
          <Input
            size="sm"
            aria-label="Reply"
            className="min-w-48 flex-1"
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            placeholder={placeholder}
            value={text}
          />
          <Button disabled={disabled || reply === ""} size="sm" type="submit">
            Reply
          </Button>
        </>
      )}
      <AlertDialog>
        <AlertDialogTrigger disabled={disabled} render={<Button size="sm" variant="outline" />}>
          Dismiss
        </AlertDialogTrigger>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{dismissTitle}</AlertDialogTitle>
            <AlertDialogDescription>{dismissDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <AlertDialogClose onClick={onDismiss} render={<Button variant="destructive" />}>
              Dismiss
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </form>
  )
}
