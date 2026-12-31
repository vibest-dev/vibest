import { requireNativeView, requireOptionalNativeModule } from "expo"
import type { ComponentType } from "react"
import type { ViewProps } from "react-native"

export interface DeviceIdentity {
  readonly linkKey: string
  readonly phoneId: string
  readonly sealKey: string
}

export interface OpenedAuthLetter {
  readonly senderSealKey: string
  readonly json: string
}

export interface AppleSignInResult {
  readonly identityToken: string
  readonly authorizationCode: string
}

export interface VibestPushNative {
  readonly publicKey: () => Promise<string>
  readonly deviceIdentity: (linkPrivateKey: Uint8Array) => Promise<DeviceIdentity>
  readonly phoneId: (linkKeyHex: string) => Promise<string>
  readonly signRequest: (
    linkPrivateKey: Uint8Array,
    method: string,
    path: string,
    timestamp: number,
    body: string,
  ) => Promise<string>
  readonly randomHex: (byteCount: number) => Promise<string>
  readonly pairCommit: (linkKeyHex: string, sealKeyBase64: string, nonceHex: string) => Promise<string>
  readonly pairCode: (
    newLinkKeyHex: string,
    newSealKeyBase64: string,
    newNonceHex: string,
    existingLinkKeyHex: string,
    existingSealKeyBase64: string,
    existingNonceHex: string,
  ) => Promise<string>
  readonly sealBaseLetter: (json: string, recipientSealKey: string) => Promise<string>
  readonly sealAuthLetter: (json: string, recipientSealKey: string) => Promise<string>
  readonly letterMode: (sealed: string) => Promise<number>
  readonly openBaseLetter: (sealed: string) => Promise<string>
  readonly openAuthLetter: (sealed: string, trustedSealKeys: readonly string[]) => Promise<OpenedAuthLetter | null>
  readonly sealRing: (json: string, recipientSealKey: string) => Promise<string>
  readonly signInWithApple: (nonce: string | null, requestEmail: boolean) => Promise<AppleSignInResult | null>
}

export interface NativeAppleSignInButtonProps extends ViewProps {
  readonly dark: boolean
  readonly disabled?: boolean
  readonly onPress?: () => void
}

export const VibestPush = requireOptionalNativeModule<VibestPushNative>("VibestPush")

export const NativeAppleSignInButton: ComponentType<NativeAppleSignInButtonProps> | null =
  VibestPush === null ? null : requireNativeView<NativeAppleSignInButtonProps>("VibestPush")
