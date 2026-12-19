import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@vibest/ui/components/collapsible"
import { cn } from "@vibest/ui/lib/utils"
import { ChevronDownIcon } from "lucide-react"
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

export function Grid({ className, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return <div className={cn("grid gap-4 md:grid-cols-2", className)} data-slot="grid" {...props} />
}

export function Fold({ label, children }: { label: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <Collapsible data-slot="fold">
      <CollapsibleTrigger className="inline-flex items-center gap-2 font-medium text-sm data-panel-open:[&_svg]:rotate-180">
        {label}
        <ChevronDownIcon className="size-4" />
      </CollapsibleTrigger>
      <CollapsiblePanel className="pt-4">{children}</CollapsiblePanel>
    </Collapsible>
  )
}
