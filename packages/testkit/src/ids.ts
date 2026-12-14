import { Identifier } from "@vibest/schema/identifier"
import { MutableRef } from "effect"

const sequence = MutableRef.make(0)

export const newUuid = () => {
  const serial = MutableRef.incrementAndGet(sequence).toString(16).padStart(8, "0")

  return `${serial.slice(-4)}${serial.slice(0, 4)}-0000-4000-8000-000000000000`
}

export const newSessionId = () =>
  `ses_${Identifier.encode(true, MutableRef.incrementAndGet(sequence), 1, "00000000000000")}`
