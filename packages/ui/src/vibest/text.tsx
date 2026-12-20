import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "@vibest/ui/lib/utils"
import { cva, type VariantProps } from "class-variance-authority"
import type * as React from "react"

const textVariants = cva("", {
  variants: {
    size: { xs: "text-xs", sm: "text-sm", base: "text-base", lg: "text-lg" },
    tone: {
      default: "text-foreground",
      muted: "text-muted-foreground",
      info: "text-info-foreground",
      success: "text-success-foreground",
      warning: "text-warning-foreground",
      destructive: "text-destructive-foreground",
    },
    weight: { normal: "font-normal", medium: "font-medium", semibold: "font-semibold" },
    mono: { true: "font-mono", false: "" },
    truncate: { true: "min-w-0 truncate", false: "" },
    wrap: { true: "whitespace-pre-wrap break-words", false: "" },
    nowrap: { true: "shrink-0 whitespace-nowrap", false: "" },
  },
  defaultVariants: {
    size: "sm",
    tone: "default",
    weight: "normal",
    mono: false,
    truncate: false,
    wrap: false,
    nowrap: false,
  },
})

export type TextProps = useRender.ComponentProps<"span"> & VariantProps<typeof textVariants>

export function Text({
  size,
  tone,
  weight,
  mono,
  truncate,
  wrap,
  nowrap,
  className,
  render,
  ...props
}: TextProps): React.ReactElement {
  const defaultProps = {
    className: cn(textVariants({ size, tone, weight, mono, truncate, wrap, nowrap }), className),
    "data-slot": "text",
  }

  return useRender({ defaultTagName: "span", render, props: mergeProps<"span">(defaultProps, props) })
}

export function Quote({ className, ...props }: React.ComponentProps<"blockquote">): React.ReactElement {
  return (
    <blockquote
      className={cn("line-clamp-2 border-s-2 ps-3 font-mono text-muted-foreground text-xs", className)}
      data-slot="quote"
      {...props}
    />
  )
}

const statusDotVariants = cva("inline-block size-2 shrink-0 rounded-full", {
  variants: {
    tone: {
      info: "bg-info",
      muted: "bg-muted-foreground/40",
      success: "bg-success",
      warning: "bg-warning",
      destructive: "bg-destructive",
    },
  },
  defaultVariants: { tone: "muted" },
})

export type Tone = NonNullable<VariantProps<typeof statusDotVariants>["tone"]>

export function StatusDot({ tone, label }: { tone: Tone; label?: string }): React.ReactElement {
  return label === undefined ? (
    <span aria-hidden className={statusDotVariants({ tone })} data-slot="status-dot" data-tone={tone} />
  ) : (
    <span
      aria-label={label}
      className={statusDotVariants({ tone })}
      data-slot="status-dot"
      data-tone={tone}
      role="img"
    />
  )
}

export function SectionLabel({ tone, children }: { tone: Tone; children: React.ReactNode }): React.ReactElement {
  return (
    <h2
      className="flex items-center gap-2 pt-1 font-medium text-muted-foreground text-xs uppercase tracking-wide"
      data-slot="section-label"
    >
      <StatusDot tone={tone} />
      {children}
    </h2>
  )
}

export function ColorDot({ color }: { color: string }): React.ReactElement {
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 shrink-0 rounded-[3px]"
      data-slot="color-dot"
      style={{ background: color }}
    />
  )
}

export function Glyph({
  icon: Icon,
  tone,
  label,
}: {
  icon: React.ComponentType<{ className?: string; "aria-label"?: string; "aria-hidden"?: boolean; role?: string }>
  tone?: VariantProps<typeof textVariants>["tone"]
  label?: string
}): React.ReactElement {
  const className = cn("size-4 shrink-0", textVariants({ tone: tone ?? "muted" }))

  return label === undefined ? (
    <Icon aria-hidden className={className} />
  ) : (
    <Icon aria-label={label} className={className} role="img" />
  )
}
