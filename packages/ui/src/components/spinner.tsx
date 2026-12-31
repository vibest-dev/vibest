import { cn } from "@vibest/ui/lib/utils"
import type React from "react"

import { Icon } from "../vibest/icon.tsx"

export function Spinner({
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "children" | "dangerouslySetInnerHTML">): React.ReactElement {
  return (
    <Icon
      aria-label="Loading"
      className={cn("animate-spin", className)}
      name="status-in-progress"
      role="status"
      {...props}
    />
  )
}
