import type * as React from "react"

export function TopBar({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b px-4" data-slot="top-bar">
      {children}
    </header>
  )
}
