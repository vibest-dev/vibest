import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@vibest/ui/components/collapsible"
import { cn } from "@vibest/ui/lib/utils"
import { ArrowDownIcon, CheckIcon, ChevronRightIcon, LoaderIcon } from "lucide-react"
import * as React from "react"

import { MarkdownView } from "./markdown-view.tsx"

export function ChatView({
  header,
  footer,
  children,
  scrollRef,
  onScroll,
}: {
  header: React.ReactNode
  footer: React.ReactNode
  children: React.ReactNode
  scrollRef: React.RefObject<HTMLDivElement | null>
  onScroll: () => void
}): React.ReactElement {
  const [away, setAway] = React.useState(false)

  return (
    <div className="flex h-full flex-col" data-slot="chat-view">
      <header className="border-b">
        <div className="mx-auto w-full max-w-4xl p-4">{header}</div>
      </header>
      <div className="relative min-h-0 flex-1">
        <div
          className="h-full overflow-y-auto [mask-image:linear-gradient(to_bottom,transparent,black_24px,black_calc(100%-32px),transparent)]"
          data-slot="chat-scroll"
          onScroll={(event) => {
            const el = event.currentTarget

            setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 160)
            onScroll()
          }}
          ref={scrollRef}
        >
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-4">{children}</div>
        </div>
        {away ? (
          <button
            aria-label="Scroll to the latest message"
            className="absolute start-1/2 bottom-3 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border bg-popover text-muted-foreground shadow-md/10"
            onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
            type="button"
          >
            <ArrowDownIcon className="size-4" />
          </button>
        ) : null}
      </div>
      {footer ? <div className="mx-auto w-full max-w-4xl px-4 pb-4">{footer}</div> : null}
    </div>
  )
}

export function ChatTurn({
  role,
  message,
  children,
}: {
  role: "user" | "assistant"
  message?: string
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-message={message} data-role={role} data-slot="chat-turn">
      {children}
    </div>
  )
}

export function TaskPill({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div
      className="flex min-h-8 items-center gap-2 self-start rounded-full border border-dashed border-foreground/15 px-3 text-muted-foreground text-sm"
      data-slot="task-pill"
    >
      {children}
    </div>
  )
}

export function TaskCard({
  title,
  state,
  status,
  rows,
  footer,
}: {
  title: React.ReactNode
  state: "working" | "done" | "stopped"
  status: React.ReactNode
  rows: React.ReactNode
  footer: React.ReactNode
}): React.ReactElement {
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card px-3 py-2" data-slot="task-card">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-sm">{title}</span>
        <span className="shrink-0 text-muted-foreground text-xs">{status}</span>
      </div>
      <div className="flex flex-col gap-1">{rows}</div>
      <div className="flex items-center gap-2 border-t pt-2 text-muted-foreground text-xs">
        {state === "done" ? <CheckIcon className="size-3.5 text-success" /> : null}
        {state === "working" ? <LoaderIcon className="size-3.5 animate-spin" /> : null}
        {footer}
      </div>
    </section>
  )
}

export function TaskRow({
  icon,
  title,
  chip,
  time,
  link,
}: {
  icon: React.ReactNode
  title: string
  chip: string
  time: string
  link: React.ReactElement<{ className?: string; children?: React.ReactNode }>
}): React.ReactElement {
  return React.cloneElement(link, {
    className: "flex min-h-8 min-w-0 items-center gap-2 rounded-lg text-sm hover:text-foreground",
    children: (
      <>
        <span className="shrink-0 text-info-foreground [&_svg]:size-4">{icon}</span>
        <span className="min-w-0 truncate">{title}</span>
        <span className="shrink-0 text-muted-foreground text-xs">{chip}</span>
        <span className="ms-auto shrink-0 text-muted-foreground text-xs tabular-nums">{time}</span>
      </>
    ),
  })
}

export function ChatMarkdown({ source }: { source: string }): React.ReactElement {
  return <MarkdownView className="text-foreground" source={source} />
}

export function ChatLine({ children, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-1.5 px-1.5 sm:min-h-7" data-slot="chat-line" {...props}>
      {children}
    </div>
  )
}

export function ChatFold({
  label,
  children,
}: {
  label: React.ReactNode
  children: React.ReactNode
}): React.ReactElement {
  return (
    <Collapsible className="flex flex-col gap-1" data-slot="chat-fold">
      <CollapsibleTrigger className="flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-start text-sm hover:bg-accent sm:min-h-7 data-panel-open:[&>[data-chevron]]:rotate-90">
        {label}
        <ChevronRightIcon
          className="ms-auto size-4 shrink-0 sm:size-3.5 text-muted-foreground transition-transform"
          data-chevron
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="flex flex-col gap-1 ps-7">{children}</CollapsiblePanel>
    </Collapsible>
  )
}

export function CodeBlock({ className, ...props }: React.ComponentProps<"pre">): React.ReactElement {
  return (
    <pre
      className={cn(
        "max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 font-mono text-xs",
        className,
      )}
      data-slot="code-block"
      {...props}
    />
  )
}
