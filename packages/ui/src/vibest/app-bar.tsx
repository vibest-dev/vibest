import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type * as React from "react"

export function TopBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <header
      className="flex h-[calc(--spacing(12)+env(safe-area-inset-top))] shrink-0 items-center gap-3 overflow-x-auto rounded-t-[inherit] border-b bg-background ps-[max(--spacing(3),env(safe-area-inset-left))] pe-[max(--spacing(3),env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] [scrollbar-width:none]"
      data-slot="top-bar"
    >
      {children}
    </header>
  )
}

export function MainScroll({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] in-data-tab-bar:pb-0"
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
      "relative flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
    "data-slot": "logo",
    children: (
      <svg className="mt-px" width="18" height="15" viewBox="0 0 6 5" fill="currentColor" aria-hidden="true">
        <path d="M0 0h2v2h2V0h2v2H5v2H4v1H2V4H1V2H0z" />
      </svg>
    ),
  }

  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(defaultProps, props) })
}

export function TabBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <nav
      aria-label="Sections"
      className="grid shrink-0 auto-cols-fr grid-flow-col border-t bg-background ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)]"
      data-slot="tab-bar"
    >
      {children}
    </nav>
  )
}

export function TabBarItem({
  active,
  badge,
  icon,
  label,
  render,
  ...props
}: useRender.ComponentProps<"a"> & {
  active: boolean
  badge?: number
  icon: React.ReactNode
  label: string
}): React.ReactElement {
  const defaultProps = {
    "aria-current": active ? ("page" as const) : undefined,
    "aria-label": badge === undefined || badge === 0 ? label : `${label} (${badge})`,
    className:
      "relative flex min-h-12 flex-col items-center justify-center gap-0.5 text-muted-foreground text-xs aria-[current=page]:text-foreground [&_svg]:size-5",
    "data-slot": "tab-bar-item",
    children: (
      <>
        {icon}
        <span>{label}</span>
        {badge === undefined || badge === 0 ? null : (
          <span className="absolute start-1/2 top-1 ms-2 min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] text-primary-foreground leading-4">
            {badge}
          </span>
        )}
      </>
    ),
  }

  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(defaultProps, props) })
}
