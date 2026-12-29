export const DEFAULT_QUESTION_WEIGHT = 0.65
export const MIN_QUESTION_HEIGHT = 120
export const MIN_UPPER_HEIGHT = 140
const RESIZE_TOLERANCE = 12
const MIN_MIDDLE_HEIGHT = 84

export const maxQuestionRatio = (expanded: boolean, hasControls: boolean): number =>
  expanded && hasControls ? 2 / 3 : 0.5

export const maxQuestionHeight = (panelHeight: number, expanded: boolean, hasControls: boolean): number =>
  Math.max(MIN_QUESTION_HEIGHT, Math.floor(panelHeight * maxQuestionRatio(expanded, hasControls)))

export const estimatePanelHeight = (paneHeight: number, weight: number): number => {
  if (paneHeight <= 0 || weight <= 0) return 0

  const fraction = weight / (1 + weight)

  return paneHeight / fraction
}

export const shouldScrollAll = (
  maxPaneHeight: number,
  pinnedHeight: number,
  controlsHeight: number,
  hasMiddle: boolean,
): boolean => {
  if (maxPaneHeight <= 0) return false

  if (!hasMiddle) return pinnedHeight > maxPaneHeight

  const room = Math.max(0, maxPaneHeight - pinnedHeight)

  return room < MIN_MIDDLE_HEIGHT || (controlsHeight > 0 && controlsHeight + 36 > room)
}

export const nextQuestionWeight = (
  paneHeight: number,
  naturalHeight: number,
  currentWeight: number,
  expanded: boolean,
  hasControls: boolean,
): number | null => {
  if (paneHeight <= 0 || naturalHeight <= 0 || currentWeight <= 0) return null

  const panelHeight = estimatePanelHeight(paneHeight, currentWeight)

  if (panelHeight <= MIN_QUESTION_HEIGHT + MIN_UPPER_HEIGHT) {
    const cap = maxQuestionRatio(expanded, hasControls)
    const maxW = cap / (1 - cap)

    return Math.abs(currentWeight - maxW) > 0.08 ? maxW : null
  }

  const maxH = maxQuestionHeight(panelHeight, expanded, hasControls)
  const targetH = Math.min(Math.max(naturalHeight, MIN_QUESTION_HEIGHT), maxH)

  if (Math.abs(targetH - paneHeight) <= RESIZE_TOLERANCE) return null

  const upperH = Math.max(panelHeight - targetH, MIN_UPPER_HEIGHT)
  const cap = maxQuestionRatio(expanded, hasControls)
  const maxW = cap / (1 - cap)
  const next = Math.min(Math.max(targetH / upperH, 0.16), maxW)

  return Math.abs(next - currentWeight) > 0.02 ? Math.round(next * 1000) / 1000 : null
}
