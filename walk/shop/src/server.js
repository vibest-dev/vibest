import http from "node:http"

import { plants } from "./catalog.js"
import { checkout } from "./checkout.js"

const body = async (request) => {
  let text = ""
  for await (const part of request) text += part

  return JSON.parse(text)
}

http
  .createServer(async (request, response) => {
    const answer = request.url === "/checkout" ? await checkout(await body(request)) : plants

    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify(answer))
  })
  .listen(8080)
