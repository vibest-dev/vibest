export const modelOf = (named: string | undefined) => {
  const at = named?.indexOf("/") ?? -1

  return named === undefined || at < 0
    ? {}
    : { model: { providerID: named.slice(0, at), modelID: named.slice(at + 1) } }
}
