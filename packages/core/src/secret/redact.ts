export * as Redact from "./redact.ts"

export const PREFIX = "<vibest-secret:"

const PLACEHOLDER = /<vibest-secret:((?:auth\/[^\s<>]+)|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?))>/g
const UNVAULTED = /<vibest-secret:UNVAULTED:sha256:([a-f0-9]{8})>/g

export const MIN_LENGTH = 8
const ENTROPY_MIN_LENGTH = 12
const ENTROPY_THRESHOLD = 3

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /sk-[A-Za-z0-9_-]{20,}/,
  /sk-proj-[A-Za-z0-9_-]{20,}/,
  /sk-ant-[A-Za-z0-9_-]{20,}/,
  /gh[po]_[A-Za-z0-9_]{36,}/,
  /github_pat_[A-Za-z0-9_]{22,}/,
  /xox[bpas]-[A-Za-z0-9-]{10,}/,
  /[sp]k_(?:live|test)_[A-Za-z0-9]{24,}/,
  /AKIA[0-9A-Z]{16}/,
  /[0-9]{8,10}:[A-Za-z0-9_-]{35}/,
  /[0-9a-f]{40,}/,
  /[A-Za-z0-9+/]{32,}={0,2}/,
  /-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/,
  /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/,
  /Bearer\s+[A-Za-z0-9_.-]{20,}/,
]

const COMMON_BIGRAMS = new Set(
  (
    "th he in er an re on en at es ed te ti or st ar nd to nt is of it al as ha ng co se me de le ou no ne ea ri ro li " +
    "ra io ic el la ve ta ce ma si om ur ec il ge lo ch so pr pe fo ca di be mo ag un us wi hi sh ac ad ol ab mi im id " +
    "oo ke ki su po pa wa up do fi ho da fe vi ow am ut ni lu tr pl bl sp cr na ot ns ll ss wh ck gh ry ly ty ay ey"
  ).split(" "),
)

export interface Known {
  readonly name: string
  readonly value: string
}

const entropy = (text: string) => {
  const counts = new Map<string, number>()

  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)

  return [...counts.values()].reduce((sum, count) => {
    const share = count / text.length

    return sum - share * Math.log2(share)
  }, 0)
}

const looksLikeEnglish = (segment: string) => {
  const lower = segment.toLowerCase()
  const pairs = Array.from({ length: lower.length - 1 }, (_, index) => lower.slice(index, index + 2))

  return pairs.length === 0 || pairs.filter((pair) => COMMON_BIGRAMS.has(pair)).length / pairs.length >= 0.3
}

const wordLike = (segment: string) =>
  segment.length <= 3 ||
  /^[A-Z]+$/.test(segment) ||
  /^[0-9]+$/.test(segment) ||
  (/^[a-zA-Z]+$/.test(segment) && looksLikeEnglish(segment))

const looksLikeNonSecret = (text: string) => {
  if (/^\[.*\]$/s.test(text) || /^\{.*\}$/s.test(text) || /^https?:\/\//i.test(text) || /^[~.]?\//.test(text))
    return true

  const segments = text.split(/[^a-zA-Z0-9]+/).filter((segment) => segment.length > 0)

  return segments.length > 0 && segments.every(wordLike)
}

const looksSecret = (text: string) =>
  text.length >= ENTROPY_MIN_LENGTH &&
  (SECRET_PATTERNS.some((pattern) => pattern.test(text)) ||
    (entropy(text) >= ENTROPY_THRESHOLD && !looksLikeNonSecret(text)))

export type Hash = (value: string) => string

const valueCandidates = (line: string) => {
  const trimmed = line.trim()

  if (trimmed.startsWith("#") || trimmed.startsWith("//")) return []

  return [
    /^[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.+)$/.exec(trimmed)?.[1],
    /^[A-Za-z_][A-Za-z0-9_.-]*\s*:\s+(.+)$/.exec(trimmed)?.[1],
    /"[^"]+"\s*:\s*"([^"]+)"/.exec(trimmed)?.[1],
  ].flatMap((candidate) => (candidate === undefined ? [] : [candidate]))
}

const unquoted = (candidate: string) => candidate.trim().replace(/^["']|["'],?$/g, "")

const unvaultedIn = (line: string) =>
  valueCandidates(line)
    .map((candidate) => ({ candidate, value: unquoted(candidate) }))
    .filter(({ value }) => looksSecret(value))

export const prepareKnown = (known: ReadonlyArray<Known>): ReadonlyArray<Known> =>
  known.filter(({ value }) => value.length >= MIN_LENGTH).toSorted((a, b) => b.value.length - a.value.length)

export const replacePrepared = (text: string, prepared: ReadonlyArray<Known>): string => {
  let result = text

  for (const { name, value } of prepared) {
    if (result.includes(value)) result = result.split(value).join(`${PREFIX}${name}>`)
  }

  return result
}

export const replaceKnown = (text: string, known: ReadonlyArray<Known>) => replacePrepared(text, prepareKnown(known))

export const unvaultedValues = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.includes(PREFIX))
    .flatMap((line) => unvaultedIn(line).map(({ value }) => value))

export const redactUnvaulted = (text: string, hash: Hash) =>
  text
    .split("\n")
    .map((line) =>
      line.includes(PREFIX)
        ? line
        : unvaultedIn(line).reduce(
            (result, { candidate, value }) =>
              result.replace(candidate, candidate.replace(value, `${PREFIX}UNVAULTED:sha256:${hash(value)}>`)),
            line,
          ),
    )
    .join("\n")

export const restore = (content: string, lookup: (name: string) => string | undefined) => {
  const restored: Array<string> = []
  const missing: Array<string> = []

  const result = content.replace(PLACEHOLDER, (match, name: string) => {
    const value = lookup(name)

    if (value === undefined) {
      missing.push(name)

      return match
    }

    restored.push(name)

    return value
  })

  return { content: result, restored, missing }
}

export const hasUnvaulted = (content: string) => content.search(UNVAULTED) >= 0

export const restoreUnvaulted = (content: string, candidates: ReadonlyArray<string>, hash: Hash) => {
  const byHash = new Map(candidates.map((value) => [hash(value), value] as const))

  const unmatched: Array<string> = []
  let restored = 0

  const result = content.replace(UNVAULTED, (match, hash: string) => {
    const value = byHash.get(hash)

    if (value === undefined) {
      unmatched.push(hash)

      return match
    }

    restored += 1

    return value
  })

  return { content: result, restored, unmatched }
}
