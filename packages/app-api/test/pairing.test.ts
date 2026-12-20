import { describe, expect, it } from "vitest"

import { credentialsFromManual, credentialsFromPairing } from "../src/pairing.ts"

describe("pairing", () => {
  it("trims a manual server URL and token", () => {
    expect(credentialsFromManual(" http://127.0.0.1:4096/ ", " secret ")).toEqual({
      url: "http://127.0.0.1:4096",
      token: "secret",
    })
  })

  it("leaves QR pairing as a later seam", () => {
    expect(credentialsFromPairing("vibest://pair")).toBeNull()
  })
})
