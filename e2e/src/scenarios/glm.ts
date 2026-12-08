import { Skip } from "../world.ts"

export const glmSecrets = () => {
  const key = process.env.FX_TCPA_KEY
  const url = process.env.VIBEST_E2E_GLM_URL

  if (!key || !url) throw new Skip("FX_TCPA_KEY or VIBEST_E2E_GLM_URL is not set")

  return { FX_TCPA_KEY: key, VIBEST_E2E_GLM_URL: url }
}

export const GLM_PI_EXTENSION = `export default (pi) =>
  pi.registerProvider("glm", {
    baseUrl: process.env.VIBEST_E2E_GLM_URL,
    apiKey: "$FX_TCPA_KEY",
    api: "anthropic-messages",
    models: [
      {
        id: "glm-5.4",
        name: "GLM 5.4",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 100000,
        maxTokens: 8000,
      },
    ],
  })
`
