export const VibestPush = {
  publicKey: async () => "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=",
  deviceIdentity: async () => ({
    linkKey: "00".repeat(32),
    phoneId: "11".repeat(32),
    sealKey: "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=",
  }),
  phoneId: async () => "11".repeat(32),
  signRequest: async () => `Ed25519 ${"11".repeat(32)}.0.${"a".repeat(86)}`,
  randomHex: async (bytes: number) => "aa".repeat(bytes),
  pairCommit: async () => "22".repeat(32),
  pairCode: async () => "707 857",
  sealBaseLetter: async () => `${"A".repeat(5462)}==`,
  sealAuthLetter: async () => `${"B".repeat(5462)}==`,
  letterMode: async () => 1,
  openBaseLetter: async () => "{}",
  openAuthLetter: async () => null,
  sealRing: async () => `${"R".repeat(2795)}=`,
  signInWithApple: async () => null,
}

export const NativeAppleSignInButton = null
