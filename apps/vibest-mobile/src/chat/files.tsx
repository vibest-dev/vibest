import { useQuery } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { type Attached, isPicture } from "@vibest/app-api/turns"
import { Image } from "expo-image"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { space, useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"
import { useChatPlace } from "./context.ts"
import { PictureViewer } from "./picture-viewer.tsx"
import { Spinner } from "./spinner.tsx"

const useContentUrl = ({ ref, url }: Attached) => {
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  const read = useQuery({
    queryKey: ["transcript-part", environmentId, sessionId, ref, "file"],
    queryFn: () => api.part(sessionId, environmentId, ref ?? ""),
    enabled: ref !== null && url === null,
  })

  return { url: url ?? (read.data?.type === "file" ? read.data.url : null), failed: read.isError }
}

const TALLEST = 260

const WIDEST = 220

const sizeOf = (width: number, height: number) => {
  const scale = Math.min(WIDEST / width, TALLEST / height)

  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

function Picture({ file }: { file: Attached }) {
  const theme = useTheme()
  const { url, failed } = useContentUrl(file)
  const [size, setSize] = useState({ width: WIDEST, height: 150 })
  const [open, setOpen] = useState(false)

  if (failed) return <FileChip name={file.name} />

  return (
    <>
      <Pressable
        accessibilityLabel={`Picture ${file.name}`}
        accessibilityRole="imagebutton"
        disabled={url === null}
        onPress={() => setOpen(true)}
        style={[styles.picture, size, { backgroundColor: theme.fill }]}
      >
        {url === null ? (
          <Spinner />
        ) : (
          <Image
            contentFit="cover"
            onLoad={({ source }) => setSize(sizeOf(source.width, source.height))}
            source={{ uri: url }}
            style={size}
          />
        )}
      </Pressable>
      {url === null || !open ? null : <PictureViewer name={file.name} onClose={() => setOpen(false)} url={url} />}
    </>
  )
}

export function FileChip({ name }: { name: string }) {
  const theme = useTheme()

  return (
    <View accessibilityLabel={`File ${name}`} accessible style={[styles.file, { backgroundColor: theme.fill }]}>
      <Icon color={theme.mutedForeground} name={ICONS.file} size={18} />
      <Txt kind="subhead" numberOfLines={1} style={styles.name}>
        {name}
      </Txt>
    </View>
  )
}

export function FilesRow({ files, mine }: { files: readonly Attached[]; mine: boolean }) {
  return (
    <View style={[styles.files, mine ? styles.mine : null]}>
      {files.map((file, n) =>
        isPicture(file) ? (
          <Picture file={file} key={file.ref ?? n} />
        ) : (
          <FileChip key={file.ref ?? n} name={file.name} />
        ),
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  files: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: space.sm, paddingBottom: space.sm },
  mine: { justifyContent: "flex-end" },
  picture: { borderRadius: 16, borderCurve: "continuous", overflow: "hidden", justifyContent: "center" },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    maxWidth: 260,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: "continuous",
    paddingHorizontal: space.md,
  },
  name: { flexShrink: 1 },
})
