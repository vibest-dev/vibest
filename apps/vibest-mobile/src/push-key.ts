import { VibestPush } from "../modules/vibest-push/index.ts"

export const readPushPublicKey = async (): Promise<string | null> =>
  VibestPush === null ? null : VibestPush.publicKey()
