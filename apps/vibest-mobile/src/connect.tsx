import { DEMO_MACHINE, DEMO_URL } from "@vibest/app-api/demo"
import { type Computer, inviteOf, signIn } from "@vibest/app-api/pairing"
import { CameraView, useCameraPermissions } from "expo-camera"
import Constants from "expo-constants"
import { useState } from "react"
import { Linking, Platform, StyleSheet, View } from "react-native"

import type { ComputerStore } from "./credentials.ts"
import { ICONS } from "./icon.tsx"
import { radius, space, useTheme } from "./theme.ts"
import { Button, Callout, Coded, Field, Ghost, Screen, Section, Txt } from "./ui.tsx"

const DEMO: Computer = { id: DEMO_MACHINE, name: "Demo", url: DEMO_URL, token: "demo", deviceId: "demo" }

const phoneName = () => Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone")

export function Connect({
  store,
  link,
  onConnected,
}: {
  store: ComputerStore
  link?: string
  onConnected: (computer: Computer) => void
}) {
  const [answered, setAnswered] = useState<string>()
  const [pasted, setPasted] = useState("")
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  const [permission, askPermission] = useCameraPermissions()
  const theme = useTheme()
  const asked = link === undefined || link === answered ? null : inviteOf(link)

  const failed = (message: string) => {
    setBusy(false)
    setProblem(message)
  }

  const save = (computer: Computer) =>
    store.add(computer).then(
      () => onConnected(computer),
      () => failed("Could not save the connection on this phone."),
    )

  const connect = (text: string) => {
    setAnswered(link)
    setScanning(false)
    setProblem("")
    setBusy(true)
    void signIn(text, phoneName()).then(save, (error: Error) => failed(error.message))
  }

  const scan = () => {
    setProblem("")

    if (permission?.granted) {
      setScanning(true)

      return
    }

    void askPermission().then(({ granted }) =>
      granted
        ? setScanning(true)
        : setProblem("Vibest may not use the camera. Allow it in Settings, or paste the link."),
    )
  }

  if (asked !== null && link !== undefined)
    return (
      <Screen>
        <Head text="This link signs this phone in to the computer. It can then read and steer your agents there." />
        <Txt kind="headline">{`Connect to ${asked.host}?`}</Txt>
        <View style={styles.actions}>
          <Button onPress={() => connect(link)} testID="connect-go">
            Connect
          </Button>
          <Ghost onPress={() => setAnswered(link)}>Not now</Ghost>
        </View>
      </Screen>
    )

  return (
    <Screen form>
      <Head
        text={
          store.demoOnly
            ? "The web preview runs the demo only. Connect to a computer from the phone app."
            : "Run `vibest device add` on the computer, then scan the code it shows."
        }
      />
      {problem === "" ? null : (
        <Callout
          action={
            permission?.canAskAgain === false && !permission.granted
              ? { label: "Open Settings", onPress: () => void Linking.openSettings() }
              : undefined
          }
          icon={ICONS.error}
          title={problem}
          tone="error"
        />
      )}
      {scanning ? (
        <CameraView
          accessibilityLabel="Camera"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => connect(data)}
          style={[styles.camera, { backgroundColor: theme.fill }]}
        />
      ) : null}
      {store.demoOnly ? null : (
        <>
          <Button busy={busy} disabled={busy} icon={ICONS.camera} onPress={scanning ? () => setScanning(false) : scan}>
            {scanning ? "Stop scanning" : "Scan the code"}
          </Button>
          <Section
            footer="The phone reaches the computer through Tailscale: install it on both and sign in to the same account."
            title="Or paste the link"
          >
            <Field
              label="Link"
              onChange={setPasted}
              placeholder="https://…ts.net/auth/enter?code=…"
              testID="connect-link"
              url
              value={pasted}
            />
          </Section>
        </>
      )}
      <View style={styles.actions}>
        {store.demoOnly ? null : (
          <Button
            disabled={busy || pasted.trim() === ""}
            kind="secondary"
            onPress={() => connect(pasted)}
            testID="connect-go"
          >
            Connect
          </Button>
        )}
        <Ghost disabled={busy} onPress={() => void save(DEMO)}>
          Try the demo
        </Ghost>
      </View>
    </Screen>
  )
}

function Head({ text }: { text: string }) {
  return (
    <View style={styles.head}>
      <Txt accessibilityRole="header" kind="largeTitle">
        Connect
      </Txt>
      <Txt color={useTheme().mutedForeground}>
        <Coded>{text}</Coded>
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  head: { gap: space.sm, paddingTop: space.xl },
  camera: {
    aspectRatio: 1,
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    borderRadius: radius.group,
    overflow: "hidden",
  },
  actions: { gap: space.xs },
})
