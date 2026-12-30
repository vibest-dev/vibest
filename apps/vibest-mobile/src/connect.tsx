import { DEMO_MACHINE, DEMO_URL } from "@vibest/app-api/demo"
import { type Computer, inviteOf, signIn } from "@vibest/app-api/pairing"
import { CameraView, useCameraPermissions } from "expo-camera"
import Constants from "expo-constants"
import { useContext, useEffect, useRef, useState } from "react"
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from "react-native"

import { ComputersContext } from "./computers.ts"
import type { ComputerStore } from "./credentials.ts"
import { AppleSignInButton } from "./devices/apple-button"
import { useOptionalYourDevices } from "./devices/context.tsx"
import { ICONS } from "./icon.tsx"
import { phone } from "./iroh.ts"
import { IOS } from "./platform.ts"
import { PairingCard } from "./screens/devices.tsx"
import { radius, space, useTheme } from "./theme.ts"
import { Button, Callout, Coded, Field, Screen, Section, Txt } from "./ui.tsx"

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
  const [waitingForOther, setWaitingForOther] = useState(false)
  const [preferScan, setPreferScan] = useState(false)
  const [permission, askPermission] = useCameraPermissions()
  const theme = useTheme()
  const computers = useContext(ComputersContext)
  const yourDevices = useOptionalYourDevices()
  const knownCount = useRef(computers?.list.length ?? 0)
  const asked = link === undefined || link === answered ? null : inviteOf(link)
  const activeSnapshot = yourDevices.snapshot

  const hasNewPairing =
    activeSnapshot.pairings.some((each) => each.role === "new") || activeSnapshot.waitingForComputers

  const showWaiting =
    yourDevices.offered && activeSnapshot.account !== null && !preferScan && (waitingForOther || hasNewPairing)

  useEffect(() => {
    const current = computers?.list ?? []

    if (!showWaiting) {
      knownCount.current = current.length

      return
    }

    if (current.length > knownCount.current && current[0] !== undefined) {
      knownCount.current = current.length
      setWaitingForOther(false)
      onConnected(current[0])
    }
  }, [computers?.list, onConnected, showWaiting])

  const failed = (message: string) => {
    setAnswered(link)
    setBusy(false)
    setProblem(message)
  }

  const save = (computer: Computer) =>
    store.add(computer).then(
      () => {
        if (computer.url !== DEMO_URL) void yourDevices.shareComputer(computer)

        onConnected(computer)
      },
      () => failed("Could not save the connection on this phone."),
    )

  const signInOtherPhone = async () => {
    setProblem("")
    setPreferScan(false)

    if (await yourDevices.signIn(false)) setWaitingForOther(true)
  }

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

  if (showWaiting) {
    const { pairings, serviceError, busy: devicesBusy, waitingForComputers } = activeSnapshot
    const activePairing = pairings.find((each) => each.role === "new") ?? pairings[0]

    return (
      <Screen onRefresh={async () => void (await yourDevices.sync())} reading>
        <Head text="Bring your computers over from another phone or tablet." />
        {serviceError === null ? null : (
          <Callout
            action={{ label: "Try again", onPress: () => void yourDevices.sync() }}
            icon={ICONS.offline}
            text="You can still connect by scanning a code."
            title={serviceError}
            tone="idle"
          />
        )}
        {activePairing !== undefined ? (
          <PairingCard
            busy={devicesBusy}
            onAllow={(pairId) => void yourDevices.allow(pairId)}
            onReject={(pairId) => {
              yourDevices.reject(pairId)
              setWaitingForOther(false)
              setPreferScan(true)
            }}
            onSameNumber={(pairId) => void yourDevices.confirmSameNumber(pairId)}
            onScanInstead={() => {
              setWaitingForOther(false)
              setPreferScan(true)
            }}
            pairing={activePairing}
          />
        ) : (
          <View style={[styles.waitingCard, { backgroundColor: theme.card, borderColor: theme.separator }]}>
            <Txt kind="label">{waitingForComputers ? "Waiting for your computers" : "Open Vibest on your iPhone"}</Txt>
            <Txt kind="small">
              {waitingForComputers
                ? "They will appear here as soon as your other device sends them."
                : "Tap Allow there to send your computers to this device."}
            </Txt>
            <View style={styles.waitingRow}>
              <ActivityIndicator color={IOS ? undefined : theme.tint} size="small" />
              <Txt kind="small">Waiting…</Txt>
            </View>
            <View style={styles.actions}>
              <Button disabled={devicesBusy} kind="secondary" onPress={() => void yourDevices.sync()}>
                Check again
              </Button>
              <Button
                disabled={devicesBusy}
                kind="plain"
                onPress={() => {
                  setWaitingForOther(false)
                  setPreferScan(true)
                }}
                testID="scan-instead"
              >
                Scan a code instead
              </Button>
            </View>
          </View>
        )}
      </Screen>
    )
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
          {yourDevices.offered && activeSnapshot.account === null ? (
            <Section
              bare
              footer="Sign in with Apple to bring your computers over from another phone or tablet."
              title="Already use Vibest on another phone?"
            >
              <AppleSignInButton
                busy={yourDevices.snapshot.busy}
                disabled={busy || yourDevices.snapshot.busy}
                onPress={() => void signInOtherPhone()}
                testID="connect-apple-sign-in"
              />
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
  waitingCard: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  waitingRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
})
