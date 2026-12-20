import { DEMO_URL } from "@vibest/app-api/demo"
import { credentialsFromManual } from "@vibest/app-api/pairing"
import { useState } from "react"

import type { CredentialStore } from "./credentials.ts"
import { Body, Button, Field, Ghost, Muted, Row, Screen, Title } from "./ui.tsx"

export function Connect({ store, onConnected }: { store: CredentialStore; onConnected: () => void }) {
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const save = (serverUrl: string, secret: string) => {
    const credentials = credentialsFromManual(serverUrl, secret)

    if (credentials.url === "" || credentials.token === "") {
      setError("Enter the server URL and the token.")

      return
    }

    setBusy(true)
    setError("")
    void store.write(credentials).then(onConnected, () => {
      setBusy(false)
      setError("Could not save the connection.")
    })
  }

  return (
    <Screen>
      <Title>Connect</Title>
      <Body>Enter the vibest server URL and the bearer token. Pairing by QR comes later.</Body>
      <Field label="Server URL" onChange={setUrl} placeholder="http://192.168.1.20:4096" value={url} />
      <Field label="Token" onChange={setToken} secret value={token} />
      {error === "" ? null : <Muted>{error}</Muted>}
      <Row>
        <Button disabled={busy} onPress={() => save(url, token)}>
          Connect
        </Button>
        <Ghost disabled={busy} onPress={() => save(DEMO_URL, "demo")}>
          Try the demo
        </Ghost>
      </Row>
    </Screen>
  )
}
