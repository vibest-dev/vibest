import type { Line } from "@vibest/app-api/rows"
import type { Attached } from "@vibest/app-api/turns"
import { Image } from "expo-image"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native"
import { useSafeAreaFrame } from "react-native-safe-area-context"

import { Icon, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { READABLE_WIDTH, space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { useWide } from "../wide.ts"
import { useChatPlace } from "./context.ts"
import { type Content, useAttached, useFile } from "./part.ts"
import { PictureViewer } from "./picture-viewer.tsx"
import { Spinner } from "./spinner.tsx"

export function PictureButton({
  name,
  content: { url, failed },
  style,
  children,
}: {
  name: string
  content: Content
  style: ViewStyle
  children: (url: string) => ReactNode
}) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  const instead = failed ? <Icon color={theme.faint} name={ICONS.photo} size={20} /> : <Spinner />

  return (
    <>
      <Pressable
        accessibilityLabel={`Image ${name}`}
        accessibilityRole="imagebutton"
        disabled={url === null}
        onPress={() => setOpen(true)}
        style={[styles.picture, { backgroundColor: theme.fill }, style]}
      >
        {url === null ? instead : children(url)}
      </Pressable>
      {url === null || !open ? null : <PictureViewer name={name} onClose={() => setOpen(false)} url={url} />}
    </>
  )
}

const TALLEST = 260

const WIDEST = 220

const sizeOf = (width: number, height: number) => {
  const scale = Math.min(WIDEST / width, TALLEST / height)

  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

export function Picture({ file, instead }: { file: Attached; instead: ReactNode }) {
  const content = useAttached(file)
  const [size, setSize] = useState({ width: WIDEST, height: 150 })

  if (content.failed) return instead

  return (
    <PictureButton content={content} name={file.name} style={size}>
      {(url) => (
        <Image
          contentFit="cover"
          onLoad={({ source }) => setSize(sizeOf(source.width, source.height))}
          source={{ uri: url }}
          style={size}
        />
      )}
    </PictureButton>
  )
}

const NAMED_TALLEST = 360

export function NamedPicture({ path, name }: { path: string; name: string }) {
  const content = useFile(path)
  const [size, setSize] = useState({ width: WIDEST, height: 150 })

  if (content.failed) return <Txt>{name}</Txt>

  const { width, height } = size
  const maxHeight = Math.min(height, NAMED_TALLEST)
  const maxWidth = (maxHeight * width) / height

  return (
    <PictureButton
      content={content}
      name={name}
      style={{ width: "100%", maxWidth, maxHeight, aspectRatio: width / height }}
    >
      {(url) => (
        <Image
          contentFit="cover"
          onLoad={({ source }) => setSize({ width: source.width, height: source.height })}
          source={{ uri: url }}
          style={styles.whole}
        />
      )}
    </PictureButton>
  )
}

const SMALL = 72

const GAP = space.sm

function SmallPicture({ file, width }: { file: Attached; width: number }) {
  const content = useAttached(file)

  return (
    <PictureButton content={content} name={file.name} style={{ ...styles.small, width }}>
      {(url) => <Image contentFit="cover" source={{ uri: url }} style={styles.whole} />}
    </PictureButton>
  )
}

export function PicturesRow({ files, folds }: Pick<Extract<Line, { readonly type: "pictures" }>, "files" | "folds">) {
  const theme = useTheme()
  const { toggle } = useChatPlace()
  const frame = useSafeAreaFrame()
  const page = useWide()?.page ?? frame.width
  const room = Math.min(page, READABLE_WIDTH) - 2 * space.lg
  const places = Math.floor((room + GAP) / (SMALL + GAP))
  const width = (room - (places - 1) * GAP) / places
  const shown = files.length > places ? places - 1 : files.length

  return (
    <View style={styles.row}>
      {files.slice(0, shown).map((file, n) => (
        <SmallPicture file={file} key={n} width={width} />
      ))}
      {shown === files.length ? null : (
        <Pressable
          accessibilityLabel={`Show all ${files.length} pictures`}
          accessibilityRole="button"
          android_ripple={{ color: theme.pressed }}
          onPress={() => {
            tap()
            toggle(folds[0]!, ...folds.slice(1))
          }}
          style={({ pressed }) => [
            styles.picture,
            styles.small,
            { width, backgroundColor: pressed && IOS ? theme.pressed : theme.fill },
          ]}
        >
          <Txt color={theme.mutedForeground} kind="subhead" maxFontSizeMultiplier={1.4} style={styles.more}>
            +{files.length - shown}
          </Txt>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  picture: {
    borderRadius: 16,
    borderCurve: "continuous",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  whole: { width: "100%", height: "100%" },
  row: { flexDirection: "row", gap: GAP, paddingTop: space.xs, paddingBottom: space.sm },
  small: { height: 56, borderRadius: 12 },
  more: { fontWeight: "600", fontVariant: ["tabular-nums"] },
})
