import { props } from "herdr"

interface CopyProps {
  readonly keys?: boolean
  readonly overlay?: string
}

const given = (): CopyProps => props() ?? {}

export const isKeyCopy = (): boolean => given().keys === true

export const isFloatingCopy = (): boolean => given().overlay !== undefined
