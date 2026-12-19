import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type * as React from "react"

export function TopBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <header
      className="flex h-[calc(--spacing(14)+env(safe-area-inset-top))] shrink-0 items-center gap-4 overflow-x-auto rounded-t-[inherit] border-b bg-background ps-[max(--spacing(4),env(safe-area-inset-left))] pe-[max(--spacing(4),env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] [scrollbar-width:none]"
      data-slot="top-bar"
    >
      {children}
    </header>
  )
}

export function MainScroll({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]"
      data-scroll-restoration-id="main"
      data-slot="main-scroll"
    >
      {children}
    </div>
  )
}

export function Logo({ name, render, ...props }: useRender.ComponentProps<"a"> & { name: string }): React.ReactElement {
  const defaultProps = {
    "aria-label": name,
    className:
      "relative flex size-7 shrink-0 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground text-sm pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
    "data-slot": "logo",
    children: name.slice(0, 1),
  }

  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(defaultProps, props) })
}
