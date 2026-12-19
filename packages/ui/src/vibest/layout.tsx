import { cn } from "@vibest/ui/lib/utils"
import { cva, type VariantProps } from "class-variance-authority"
import type * as React from "react"

const pageVariants = cva("mx-auto flex w-full flex-col gap-6 px-8 py-8", {
  variants: { width: { default: "max-w-5xl", narrow: "max-w-3xl", wide: "max-w-none" } },
  defaultVariants: { width: "default" },
})

export function Page({
  width,
  className,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof pageVariants>): React.ReactElement {
  return <div className={cn(pageVariants({ width }), className)} data-slot="page" {...props} />
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
}): React.ReactElement {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4" data-slot="page-header">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="font-heading font-semibold text-2xl">{title}</h1>
        {description ? <p className="text-muted-foreground text-sm">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  )
}

const gap = { none: "gap-0", xs: "gap-1", sm: "gap-2", md: "gap-4", lg: "gap-6" }

const stackVariants = cva("flex min-w-0 flex-col", {
  variants: { gap },
  defaultVariants: { gap: "md" },
})

export function Stack({
  gap,
  className,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof stackVariants>): React.ReactElement {
  return <div className={cn(stackVariants({ gap }), className)} data-slot="stack" {...props} />
}

const inlineVariants = cva("flex min-w-0", {
  variants: {
    gap,
    align: { center: "items-center", start: "items-start", baseline: "items-baseline" },
    justify: { start: "justify-start", between: "justify-between", end: "justify-end" },
    wrap: { true: "flex-wrap", false: "" },
  },
  defaultVariants: { gap: "sm", align: "center", justify: "start", wrap: false },
})

export function Inline({
  gap,
  align,
  justify,
  wrap,
  className,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inlineVariants>): React.ReactElement {
  return <div className={cn(inlineVariants({ gap, align, justify, wrap }), className)} data-slot="inline" {...props} />
}

export function Split({ main, aside }: { main: React.ReactNode; aside: React.ReactNode }): React.ReactElement {
  return (
    <div className="mx-auto grid w-full max-w-7xl gap-6 px-8 py-8 lg:grid-cols-[minmax(0,1fr)_340px]" data-slot="split">
      <div className="flex min-w-0 flex-col gap-4">{main}</div>
      <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:max-h-[calc(100svh-6rem)] lg:self-start lg:overflow-y-auto">
        {aside}
      </aside>
    </div>
  )
}
