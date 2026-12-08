export const encodeHeaderValue = (value: string) => String.fromCharCode(...new TextEncoder().encode(value))
