const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i

const SCHEME = /^[a-z][a-z\d+.-]*:/i

export const pictureIn = (directory: string, address: string): string | null => {
  const path = decodeURIComponent(address.replace(/^file:\/\//, ""))

  if (SCHEME.test(path) || path.startsWith("//") || !PICTURE.test(path)) return null
  const folders: string[] = []

  for (const part of (path.startsWith("/") ? path : `${directory}/${path}`).split("/")) {
    if (part === "..") folders.pop()
    else if (part !== "" && part !== ".") folders.push(part)
  }

  const whole = `/${folders.join("/")}`

  return whole.startsWith(`${directory}/`) ? whole.slice(directory.length + 1) : null
}
