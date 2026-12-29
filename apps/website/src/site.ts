export const origin = "https://vibest.dev"

export const canonical = (pathname: string) => {
  const trimmed = pathname.replace(/\/+$/, "")

  return { rel: "canonical", href: trimmed ? `${origin}${trimmed}` : `${origin}/` }
}
