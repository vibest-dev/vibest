export const CARD_DELAY = 500
export const CARD_STAY = 300
export const CARD_SWITCH = 350

export interface RowCard {
  readonly open: string | null
  readonly shown: boolean
  readonly pending: string | null
  readonly clicked: string | null
}

export const NO_CARD: RowCard = { open: null, shown: false, pending: null, clicked: null }

export const rowEntered = (card: RowCard, id: string): RowCard => {
  if (card.clicked === id) return card

  if (card.open === id) return { ...card, pending: null, clicked: null }

  if (card.open !== null && card.shown) return { ...card, pending: id, clicked: null }

  return { open: id, shown: false, pending: null, clicked: null }
}

export const rowLeft = (card: RowCard, id: string): RowCard => {
  if (card.pending === id) return { ...card, pending: null }

  if (card.open === id && !card.shown) return { ...card, open: null }

  return card
}

export const cardShown = (card: RowCard, id: string): RowCard => (card.open === id ? { ...card, shown: true } : card)

export const cardEntered = (card: RowCard, id: string): RowCard =>
  card.open === id ? { ...card, shown: true, pending: null } : card

export const cardSwitch = (card: RowCard, id: string): RowCard =>
  card.pending === id ? { open: id, shown: false, pending: null, clicked: null } : card

export const cardExpired = (card: RowCard, id: string): RowCard => {
  if (card.open !== id) return card

  if (card.pending !== null) return { open: card.pending, shown: false, pending: null, clicked: null }

  return { ...card, open: null, shown: false }
}

export const cardClosed = (card: RowCard): RowCard => ({
  open: null,
  shown: false,
  pending: null,
  clicked: card.open ?? card.clicked,
})

export const sidebarLeft = (card: RowCard): RowCard => ({ ...card, clicked: null })
