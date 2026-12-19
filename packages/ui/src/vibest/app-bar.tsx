import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type * as React from "react"

export function TopBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <header
      className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-4 rounded-t-[inherit] border-b bg-background px-4"
      data-slot="top-bar"
    >
      {children}
    </header>
  )
}

export function Logo({ name, render, ...props }: useRender.ComponentProps<"a"> & { name: string }): React.ReactElement {
  const defaultProps = {
    "aria-label": name,
    className:
      "flex size-7 shrink-0 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground text-sm",
    "data-slot": "logo",
    children: name.slice(0, 1),
  }

  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(defaultProps, props) })
}
