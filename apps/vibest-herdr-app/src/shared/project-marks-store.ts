import { setShared, shared } from "herdr"

import type { MarkChoice } from "./project-mark.ts"

const MARKS_KEY = "vibest.project-marks"
const FAVICONS_KEY = "vibest.project-favicons"

type MarksMap = Readonly<Record<string, MarkChoice>>

type FaviconsMap = Readonly<Record<string, string>>

const noMarks: MarksMap = {}
const noFavicons: FaviconsMap = {}
const marksCache = { raw: "", value: noMarks }
const faviconsCache = { raw: "", value: noFavicons }

export const savedMarks = (): Record<string, MarkChoice> => {
  try {
    const raw = localStorage.getItem(MARKS_KEY)

    if (!raw) return {}

    const marks: Record<string, MarkChoice> = JSON.parse(raw)

    return marks ?? {}
  } catch {
    return {}
  }
}

export const projectMarks = (): MarksMap => {
  const fromShared = shared(MARKS_KEY)
  const raw = fromShared ? String(fromShared) : (localStorage.getItem(MARKS_KEY) ?? "")

  if (raw !== marksCache.raw) {
    marksCache.raw = raw

    try {
      marksCache.value = raw === "" ? {} : JSON.parse(raw)
    } catch {
      marksCache.value = {}
    }
  }

  return marksCache.value
}

export const publishMarks = (marks: MarksMap): void => {
  const raw = JSON.stringify(marks)

  localStorage.setItem(MARKS_KEY, raw)

  if (String(shared(MARKS_KEY) ?? "") !== raw) setShared(MARKS_KEY, raw)
}

export const projectFavicons = (): FaviconsMap => {
  const raw = String(shared(FAVICONS_KEY) ?? "")

  if (raw !== faviconsCache.raw) {
    faviconsCache.raw = raw

    try {
      faviconsCache.value = raw === "" ? {} : JSON.parse(raw)
    } catch {
      faviconsCache.value = {}
    }
  }

  return faviconsCache.value
}

export const publishFavicons = (favicons: FaviconsMap): void => {
  const raw = JSON.stringify(favicons)

  if (String(shared(FAVICONS_KEY) ?? "") !== raw) setShared(FAVICONS_KEY, raw)
}
