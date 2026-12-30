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

const written = new Map<string, string>()

export const existing = new Set<string>(["file:///photo.jpg", "file:///notes.txt"])

export class File {
  constructor(
    readonly place: string,
    readonly name = "",
  ) {}

  readonly bytes = async () => new Uint8Array([1, 2, 3])

  get exists() {
    return this.name === "" ? existing.has(this.place) : written.has(this.name)
  }

  textSync() {
    return written.get(this.name) ?? ""
  }

  async write(text: string, { encoding = "utf8" } = {}) {
    written.set(this.name, encoding === "base64" ? atob(text) : text)
  }

  async preview() {
    previewed.push(this.textSync())
  }
}
