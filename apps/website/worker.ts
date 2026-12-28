export default {
  async fetch(request: Request, env: { ASSETS: { fetch: typeof fetch } }) {
    const file = await env.ASSETS.fetch(request)
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "")

    if (!file.ok || !range) return file

    const whole = await file.blob()
    const start = Number(range[1])
    const end = Math.min(range[2] ? Number(range[2]) : Infinity, whole.size - 1)
    const headers = new Headers(file.headers)
    headers.set("Content-Range", `bytes ${start}-${end}/${whole.size}`)
    headers.set("Content-Length", String(end - start + 1))

    return new Response(whole.slice(start, end + 1), { status: 206, headers })
  },
}
