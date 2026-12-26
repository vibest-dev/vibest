import { DEMO_URL } from "@vibest/app-api/demo"
import { credentialsFromManual } from "@vibest/app-api/pairing"
import { useState } from "react"
import { Platform, StatusBar, StyleSheet, Text, View } from "react-native"

import type { CredentialStore } from "./credentials.ts"
import { useTheme } from "./theme.ts"
import { Button, Field, Ghost, Screen, Section } from "./ui.tsx"

export function Connect({ store, onConnected }: { store: CredentialStore; onConnected: () => void }) {
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const theme = useTheme()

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
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.large, { color: theme.foreground }]}>
          Connect
        </Text>
        <Text style={[styles.lead, { color: theme.mutedForeground }]}>
          {store.demoOnly
            ? "The web preview runs the demo only. Connect to a server from the phone app."
            : "Connect to a vibest server on your network, or look around in the demo."}
        </Text>
      </View>
      {store.demoOnly ? null : (
        <Section footer={error === "" ? "Pairing by QR code comes later." : error} title="Server">
          <Field label="Server URL" onChange={setUrl} placeholder="http://192.168.1.20:4096" url value={url} />
          <Field label="Token" onChange={setToken} secret value={token} />
        </Section>
      )}
      <View style={styles.actions}>
        {store.demoOnly ? null : (
          <Button disabled={busy} onPress={() => save(url, token)}>
            Connect
          </Button>
        )}
        <Ghost disabled={busy} onPress={() => save(DEMO_URL, "demo")}>
          Try the demo
        </Ghost>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { gap: 8, paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) + 24 : 24 },
  large: { fontSize: 34, fontWeight: "700", lineHeight: 41 },
  lead: { fontSize: 17, lineHeight: 22 },
  actions: { gap: 4 },
})
