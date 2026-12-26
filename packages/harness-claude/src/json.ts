import * as Predicate from "effect/Predicate"

export type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }

export const parse = (text: string): Json | undefined => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const isFields = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  value instanceof Object && !Array.isArray(value)

export const member = (body: Json | undefined, name: string) => (isFields(body) ? body[name] : undefined)

export const errorOf = (body: Json | undefined) => {
  const message = member(body, "message")

  if (Predicate.isString(message)) return message
  const error = member(body, "error")

  return Predicate.isString(error) ? error : undefined
}
