export interface RowCard {
  readonly open: string | null
  readonly clicked: string | null
}

export const NO_CARD: RowCard = { open: null, clicked: null }

export const rowEntered = (card: RowCard, id: string): RowCard =>
  card.clicked === id ? card : { open: id, clicked: null }

export const cardClosed = (card: RowCard): RowCard => ({ open: null, clicked: card.open ?? card.clicked })

export const sidebarLeft = (card: RowCard): RowCard => ({ open: card.open, clicked: null })
