import { File, Paths } from "expo-file-system"

const isText = (base64: string) => !atob(base64.slice(0, 4096)).includes("\0")

export const openFile = async (name: string, url: string): Promise<void> => {
  const content = url.slice(url.indexOf(",") + 1)
  const file = new File(Paths.cache, name)

  await file.write(content, { encoding: "base64" })
  await file.preview().catch((error) => {
    if (!isText(content)) throw error

    return file.preview({ mimeType: "text/plain" })
  })
}
