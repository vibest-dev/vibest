export const refusalFailure = (refusal: { readonly category: string | null; readonly explanation: string | null }) => {
  const why = [refusal.category, refusal.explanation].filter((x) => x !== null && x !== "").join(": ")

  return `refusal: ${why || "the model refused to answer"}`
}

export const errorFailure = (
  written: string | undefined,
  rateLimits: ReadonlyArray<{ readonly percentUsed: number }> | undefined,
) =>
  rateLimits?.some((limit) => limit.percentUsed >= 100)
    ? "usage limit reached"
    : written?.trim().split("\n", 1)[0] || "error: the execution ended on an API error"
