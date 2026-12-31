import type { Attachment } from "@vibest/app-api/draft"
import { isPicture } from "@vibest/app-api/turns"
import { Image } from "expo-image"
import { useRef } from "react"
import { Pressable, ScrollView, StyleSheet, View } from "react-native"

import { type ActionIcon, Icon } from "../icon.tsx"
import { FileTile, TILE_SM } from "../marks.tsx"
import { Sheet } from "../sheet.tsx"
import { space, useTheme } from "../theme.ts"
import { ListRow, RowIcon, Section, tap, Txt } from "../ui.tsx"
import { chooseFiles, choosePhotos, takePhoto } from "./attach.ts"
import { PictureButton } from "./picture.tsx"

export function AttachmentStrip({ files, onRemove }: { files: readonly Attachment[]; onRemove: (at: number) => void }) {
  const theme = useTheme()

  if (files.length === 0) return null

  return (
    <ScrollView
      contentContainerStyle={styles.attachments}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {files.map((file, n) => (
        <View key={`${file.name}${n}`} style={styles.attachment}>
          {isPicture(file) && file.url !== null ? (
            <PictureButton content={{ url: file.url, failed: false }} name={file.name} style={styles.thumb}>
              {(url) => <Image contentFit="contain" source={{ uri: url }} style={styles.thumb} />}
            </PictureButton>
          ) : (
            <View style={[styles.file, { backgroundColor: theme.fill }]}>
              <FileTile path={file.name} size={TILE_SM} />
              <Txt kind="small" numberOfLines={2} style={styles.name}>
                {file.name}
              </Txt>
            </View>
          )}
          <Pressable
            accessibilityLabel={`Remove ${file.name}`}
            accessibilityRole="button"
            hitSlop={12}
            onPress={() => {
              tap()
              onRemove(n)
            }}
            style={[styles.remove, { backgroundColor: theme.foreground }]}
          >
            <Icon color={theme.background} name="x" size={10} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  )
}

const SOURCES: ReadonlyArray<{ readonly label: string; readonly icon: ActionIcon; readonly choose: typeof takePhoto }> =
  [
    { label: "Take a photo", icon: "camera", choose: takePhoto },
    { label: "Choose photos", icon: "image", choose: choosePhotos },
    { label: "Choose files", icon: "file-text", choose: chooseFiles },
  ]

export function AttachSheet({
  open,
  onClose,
  onChosen,
  onFailed,
}: {
  open: boolean
  onClose: () => void
  onChosen: (files: readonly Attachment[]) => void
  onFailed: (why: string) => void
}) {
  const chosen = useRef<typeof takePhoto | null>(null)

  const closed = () => {
    const choose = chosen.current

    chosen.current = null
    onClose()

    if (choose !== null)
      void choose()
        .then(onChosen)
        .catch((error: Error) => {
          console.warn(error)
          onFailed(
            choose === takePhoto
              ? "Camera access is off. Allow Vibest to use the camera in Settings."
              : "Couldn't attach this. Try choosing it again.",
          )
        })
  }

  return (
    <Sheet onClose={closed} open={open} title="Add to the message">
      <Section>
        {SOURCES.map(({ label, icon, choose }) => (
          <ListRow
            key={label}
            leading={<RowIcon name={icon} />}
            onPress={() => {
              tap()
              chosen.current = choose
              onClose()
            }}
            title={label}
          />
        ))}
      </Section>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  attachments: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.md },
  attachment: { width: 72, height: 72 },
  thumb: { width: 72, height: 72, borderRadius: 14 },
  file: { flex: 1, padding: 6, borderRadius: 14, borderCurve: "continuous", justifyContent: "space-between" },
  name: { flexShrink: 1 },
  remove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
})
