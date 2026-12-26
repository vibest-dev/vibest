import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { answersOf } from "@vibest/app-api/step"
import type { Attached, Place, Step } from "@vibest/app-api/turns"
import { Transcript } from "@vibest/schema/transcript"
import { Base64 } from "effect/encoding"

import { useChatPlace } from "./context.ts"

const usePartQuery = () => {
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  return ({ messageId, part }: Place, version: string) =>
    queryOptions({
      queryKey: ["message-part", environmentId, sessionId, messageId, part, version],
      queryFn: () => api.part({ sessionId, environmentId, messageId, part }),
    })
}

export const usePart = (place: Place, version: string) => useQuery(usePartQuery()(place, version))

export const useLoadPart = () => {
  const queryClient = useQueryClient()
  const partQuery = usePartQuery()

  return (place: Place, version: string) => queryClient.prefetchQuery(partQuery(place, version))
}

export const useAnswers = (asked: readonly Step[]): string => {
  const partQuery = usePartQuery()

  return useQueries({
    queries: asked.map(({ place, state }) => partQuery(place, state)),
    combine: (parts) => parts.flatMap(({ data }) => (data === undefined ? [] : answersOf(data))).join(", "),
  })
}

export interface Content {
  readonly url: string | null
  readonly failed: boolean
}

const HERE: Place = { messageId: "", part: "" }

const OUT_OF_SIGHT_MS = 10_000

export const useAttached = ({ place, url }: Attached): Content => {
  const read = useQuery({
    ...usePartQuery()(place ?? HERE, "file"),
    enabled: place !== null && url === null,
    gcTime: OUT_OF_SIGHT_MS,
  })

  return { url: url ?? (read.data?.type === "file" ? read.data.url : null), failed: read.isError }
}

const FRESH_MS = 60_000

export const useFile = (path: string): Content => {
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  const read = useQuery({
    queryKey: ["file", environmentId, sessionId, path],
    queryFn: async () => {
      const content = await api.file({ sessionId, environmentId, path })

      return `data:${Transcript.mediaTypeOf(path)};base64,${Base64.encode(content)}`
    },
    staleTime: FRESH_MS,
    gcTime: OUT_OF_SIGHT_MS,
  })

  return { url: read.data ?? null, failed: read.isError }
}
