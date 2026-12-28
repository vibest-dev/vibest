export const refusalFailure = (refusal: { readonly category: string | null; readonly explanation: string | null }) => {
  const why = [refusal.category, refusal.explanation].filter((x) => x !== null && x !== "").join(": ")

  return `refusal: ${why || "the model refused to answer"}`
}

export const errorFailure = (
  written: string | undefined,
  rateLimits: ReadonlyArray<{ readonly percentUsed: number }> | undefined,
) => {
  const sentence = written?.trim().split("\n", 1)[0]

  if (rateLimits?.some((limit) => limit.percentUsed >= 100))
    return sentence ? `usage limit reached: ${sentence}` : "usage limit reached"

  return sentence || "error: the execution ended on an API error"
}
