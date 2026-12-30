import { requireOptionalNativeModule } from "expo"

interface VibestPush {
  readonly publicKey: () => Promise<string>
}

export const VibestPush = requireOptionalNativeModule<VibestPush>("VibestPush")
