import type { SubscriptionLimit } from "@vibest/schema/subscription"

const resetTime = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })

export const limitText = ({ window, percent, status, resetAt }: SubscriptionLimit): string => {
  const used = `${window} ${Math.round(percent)}%`

  return status === "limited" && resetAt !== null ? `${used}, resets ${resetTime.format(resetAt)}` : used
}
