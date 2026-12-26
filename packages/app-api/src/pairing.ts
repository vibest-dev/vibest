export interface Credentials {
  readonly url: string
  readonly token: string
}

export const credentialsFromManual = (url: string, token: string): Credentials => ({
  url: url.trim().replace(/\/$/, ""),
  token: token.trim(),
})

export const credentialsFromPairing = (_payload: string): Credentials | null => null
