const LONG_LINE = 80

export const composerTall = (text: string): boolean => text.includes("\n") || text.length > LONG_LINE
