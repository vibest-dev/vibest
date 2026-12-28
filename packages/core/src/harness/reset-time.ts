import { DateTime, Option } from "effect"

const SPAN =
  /\b(?:(?:resets|try again|retry) in|server requested) ~?((?:\d+ ?(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])(?![a-z]) ?)+)/i

const AMOUNT = /(\d+) ?([dhms])/gi

const UNIT = new Map([
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1000],
])

const CLOCK =
  /\b(?:resets(?: at)?|try again at) (?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (?:(\d{4}) )?(?:at )?)?(\d{1,2})(?::(\d{2}))? ?([ap])m\b(?: \(([^)]+)\))?/i

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

export const resetTimeIn = (text: string, now: number, local: DateTime.TimeZone): number | undefined => {
  const span = SPAN.exec(text)?.[1]

  if (span !== undefined)
    return [...span.matchAll(AMOUNT)].reduce(
      (at, [, amount, unit]) => at + Number(amount) * UNIT.get(unit!.toLowerCase())!,
      now,
    )

  const clock = CLOCK.exec(text)

  if (clock === null) return undefined
  const [, month, day, year, hour, minute = "0", half, named] = clock
  const zone = named === undefined ? Option.some(local) : DateTime.zoneMakeNamed(named)

  if (Option.isNone(zone)) return undefined
  const today = DateTime.toParts(DateTime.makeZonedUnsafe(now, { timeZone: zone.value }))

  const time = DateTime.makeZoned(
    {
      year: year === undefined ? today.year : Number(year),
      month: month === undefined ? today.month : MONTHS.indexOf(month.toLowerCase()) + 1,
      day: day === undefined ? today.day : Number(day),
      hour: (Number(hour) % 12) + (half!.toLowerCase() === "p" ? 12 : 0),
      minute: Number(minute),
    },
    { timeZone: zone.value, adjustForTimeZone: true },
  )

  if (Option.isNone(time)) return undefined
  const at = DateTime.toEpochMillis(time.value)

  if (at > now || year !== undefined) return at

  return DateTime.toEpochMillis(DateTime.add(time.value, month === undefined ? { days: 1 } : { years: 1 }))
}
