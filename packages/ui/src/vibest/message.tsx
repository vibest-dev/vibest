import { cn } from "@vibest/ui/lib/utils"
import type * as React from "react"

export function Message({
  from,
  meta,
  children,
}: {
  from: "me" | "agent"
  meta?: React.ReactNode
  children: React.ReactNode
}): React.ReactElement {
  return (
    <article
      className={cn("flex max-w-[85%] flex-col gap-1", from === "me" ? "items-end self-end" : "self-start")}
      data-from={from}
      data-slot="message"
    >
      {meta ? <div className="text-muted-foreground text-xs">{meta}</div> : null}
      <div
        className={cn(
          "whitespace-pre-wrap break-words rounded-xl px-3.5 py-2.5 text-sm",
          from === "me" ? "bg-primary text-primary-foreground" : "border bg-card",
        )}
      >
        {children}
      </div>
    </article>
  )
}

const bounceDelays = ["[animation-delay:0ms]", "[animation-delay:150ms]", "[animation-delay:300ms]"]

export function TypingIndicator({ label }: { label: string }): React.ReactElement {
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs" data-slot="typing-indicator" role="status">
      <span aria-hidden className="flex gap-1">
        {bounceDelays.map((delay) => (
          <span className={cn("size-1.5 animate-bounce rounded-full bg-muted-foreground/60", delay)} key={delay} />
        ))}
      </span>
      {label}
    </div>
  )
}
