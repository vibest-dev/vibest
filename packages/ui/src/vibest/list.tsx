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
    className: cn(
      "relative flex min-h-8 items-center gap-2 rounded-lg px-2 py-1 text-sm [a&]:hover:bg-accent [a&]:pointer-coarse:after:absolute [a&]:pointer-coarse:after:size-full [a&]:pointer-coarse:after:min-h-11",
      className,
    ),
    "data-slot": "list-row",
  }

  return useRender({ defaultTagName: "div", render, props: mergeProps<"div">(defaultProps, props) })
}

export function Tile({ className, render, ...props }: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(
      "flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-3 py-2 text-sm [a&]:hover:bg-accent",
      className,
    ),
    "data-slot": "tile",
  }

  return useRender({ defaultTagName: "div", render, props: mergeProps<"div">(defaultProps, props) })
}

export function Chip({ className, render, ...props }: useRender.ComponentProps<"span">): React.ReactElement {
  const defaultProps = {
    className: cn(
      "relative inline-flex h-5.5 shrink-0 items-center gap-1 rounded-sm bg-muted px-1 text-muted-foreground text-sm sm:h-4.5 sm:text-xs [&_svg]:size-3.5 sm:[&_svg]:size-3 [a&]:hover:bg-accent [a&]:pointer-coarse:after:absolute [a&]:pointer-coarse:after:size-full [a&]:pointer-coarse:after:min-h-11 [a&]:pointer-coarse:after:min-w-11",
      className,
    ),
    "data-slot": "chip",
  }

  return useRender({ defaultTagName: "span", render, props: mergeProps<"span">(defaultProps, props) })
}

export function Fold({ label, children }: { label: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <Collapsible className="flex flex-col gap-2" data-slot="fold">
      <CollapsibleTrigger className="flex h-9 w-full items-center justify-between rounded-xl bg-muted px-3 text-muted-foreground text-sm hover:text-foreground data-panel-open:[&_svg]:rotate-90">
        {label}
        <ChevronRightIcon className="size-4 transition-transform" />
      </CollapsibleTrigger>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  )
}
