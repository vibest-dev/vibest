import { props } from "herdr"

export const isKeyCopy = (): boolean => {
  const given: { readonly keys?: boolean } = props() ?? {}

  return given.keys === true
}
