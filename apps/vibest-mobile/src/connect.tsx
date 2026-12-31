import { DEMO_MACHINE, DEMO_URL } from "@vibest/app-api/demo"
import { type Computer, inviteOf, signIn } from "@vibest/app-api/pairing"
import { CameraView, useCameraPermissions } from "expo-camera"
import { useRouter } from "expo-router"
import { useContext, useRef, useState } from "react"
import { Linking, StyleSheet, View } from "react-native"

import { ComputersContext } from "./computers.ts"
import type { ComputerStore } from "./credentials.ts"
import { AppleSignInButton } from "./devices/apple-button.tsx"
import { BringOver, hasBrought, isBringingOver } from "./devices/bring-over.tsx"
import { ServiceProblem } from "./devices/cards.tsx"
import { useWatchDevices, useYourDevices } from "./devices/context.tsx"
import { phonesToAsk } from "./devices/store.ts"
import { ICONS } from "./icon.tsx"
import { phone } from "./iroh.ts"
import { phoneName } from "./phone-name.ts"
import { DEVICES } from "./routes.ts"
import { radius, space, useTheme } from "./theme.ts"
import { Button, Callout, Coded, Field, Screen, Section, Txt } from "./ui.tsx"

const DEMO: Computer = { id: DEMO_MACHINE, name: "Demo", url: DEMO_URL, token: "demo", deviceId: "demo" }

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
  const [scansInstead, setScansInstead] = useState(false)
  const theme = useTheme()
  const router = useRouter()
  const devices = useYourDevices()
  const isFirst = (useContext(ComputersContext)?.list.length ?? 0) === 0
  const bringing = useRef(false)
  const asked = link === undefined || link === answered ? null : inviteOf(link)

  useWatchDevices()

  if (isFirst)
    bringing.current =
      !scansInstead && (isBringingOver(devices.snapshot) || (bringing.current && hasBrought(devices.snapshot)))

  const failed = (message: string) => {
    setAnswered(link)
    setBusy(false)
    setProblem(message)
  }

  const save = (computer: Computer) =>
    store.add(computer).then(
      () => {
        devices.store.shareComputer(computer)
        onConnected(computer)
      },
      () => failed("Could not save the connection on this phone."),
    )

  const connect = (text: string) => {
    setScanning(false)
    setProblem("")
    setBusy(true)
    void signIn(text, phoneName(), phone).then(save, (error: Error) => failed(error.message))
  }

  const scan = () => {
    setProblem("")

    if (permission?.granted) {
      setScanning(true)

      return
    }

    void askPermission().then(({ granted }) =>
      granted ? setScanning(true) : setProblem("Camera access is off. Allow Vibest in Settings, or paste the link."),
    )
  }

  if (asked !== null && link !== undefined)
    return (
      <Screen>
        <Head text="This link connects this phone. It can then read and steer your agents there." />
        <Txt kind="label">Connect to this environment?</Txt>
        <View style={styles.actions}>
          <Button busy={busy} disabled={busy} onPress={() => connect(link)} testID="connect-go">
            Connect
          </Button>
          <Button disabled={busy} kind="plain" onPress={() => setAnswered(link)}>
            Not now
          </Button>
        </View>
      </Screen>
    )

  if (bringing.current)
    return (
      <BringOver
        head={<Head text="Your computers come from the phone or tablet you already use." />}
        onScan={() => setScansInstead(true)}
      />
    )

  const bringOver = () =>
    void devices.store.signIn(false).then((isSignedIn) => {
      if (isSignedIn && !isFirst) router.push(DEVICES)
    })

  const askAgain = () => {
    setScansInstead(false)
    void devices.store.askAgain()
  }

  const action =
    pasted.trim() === "" ? (
      <Button disabled={busy} kind="plain" onPress={() => void save(DEMO)}>
        Try the demo
      </Button>
    ) : (
      <Button busy={busy} disabled={busy} onPress={() => connect(pasted)} testID="connect-go">
        Connect
      </Button>
    )

  return (
    <Screen footer={action} form>
      <Head
        note={store.demoOnly ? undefined : "Or run `vibest environment invite` there."}
        text={
          store.demoOnly
            ? "The web preview runs the demo only. Connect from the phone app."
            : "On your computer, open Settings, then Environments, and scan the code."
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
            footer="The phone reaches it from anywhere, over an encrypted connection only the two can read."
            title="Or paste the link"
          >
            <Field
              label="Link"
              onChange={setPasted}
              placeholder="vibest://connect?link=…"
              testID="connect-link"
              url
              value={pasted}
            />
          </Section>
          {devices.offered && devices.snapshot.account === null ? (
            <Section
              bare
              footer="Sign in with Apple, and it lets this one in to your computers."
              title="Already use Vibest on another phone?"
            >
              <ServiceProblem onRetry={bringOver} text="You can still connect by scanning a code." />
              <AppleSignInButton
                busy={devices.snapshot.busy}
                disabled={busy || devices.snapshot.busy}
                onPress={bringOver}
                testID="connect-apple-sign-in"
              />
            </Section>
          ) : null}
          {devices.offered && devices.snapshot.account !== null && isFirst ? (
            <Section bare title="Already use Vibest on another phone?">
              {isBringingOver(devices.snapshot) ? (
                <Button kind="secondary" onPress={() => setScansInstead(false)} testID="wait-again">
                  Wait for your other device
                </Button>
              ) : phonesToAsk(devices.snapshot).length > 0 ? (
                <Button kind="secondary" onPress={askAgain} testID="ask-again">
                  Ask again
                </Button>
              ) : null}
              <Button kind="plain" onPress={() => router.push(DEVICES)} testID="to-your-devices">
                Your devices
              </Button>
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  )
}

function Head({ text, note }: { text: string; note?: string }) {
  return (
    <View style={styles.head}>
      <Txt accessibilityRole="header" kind="title">
        Connect
      </Txt>
      <Txt color={useTheme().mutedForeground}>
        <Coded>{text}</Coded>
      </Txt>
      {note === undefined ? null : (
        <Txt kind="small">
          <Coded>{note}</Coded>
        </Txt>
      )}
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
