import type { Miniflare } from "miniflare"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { decodeBase64, decodeHex, encodeHex, encoder, sha256Hex } from "../src/crypto.ts"
import { signUnsubscribeToken } from "../src/index.ts"
import {
  concatBytes,
  createHarness,
  createLocalD1,
  DEFAULT_NOW_MS,
  generateTestKeys,
  generateTestPhone,
  importFixturePhone,
  makeLetterBase64,
  NEWS_SECRET,
  PUSH_TOKEN_A,
  PUSH_TOKEN_B,
  readYourDevicesFixture,
  signPhoneAuth,
  type SignTokenOptions,
  type TestKeys,
  VALID_RING,
} from "./fixture.ts"

describe("account service", () => {
  let mf: Miniflare
  let db: D1Database
  let keys: TestKeys

  beforeAll(async () => {
    const local = await createLocalD1()
    mf = local.mf
    db = local.db
    keys = await generateTestKeys()
  })

  afterAll(async () => {
    await mf.dispose()
  })

  beforeEach(async () => {
    await db.batch([
      db.prepare("DELETE FROM letter"),
      db.prepare("DELETE FROM phone"),
      db.prepare("DELETE FROM person"),
    ])
  })

  it("matches the shared your-devices.json worked fixture for commits, digits, letters, and signed request", async () => {
    const fixture = readYourDevicesFixture()
    const harness = createHarness(db, keys)
    const newPhone = await importFixturePhone(fixture.newDevice)
    const existingPhone = await importFixturePhone(fixture.existingDevice)
    const commitLabel = concatBytes(encoder.encode("vibest.pair.commit.v1"), Uint8Array.of(0x00))
    const codeLabel = concatBytes(encoder.encode("vibest.pair.code.v1"), Uint8Array.of(0x00))

    expect(await sha256Hex(decodeHex(fixture.newDevice.linkKey))).toBe(fixture.newDevice.phoneId)
    expect(await sha256Hex(decodeHex(fixture.existingDevice.linkKey))).toBe(fixture.existingDevice.phoneId)

    const newCommit = await sha256Hex(
      concatBytes(
        commitLabel,
        decodeHex(fixture.newDevice.linkKey),
        decodeBase64(fixture.newDevice.sealKey),
        decodeHex(fixture.newDevice.nonce),
      ),
    )

    const existingCommit = await sha256Hex(
      concatBytes(
        commitLabel,
        decodeHex(fixture.existingDevice.linkKey),
        decodeBase64(fixture.existingDevice.sealKey),
        decodeHex(fixture.existingDevice.nonce),
      ),
    )

    expect(newCommit).toBe(fixture.newDevice.commit)
    expect(existingCommit).toBe(fixture.existingDevice.commit)

    const codeHashBuf = new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        concatBytes(
          codeLabel,
          decodeHex(fixture.newDevice.linkKey),
          decodeBase64(fixture.newDevice.sealKey),
          decodeHex(fixture.newDevice.nonce),
          decodeHex(fixture.existingDevice.linkKey),
          decodeBase64(fixture.existingDevice.sealKey),
          decodeHex(fixture.existingDevice.nonce),
        ),
      ),
    )

    expect(encodeHex(codeHashBuf)).toBe(fixture.pairing.codeHash)
    const digits = String(new DataView(codeHashBuf.buffer).getUint32(0, false) % 1_000_000).padStart(6, "0")

    expect(digits).toBe(fixture.pairing.digits)
    expect(`${digits.slice(0, 3)} ${digits.slice(3)}`).toBe(fixture.pairing.formatted)
    expect(decodeBase64(fixture.baseLetter.sealed)[0]).toBe(0x01)
    expect(decodeBase64(fixture.baseLetter.sealed).byteLength).toBe(4096)
    expect(decodeBase64(fixture.authLetter.sealed)[0]).toBe(0x02)
    expect(decodeBase64(fixture.authLetter.sealed).byteLength).toBe(4096)
    expect(decodeBase64(fixture.ring.sealed).byteLength).toBe(2096)
    expect(fixture.ring.sealed.length).toBe(2796)
    expect(await sha256Hex(encoder.encode(fixture.signedRequest.body))).toBe(fixture.signedRequest.bodySha256)

    harness.setNowMs(fixture.signedRequest.timestamp * 1000)
    expect((await harness.signInPhone(existingPhone, { sub: "fixture-person", pushToken: PUSH_TOKEN_A })).status).toBe(
      200,
    )
    expect((await harness.signInPhone(newPhone, { sub: "fixture-person" })).status).toBe(200)

    const fixtureSend = await harness.account.fetch(
      new Request(`https://account.vibest.dev${fixture.signedRequest.path}`, {
        method: fixture.signedRequest.method,
        headers: {
          authorization: fixture.signedRequest.authorization,
          "content-type": "application/json",
        },
        body: fixture.signedRequest.body,
      }),
      harness.env,
    )

    expect(fixtureSend.status).toBe(201)
    expect(harness.relayCalls).toEqual([{ token: PUSH_TOKEN_A, sealed: fixture.ring.sealed }])

    const existingInbox = (await (await harness.signedRequest(existingPhone, "GET", "/phones")).json()) as {
      readonly letters: ReadonlyArray<{ readonly id: number; readonly sealed: string }>
    }

    expect(existingInbox.letters).toHaveLength(1)
    expect(existingInbox.letters[0]!.sealed).toBe(fixture.baseLetter.sealed)

    const sendAuth = await harness.signedRequest(
      existingPhone,
      "POST",
      `/phones/${newPhone.id}/letters`,
      JSON.stringify({ sealed: fixture.authLetter.sealed }),
    )

    expect(sendAuth.status).toBe(201)

    const newInbox = (await (await harness.signedRequest(newPhone, "GET", "/phones")).json()) as {
      readonly letters: ReadonlyArray<{ readonly id: number; readonly sealed: string }>
    }

    expect(newInbox.letters).toHaveLength(1)
    expect(newInbox.letters[0]!.sealed).toBe(fixture.authLetter.sealed)
  })

  it("stores only the three schema tables, keeps email only with the news tick, and handles signing in twice", async () => {
    const harness = createHarness(db, keys)
    const phone1 = await generateTestPhone()
    const phone2 = await generateTestPhone()
    const otherPhone = await generateTestPhone()

    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ readonly name: string }>()

    expect(tables.results.map((row) => row.name)).toEqual(["letter", "person", "phone"])

    const noNewsRes = await harness.signInPhone(otherPhone, {
      sub: "apple-no-news",
      email: "should-not-store@privaterelay.appleid.com",
      news: false,
    })

    expect(noNewsRes.status).toBe(200)
    expect(await noNewsRes.json()).toEqual({
      personId: expect.stringMatching(/^p_/),
      phoneId: otherPhone.id,
      news: false,
    })

    const noNewsPerson = await db
      .prepare("SELECT email, news_on, created_on FROM person WHERE apple_id = ?")
      .bind("apple-no-news")
      .first<{ readonly email: string | null; readonly news_on: string | null; readonly created_on: string }>()

    expect(noNewsPerson).toEqual({ email: null, news_on: null, created_on: "2027-02-03" })

    const firstSignIn = await harness.signInPhone(phone1, {
      sub: "apple-user-1",
      email: "news@privaterelay.appleid.com",
      news: true,
      pushToken: PUSH_TOKEN_A.toUpperCase(),
    })

    expect(firstSignIn.status).toBe(200)

    const firstBody = (await firstSignIn.json()) as {
      readonly personId: string
      readonly phoneId: string
      readonly news: boolean
    }

    expect(firstBody.phoneId).toBe(phone1.id)
    expect(firstBody.news).toBe(true)

    const secondSignIn = await harness.signInPhone(phone2, { sub: "apple-user-1", news: false })

    expect(secondSignIn.status).toBe(200)
    const secondBody = (await secondSignIn.json()) as { readonly personId: string; readonly news: boolean }

    expect(secondBody.personId).toBe(firstBody.personId)
    expect(secondBody.news).toBe(true)

    const queued = makeLetterBase64(1)
    expect(
      (await harness.signedRequest(phone2, "POST", `/phones/${phone1.id}/letters`, JSON.stringify({ sealed: queued })))
        .status,
    ).toBe(201)

    harness.advanceDays(3)

    const repeatSignIn = await harness.signInPhone(phone1, { sub: "apple-user-1" })

    expect(repeatSignIn.status).toBe(200)
    expect(await repeatSignIn.json()).toEqual({ personId: firstBody.personId, phoneId: phone1.id, news: true })

    const phoneCount = await db
      .prepare("SELECT COUNT(*) AS count FROM phone WHERE person_id = ?")
      .bind(firstBody.personId)
      .first<{ readonly count: number }>()

    expect(phoneCount?.count).toBe(2)

    const readRes = await harness.signedRequest(phone1, "GET", "/phones")

    expect(readRes.status).toBe(200)

    const readBody = (await readRes.json()) as {
      readonly phones: ReadonlyArray<{
        readonly id: string
        readonly linkKey: string
        readonly sealKey: string
        readonly canRing: boolean
        readonly seenOn: string
      }>
      readonly letters: ReadonlyArray<{ readonly id: number; readonly sealed: string }>
    }

    expect(readBody.phones.find((item) => item.id === phone1.id)).toEqual({
      id: phone1.id,
      linkKey: phone1.linkKey,
      sealKey: phone1.sealKey,
      canRing: true,
      seenOn: "2027-02-03",
    })
    expect(readBody.letters).toHaveLength(1)
    expect(readBody.letters[0]!.sealed).toBe(queued)
  })

  it("rejects wrong, expired, or mismatched Apple tokens and refreshes JWKS on key rotation", async () => {
    const harness = createHarness(db, keys)
    const phone = await generateTestPhone()
    const otherPhone = await generateTestPhone()

    const badCases: ReadonlyArray<SignTokenOptions> = [
      { privateKey: keys.rsaRogue.privateKey },
      { kid: "unknown-kid" },
      { iss: "https://evil.example" },
      { aud: "com.other.app" },
      { exp: Math.floor(DEFAULT_NOW_MS / 1000) - 1 },
      { nonce: otherPhone.id },
      { nonce: undefined },
    ]

    for (const tokenOverrides of badCases) {
      const response = await harness.signInPhone(phone, { tokenOverrides })

      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ error: "invalid_token" })
    }

    const unsignedRes = await harness.account.fetch(
      new Request("https://account.vibest.dev/signin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          identityToken: await harness.signIdentityToken({ nonce: phone.id }),
          linkKey: phone.linkKey,
          sealKey: phone.sealKey,
        }),
      }),
      harness.env,
    )

    expect(unsignedRes.status).toBe(401)
    expect((await harness.signInPhone(phone)).status).toBe(200)
    const fetchesBefore = harness.getJwksFetches()

    harness.addRotatedKey()

    const rotatedRes = await harness.signInPhone(otherPhone, {
      tokenOverrides: { kid: keys.rsaRotated.kid, privateKey: keys.rsaRotated.privateKey },
    })

    expect(rotatedRes.status).toBe(200)
    expect(harness.getJwksFetches()).toBe(fetchesBefore + 1)
  })

  it("rejects calls signed with somebody else's key, stale timestamps, or tampered requests", async () => {
    const harness = createHarness(db, keys)
    const alicePhone1 = await generateTestPhone()
    const alicePhone2 = await generateTestPhone()
    const bobPhone = await generateTestPhone()
    const strangerPhone = await generateTestPhone()

    expect((await harness.signInPhone(alicePhone1, { sub: "alice" })).status).toBe(200)
    expect((await harness.signInPhone(alicePhone2, { sub: "alice" })).status).toBe(200)
    expect((await harness.signInPhone(bobPhone, { sub: "bob" })).status).toBe(200)

    const impersonated = await harness.signedRequest(bobPhone, "GET", "/phones", undefined, {
      phoneIdOverride: alicePhone1.id,
    })

    expect(impersonated.status).toBe(401)
    expect((await harness.signedRequest(strangerPhone, "GET", "/phones")).status).toBe(401)

    const stale = await harness.signedRequest(alicePhone1, "GET", "/phones", undefined, {
      timestampOffsetSeconds: -301,
    })

    expect(stale.status).toBe(401)

    const signedForPhones = await signPhoneAuth(
      alicePhone1,
      "GET",
      "/phones",
      new Uint8Array(0),
      Math.floor(harness.now() / 1000),
    )

    const tamperedPath = await harness.account.fetch(
      new Request(`https://account.vibest.dev/phones/${alicePhone2.id}`, {
        method: "DELETE",
        headers: { authorization: signedForPhones },
      }),
      harness.env,
    )

    expect(tamperedPath.status).toBe(401)

    const bodyA = encoder.encode(JSON.stringify({ pushToken: PUSH_TOKEN_A }))
    const bodyB = encoder.encode(JSON.stringify({ pushToken: PUSH_TOKEN_B }))
    const sigForA = await signPhoneAuth(alicePhone1, "PATCH", "/phone", bodyA, Math.floor(harness.now() / 1000))

    const tamperedBody = await harness.account.fetch(
      new Request("https://account.vibest.dev/phone", {
        method: "PATCH",
        headers: { authorization: sigForA, "content-type": "application/json" },
        body: bodyB,
      }),
      harness.env,
    )

    expect(tamperedBody.status).toBe(401)
    expect(
      (
        await harness.signedRequest(
          bobPhone,
          "POST",
          `/phones/${alicePhone1.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(7) }),
        )
      ).status,
    ).toBe(404)
    expect((await harness.signedRequest(bobPhone, "DELETE", `/phones/${alicePhone1.id}`)).status).toBe(404)
  })

  it("delivers exact 4,096-byte letters once, rings only when ring is supplied, and clears gone push tokens", async () => {
    const harness = createHarness(db, keys)
    const phone1 = await generateTestPhone()
    const phone2 = await generateTestPhone()

    expect((await harness.signInPhone(phone1, { sub: "alice", pushToken: PUSH_TOKEN_A })).status).toBe(200)
    expect((await harness.signInPhone(phone2, { sub: "alice" })).status).toBe(200)

    const letter1 = makeLetterBase64(10)
    const letter2 = makeLetterBase64(20)
    const letter3 = makeLetterBase64(30)

    expect(
      (
        await harness.signedRequest(
          phone2,
          "POST",
          `/phones/${phone1.id}/letters`,
          JSON.stringify({ sealed: letter1.slice(0, -4) }),
        )
      ).status,
    ).toBe(400)
    expect(
      (
        await harness.signedRequest(
          phone2,
          "POST",
          `/phones/${phone1.id}/letters`,
          JSON.stringify({ sealed: letter1, ring: "bad-ring" }),
        )
      ).status,
    ).toBe(400)
    expect(
      (await harness.signedRequest(phone1, "POST", `/phones/${phone1.id}/letters`, JSON.stringify({ sealed: letter1 })))
        .status,
    ).toBe(400)

    expect(
      (await harness.signedRequest(phone2, "POST", `/phones/${phone1.id}/letters`, JSON.stringify({ sealed: letter1 })))
        .status,
    ).toBe(201)
    expect(harness.relayCalls).toHaveLength(0)

    expect(
      (
        await harness.signedRequest(
          phone2,
          "POST",
          `/phones/${phone1.id}/letters`,
          JSON.stringify({ sealed: letter2, ring: VALID_RING }),
        )
      ).status,
    ).toBe(201)
    expect(harness.relayCalls).toEqual([{ token: PUSH_TOKEN_A, sealed: VALID_RING }])

    expect(
      (
        await harness.signedRequest(
          phone1,
          "POST",
          `/phones/${phone2.id}/letters`,
          JSON.stringify({ sealed: letter3, ring: VALID_RING }),
        )
      ).status,
    ).toBe(201)
    expect(harness.relayCalls).toHaveLength(1)

    const firstFetch = await harness.signedRequest(phone1, "GET", "/phones")

    expect(firstFetch.status).toBe(200)

    const firstData = (await firstFetch.json()) as {
      readonly phones: ReadonlyArray<Record<string, string | boolean>>
      readonly letters: ReadonlyArray<{ readonly id: number; readonly sealed: string }>
    }

    expect(firstData.phones).toHaveLength(2)

    for (const item of firstData.phones) expect(Object.hasOwn(item, "pushToken")).toBe(false)

    expect(firstData.letters).toHaveLength(2)
    expect(firstData.letters[0]!.sealed).toBe(letter1)
    expect(firstData.letters[1]!.sealed).toBe(letter2)

    const secondFetch = await harness.signedRequest(phone1, "GET", "/phones")

    expect(secondFetch.status).toBe(200)
    const secondData = (await secondFetch.json()) as { readonly letters: ReadonlyArray<{ readonly id: number }> }

    expect(secondData.letters).toEqual([])

    harness.setRelayResponder(async () => Response.json({ error: "retry" }, { status: 503 }))
    expect(
      (
        await harness.signedRequest(
          phone2,
          "POST",
          `/phones/${phone1.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(40), ring: VALID_RING }),
        )
      ).status,
    ).toBe(201)

    harness.setRelayResponder(async () => Response.json({ error: "gone" }, { status: 410 }))
    expect(
      (
        await harness.signedRequest(
          phone2,
          "POST",
          `/phones/${phone1.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(50), ring: VALID_RING }),
        )
      ).status,
    ).toBe(201)

    const afterGone = await harness.signedRequest(phone1, "GET", "/phones")

    const afterGoneData = (await afterGone.json()) as {
      readonly phones: ReadonlyArray<{ readonly id: string; readonly canRing: boolean }>
      readonly letters: ReadonlyArray<{ readonly id: number }>
    }

    expect(afterGoneData.phones.find((item) => item.id === phone1.id)?.canRing).toBe(false)
    expect(afterGoneData.letters).toHaveLength(2)
  })

  it("renews only via PATCH /phone, advances seen_on at most once a week, and turns off news", async () => {
    const harness = createHarness(db, keys)
    const phone = await generateTestPhone()

    expect(
      (await harness.signInPhone(phone, { sub: "alice", email: "a@privaterelay.appleid.com", news: true })).status,
    ).toBe(200)

    harness.advanceDays(6)

    const day6 = await harness.signedRequest(phone, "PATCH", "/phone", JSON.stringify({ pushToken: PUSH_TOKEN_B }))

    expect(day6.status).toBe(200)
    expect(await day6.json()).toEqual({ seenOn: "2027-02-03", canRing: true })

    harness.advanceDays(4)

    const readOnly = (await (await harness.signedRequest(phone, "GET", "/phones")).json()) as {
      readonly phones: ReadonlyArray<{ readonly id: string; readonly seenOn: string }>
    }

    expect(readOnly.phones[0]!.seenOn).toBe("2027-02-03")

    const day10 = await harness.signedRequest(
      phone,
      "PATCH",
      "/phone",
      JSON.stringify({ pushToken: null, news: false }),
    )

    expect(day10.status).toBe(200)
    expect(await day10.json()).toEqual({ seenOn: "2027-02-13", canRing: false })

    const person = await db
      .prepare("SELECT email, news_on FROM person WHERE apple_id = ?")
      .bind("alice")
      .first<{ readonly email: string | null; readonly news_on: string | null }>()

    expect(person).toEqual({ email: null, news_on: null })

    harness.advanceDays(7)

    const day17 = await harness.signedRequest(phone, "PATCH", "/phone", "{}")

    expect(day17.status).toBe(200)
    expect(await day17.json()).toEqual({ seenOn: "2027-02-20", canRing: false })
  })

  it("removes a phone with its letters and deletes an account only when Apple's subject matches", async () => {
    const harness = createHarness(db, keys)
    const phone1 = await generateTestPhone()
    const phone2 = await generateTestPhone()
    const phone3 = await generateTestPhone()

    expect((await harness.signInPhone(phone1, { sub: "alice" })).status).toBe(200)
    expect((await harness.signInPhone(phone2, { sub: "alice" })).status).toBe(200)
    expect((await harness.signInPhone(phone3, { sub: "alice" })).status).toBe(200)

    expect(
      (
        await harness.signedRequest(
          phone1,
          "POST",
          `/phones/${phone2.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(2) }),
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await harness.signedRequest(
          phone1,
          "POST",
          `/phones/${phone3.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(3) }),
        )
      ).status,
    ).toBe(201)

    expect((await harness.signedRequest(phone1, "DELETE", `/phones/${phone2.id}`)).status).toBe(204)
    expect((await harness.signedRequest(phone2, "GET", "/phones")).status).toBe(401)
    expect((await harness.signedRequest(phone1, "DELETE", `/phones/${phone2.id}`)).status).toBe(404)

    const remainingLetters = await db.prepare("SELECT phone_id FROM letter").all<{ readonly phone_id: string }>()

    expect(remainingLetters.results.map((row) => row.phone_id)).toEqual([phone3.id])

    expect(
      (await harness.signedRequest(phone1, "DELETE", "/account", JSON.stringify({ authorizationCode: "bad-code" })))
        .status,
    ).toBe(400)

    harness.registerAppleCode("missing-id-token-code", null)
    expect(
      (
        await harness.signedRequest(
          phone1,
          "DELETE",
          "/account",
          JSON.stringify({ authorizationCode: "missing-id-token-code" }),
        )
      ).status,
    ).toBe(400)
    expect(harness.revocations).toHaveLength(0)

    harness.registerAppleCode("other-user-code", "someone-else")
    expect(
      (
        await harness.signedRequest(
          phone1,
          "DELETE",
          "/account",
          JSON.stringify({ authorizationCode: "other-user-code" }),
        )
      ).status,
    ).toBe(400)
    expect(harness.revocations).toHaveLength(0)

    harness.registerAppleCode("valid-delete-code", "alice", "rt_alice_123")

    const deleteRes = await harness.signedRequest(
      phone1,
      "DELETE",
      "/account",
      JSON.stringify({ authorizationCode: "valid-delete-code" }),
    )

    expect(deleteRes.status).toBe(204)
    expect(harness.revocations).toEqual([{ token: "rt_alice_123", tokenTypeHint: "refresh_token" }])

    const people = await db.prepare("SELECT COUNT(*) AS count FROM person").first<{ readonly count: number }>()
    const phones = await db.prepare("SELECT COUNT(*) AS count FROM phone").first<{ readonly count: number }>()
    const letters = await db.prepare("SELECT COUNT(*) AS count FROM letter").first<{ readonly count: number }>()

    expect(people?.count).toBe(0)
    expect(phones?.count).toBe(0)
    expect(letters?.count).toBe(0)
  })

  it("handles Apple notices for email-disabled, consent-revoked, and account-deleted, plus news unsubscribe links", async () => {
    const harness = createHarness(db, keys)
    const alicePhone = await generateTestPhone()
    const bobPhone = await generateTestPhone()

    const aliceSignIn = await harness.signInPhone(alicePhone, {
      sub: "alice",
      email: "alice@privaterelay.appleid.com",
      news: true,
    })

    const alicePersonId = ((await aliceSignIn.json()) as { readonly personId: string }).personId

    expect(
      (await harness.signInPhone(bobPhone, { sub: "bob", email: "bob@privaterelay.appleid.com", news: true })).status,
    ).toBe(200)

    const forgedNotice = await harness.account.fetch(
      new Request("https://account.vibest.dev/apple/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payload: await harness.signNotice({
            type: "account-deleted",
            sub: "alice",
            privateKey: keys.rsaRogue.privateKey,
          }),
        }),
      }),
      harness.env,
    )

    expect(forgedNotice.status).toBe(401)

    const disableEmailRes = await harness.account.fetch(
      new Request("https://account.vibest.dev/apple/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload: await harness.signNotice({ type: "email-disabled", sub: "bob" }) }),
      }),
      harness.env,
    )

    expect(disableEmailRes.status).toBe(200)

    const bobRow = await db
      .prepare("SELECT email, news_on FROM person WHERE apple_id = ?")
      .bind("bob")
      .first<{ readonly email: string | null; readonly news_on: string | null }>()

    expect(bobRow).toEqual({ email: null, news_on: null })
    expect((await harness.signedRequest(bobPhone, "GET", "/phones")).status).toBe(200)

    const consentRevokedRes = await harness.account.fetch(
      new Request("https://account.vibest.dev/apple/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payload: await harness.signNotice({ type: "consent-revoked", sub: "bob", asObject: true }),
        }),
      }),
      harness.env,
    )

    expect(consentRevokedRes.status).toBe(200)
    expect((await harness.signedRequest(bobPhone, "GET", "/phones")).status).toBe(401)

    const badUnsub = await harness.account.fetch(
      new Request(`https://account.vibest.dev/unsubscribe?token=${alicePersonId}.${"a".repeat(43)}`),
      harness.env,
    )

    expect(badUnsub.status).toBe(400)
    expect(await badUnsub.text()).toBe("Invalid link.")

    const validToken = await signUnsubscribeToken(NEWS_SECRET, alicePersonId)

    const goodUnsub = await harness.account.fetch(
      new Request(`https://account.vibest.dev/unsubscribe?token=${encodeURIComponent(validToken)}`),
      harness.env,
    )

    expect(goodUnsub.status).toBe(200)
    expect(await goodUnsub.text()).toBe("News switched off.")

    const postUnsub = await harness.account.fetch(
      new Request("https://account.vibest.dev/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: validToken }).toString(),
      }),
      harness.env,
    )

    expect(postUnsub.status).toBe(200)

    const aliceRow = await db
      .prepare("SELECT email, news_on FROM person WHERE id = ?")
      .bind(alicePersonId)
      .first<{ readonly email: string | null; readonly news_on: string | null }>()

    expect(aliceRow).toEqual({ email: null, news_on: null })

    const deleteNoticeRes = await harness.account.fetch(
      new Request("https://account.vibest.dev/apple/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload: await harness.signNotice({ type: "account-deleted", sub: "alice" }) }),
      }),
      harness.env,
    )

    expect(deleteNoticeRes.status).toBe(200)
    expect((await harness.signedRequest(alicePhone, "GET", "/phones")).status).toBe(401)
  })

  it("removes phones idle for 30 days with their letters and cleans up persons without phones or news in the nightly run", async () => {
    const harness = createHarness(db, keys)
    const expiredNoNewsA = await generateTestPhone()
    const expiredNoNewsB = await generateTestPhone()
    const expiredWithNews = await generateTestPhone()
    const mixedOld = await generateTestPhone()
    const mixedFresh = await generateTestPhone()

    expect((await harness.signInPhone(expiredNoNewsA, { sub: "gone-person" })).status).toBe(200)
    expect((await harness.signInPhone(expiredNoNewsB, { sub: "gone-person" })).status).toBe(200)
    expect(
      (
        await harness.signInPhone(expiredWithNews, {
          sub: "news-person",
          email: "n@privaterelay.appleid.com",
          news: true,
        })
      ).status,
    ).toBe(200)
    expect((await harness.signInPhone(mixedOld, { sub: "mixed-person" })).status).toBe(200)

    expect(
      (
        await harness.signedRequest(
          expiredNoNewsB,
          "POST",
          `/phones/${expiredNoNewsA.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(1) }),
        )
      ).status,
    ).toBe(201)

    harness.advanceDays(1)
    expect((await harness.signInPhone(mixedFresh, { sub: "mixed-person" })).status).toBe(200)
    expect(
      (
        await harness.signedRequest(
          mixedOld,
          "POST",
          `/phones/${mixedFresh.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(2) }),
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await harness.signedRequest(
          mixedFresh,
          "POST",
          `/phones/${mixedOld.id}/letters`,
          JSON.stringify({ sealed: makeLetterBase64(3) }),
        )
      ).status,
    ).toBe(201)

    harness.advanceDays(29)

    await harness.account.scheduled({ scheduledTime: harness.now(), cron: "0 3 * * *", noRetry() {} }, harness.env)

    const remainingPersons = await db
      .prepare("SELECT apple_id FROM person ORDER BY apple_id")
      .all<{ readonly apple_id: string }>()

    const remainingPhones = await db.prepare("SELECT id FROM phone ORDER BY id").all<{ readonly id: string }>()

    const remainingLetters = await db
      .prepare("SELECT phone_id FROM letter ORDER BY id")
      .all<{ readonly phone_id: string }>()

    expect(remainingPersons.results.map((row) => row.apple_id)).toEqual(["mixed-person", "news-person"])
    expect(remainingPhones.results.map((row) => row.id)).toEqual([mixedFresh.id])
    expect(remainingLetters.results.map((row) => row.phone_id)).toEqual([mixedFresh.id])
  })
})
