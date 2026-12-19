import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type * as React from "react"

export function TopBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b px-4" data-slot="top-bar">
      {children}
    </header>
  )
}

export function Brand({
  name,
  subtitle,
  render,
  ...props
}: useRender.ComponentProps<"a"> & { name: string; subtitle: string }): React.ReactElement {
  const defaultProps = {
    className: "flex items-center gap-3 rounded-lg p-2",
    "data-slot": "brand",
    children: (
      <>
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary font-semibold text-primary-foreground">
          {name.slice(0, 1)}
        </span>
        <span className="flex flex-col leading-tight">
          <span className="font-medium text-foreground text-sm">{name}</span>
          <span className="text-muted-foreground text-xs">{subtitle}</span>
        </span>
      </>
    ),
  }

  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(defaultProps, props) })
}
