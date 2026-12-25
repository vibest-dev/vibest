const decoder = new TextDecoder()

export interface Fields {
  readonly number: (field: number) => number | undefined
  readonly numbers: (field: number) => ReadonlyArray<number>
  readonly bytes: (field: number) => ReadonlyArray<Uint8Array>
  readonly text: (field: number) => string
  readonly inner: (field: number) => Fields | undefined
  readonly inners: (field: number) => ReadonlyArray<Fields>
}

const varints = (bytes: Uint8Array, start: number, count: number) => {
  const values: Array<number> = []
  let at = start

  while (at < bytes.length && values.length < count) {
    let value = 0
    let scale = 1
    let byte = 0x80

    while (byte >= 0x80 && at < bytes.length) {
      byte = bytes[at++]!
      value += (byte % 0x80) * scale
      scale *= 0x80
    }

    values.push(value)
  }

  return { values, at }
}

const FIXED = new Map([
  [1, 8],
  [5, 4],
])

export const fieldsOf = (bytes: Uint8Array): Fields => {
  const scalars: Array<{ readonly field: number; readonly value: number }> = []
  const blocks: Array<{ readonly field: number; readonly value: Uint8Array }> = []
  let at = 0

  while (at < bytes.length) {
    const tag = varints(bytes, at, 1)
    const field = Math.floor(tag.values[0]! / 8)
    const wire = tag.values[0]! % 8

    if (wire === 0 || wire === 2) {
      const number = varints(bytes, tag.at, 1)
      const value = number.values[0] ?? 0
      at = number.at

      if (wire === 0) scalars.push({ field, value })
      else {
        blocks.push({ field, value: bytes.subarray(at, at + value) })
        at += value
      }
    } else at = tag.at + (FIXED.get(wire) ?? bytes.length)
  }

  const blocksOf = (field: number) => blocks.flatMap((block) => (block.field === field ? [block.value] : []))
  const inners = (field: number) => blocksOf(field).map(fieldsOf)

  return {
    number: (field) => scalars.findLast((scalar) => scalar.field === field)?.value,
    numbers: (field) => [
      ...scalars.flatMap((scalar) => (scalar.field === field ? [scalar.value] : [])),
      ...blocksOf(field).flatMap((packed) => varints(packed, 0, packed.length).values),
    ],
    bytes: blocksOf,
    text: (field) => decoder.decode(blocksOf(field).at(-1)),
    inner: (field) => inners(field).at(-1),
    inners,
  }
}
