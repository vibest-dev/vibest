import { cn } from "@vibest/ui/lib/utils"
import type React from "react"

import { Icon } from "../vibest/icon.tsx"

export function Spinner({
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "children" | "dangerouslySetInnerHTML" | "name">): React.ReactElement {
  return (
    <Icon
      aria-label="Loading"
      role="status"
      {...props}
      className={cn("animate-spin", className)}
      name="status-in-progress"
    />
  )
}
