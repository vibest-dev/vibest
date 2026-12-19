import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@vibest/ui/components/collapsible"
import { cn } from "@vibest/ui/lib/utils"
import { ChevronRightIcon } from "lucide-react"
import type * as React from "react"

export function List({ className, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return <div className={cn("-mx-2 flex flex-col", className)} data-slot="list" {...props} />
}

export function ListRow({ className, render, ...props }: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn("flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 text-sm [a&]:hover:bg-accent", className),
    "data-slot": "list-row",
  }

  return useRender({ defaultTagName: "div", render, props: mergeProps<"div">(defaultProps, props) })
}

export function Tile({ className, render, ...props }: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(
      "flex min-w-0 flex-col gap-2 rounded-xl border bg-card px-3.5 py-3 text-sm [a&]:hover:bg-accent",
      className,
    ),
    "data-slot": "tile",
  }

  return useRender({ defaultTagName: "div", render, props: mergeProps<"div">(defaultProps, props) })
}

export function Chip({ className, render, ...props }: useRender.ComponentProps<"span">): React.ReactElement {
  const defaultProps = {
    className: cn(
      "inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 text-muted-foreground text-xs [a&]:hover:bg-accent [&_svg]:size-3.5",
      className,
    ),
    "data-slot": "chip",
  }

  return useRender({ defaultTagName: "span", render, props: mergeProps<"span">(defaultProps, props) })
}

export function Fold({ label, children }: { label: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <Collapsible className="flex flex-col gap-2" data-slot="fold">
      <CollapsibleTrigger className="flex h-10 w-full items-center justify-between rounded-xl bg-muted px-3.5 text-muted-foreground text-sm hover:text-foreground data-panel-open:[&_svg]:rotate-90">
        {label}
        <ChevronRightIcon className="size-4 transition-transform" />
      </CollapsibleTrigger>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  )
}
