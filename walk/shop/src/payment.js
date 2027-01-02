const PROVIDER = "https://pay.fernway.example"

const signIn = async (send) => (await send(`${PROVIDER}/session`, { method: "POST" })).json()

export const pay = async (cents, send = fetch) => {
  const session = await signIn(send)
  const answer = await send(`${PROVIDER}/charge`, {
    method: "POST",
    headers: { authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ cents }),
  })

  return answer.json()
}
