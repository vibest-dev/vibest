const PAGE = 640

const HIGH = 600

const SHARE = 0.32

const LIST = { min: 280, max: 380 } as const

export const listWidthIn = ({ width, height }: { readonly width: number; readonly height: number }): number | null => {
  const list = Math.min(Math.max(Math.round(width * SHARE), LIST.min), LIST.max)

  return width - list < PAGE || height < HIGH ? null : list
}
