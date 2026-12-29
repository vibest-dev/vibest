import { File, Paths } from "expo-file-system"

const fileNamed = (name: string) => new File(Paths.document, `${name}.json`)

export const readStored = (name: string): string | null => {
  const file = fileNamed(name)

  return file.exists ? file.textSync() : null
}

export const writeStored = (name: string, text: string): void => {
  void fileNamed(name).write(text)
}
