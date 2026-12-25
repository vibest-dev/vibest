import { mediaTypeOf } from "@vibest/app-api/chat"
import type { Attachment } from "@vibest/app-api/draft"
import * as DocumentPicker from "expo-document-picker"
import { File } from "expo-file-system"
import * as ImagePicker from "expo-image-picker"

const QUALITY = 0.7

const read = async (uri: string, name: string, mediaType: string): Promise<Attachment> => ({
  name,
  mediaType,
  url: uri,
  content: await new File(uri).bytes(),
})

const pictures = ({ assets }: ImagePicker.ImagePickerResult) =>
  Promise.all(
    (assets ?? []).map(({ uri, fileName, mimeType }, n) => {
      const type = mimeType ?? "image/jpeg"

      return read(uri, fileName ?? `Photo ${n + 1}.${type.replace("image/", "").replace("jpeg", "jpg")}`, type)
    }),
  )

export const takePhoto = async (): Promise<readonly Attachment[]> => {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync()

  if (!granted) throw new Error("No permission for the camera")

  return pictures(await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: QUALITY }))
}

export const choosePhotos = async (): Promise<readonly Attachment[]> =>
  pictures(
    await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      quality: QUALITY,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    }),
  )

export const chooseFiles = async (): Promise<readonly Attachment[]> => {
  const { assets } = await DocumentPicker.getDocumentAsync({ multiple: true })

  return Promise.all((assets ?? []).map(({ uri, name, mimeType }) => read(uri, name, mimeType ?? mediaTypeOf(name))))
}
