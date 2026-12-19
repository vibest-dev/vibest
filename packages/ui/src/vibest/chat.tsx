import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@vibest/ui/components/collapsible"
import { cn } from "@vibest/ui/lib/utils"
import { ChevronRightIcon } from "lucide-react"
import type * as React from "react"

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
  scrollRef: React.Ref<HTMLDivElement>
  onScroll: () => void
}): React.ReactElement {
  return (
    <div className="flex h-[calc(100svh-3.5rem)] flex-col md:h-[calc(100svh-4.5rem)]" data-slot="chat-view">
      <header className="border-b">
        <div className="mx-auto flex min-w-0 max-w-3xl flex-wrap items-center gap-2 px-8 py-3">{header}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto" data-slot="chat-scroll" onScroll={onScroll} ref={scrollRef}>
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-8 py-6">{children}</div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-8 pb-6">{footer}</div>
    </div>
  )
}

export function ChatTurn({
  role,
  children,
}: {
  role: "user" | "assistant"
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-role={role} data-slot="chat-turn">
      {children}
    </div>
  )
}

export function ChatMarkdown({ source }: { source: string }): React.ReactElement {
  return <MarkdownView className="text-foreground" source={source} />
}

export function ChatLine({ children, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-2 px-2" data-slot="chat-line" {...props}>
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
      <CollapsibleTrigger className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-start text-sm hover:bg-accent data-panel-open:[&>[data-chevron]]:rotate-90">
        {label}
        <ChevronRightIcon className="ms-auto size-4 shrink-0 text-muted-foreground transition-transform" data-chevron />
      </CollapsibleTrigger>
      <CollapsiblePanel className="flex flex-col gap-1 ps-8">{children}</CollapsiblePanel>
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
