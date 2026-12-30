const PHOTO = { uri: "file:///photo.jpg", fileName: "photo.jpg", mimeType: "image/jpeg" }

export const UIImagePickerPreferredAssetRepresentationMode = { Compatible: "compatible" }

export const requestCameraPermissionsAsync = async () => ({ granted: true })

export const launchCameraAsync = async () => ({ canceled: false, assets: [PHOTO] })

export const launchImageLibraryAsync = launchCameraAsync

export const getDocumentAsync = async () => ({
  canceled: false,
  assets: [{ uri: "file:///notes.txt", name: "notes.txt", mimeType: "text/plain" }],
})

export const Paths = { document: "document", cache: "cache" }

export const previewed: string[] = []

export const written = new Map<string, string | Uint8Array>()

export const existing = new Set<string>(["file:///photo.jpg", "file:///notes.txt"])

export class File {
  constructor(
    readonly place: string,
    readonly name = "",
  ) {}

  get uri() {
    return this.name === "" ? this.place : `file:///${this.place}/${this.name}`
  }

  readonly bytes = async () => {
    const stored = written.get(this.uri)

    if (stored === undefined) return new Uint8Array([1, 2, 3])

    return stored instanceof Uint8Array ? stored : new TextEncoder().encode(stored)
  }

  get exists() {
    return written.has(this.uri) || existing.has(this.uri)
  }

  textSync() {
    const stored = written.get(this.uri)

    return stored === undefined || stored instanceof Uint8Array ? "" : stored
  }

  async write(content: string | Uint8Array, { encoding = "utf8" } = {}) {
    written.set(this.uri, content instanceof Uint8Array ? content : encoding === "base64" ? atob(content) : content)
  }

  delete() {
    written.delete(this.uri)
    existing.delete(this.uri)
  }

  async preview() {
    previewed.push(this.textSync())
  }
}
