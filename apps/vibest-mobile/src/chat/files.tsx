import { useMutation } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { type Attached, isPicture, type Place } from "@vibest/app-api/turns"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { useToast } from "../toast.tsx"
import { tap, Txt } from "../ui.tsx"
import { useChatPlace } from "./context.ts"
import { openFile } from "./open-file.ts"
import { Picture } from "./picture.tsx"
import { Spinner } from "./spinner.tsx"

function FileChip({ file: { name, place } }: { file: Attached }) {
  const theme = useTheme()
  const toast = useToast()
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  const open = useMutation({
    mutationFn: async (at: Place) => {
      const read = await api.part({ sessionId, environmentId, ...at })

      if (read.type === "file") await openFile(name, read.url)
    },
    onError: () => toast({ text: `Couldn't open ${name}`, failed: true }),
  })

  return (
    <Pressable
      accessibilityLabel={`File ${name}`}
      accessibilityRole="button"
      accessibilityState={{ busy: open.isPending }}
      android_ripple={{ color: theme.pressed }}
      disabled={place === null || open.isPending}
      onPress={() => {
        tap()

        if (place !== null) open.mutate(place)
      }}
      style={({ pressed }) => [styles.file, { backgroundColor: pressed && IOS ? theme.pressed : theme.fill }]}
    >
      {open.isPending ? <Spinner /> : <Icon color={theme.mutedForeground} name={ICONS.file} size={18} />}
      <Txt kind="subhead" numberOfLines={1} style={styles.name}>
        {name}
      </Txt>
    </Pressable>
  )
}

export function FilesRow({ files, mine }: { files: readonly Attached[]; mine: boolean }) {
  return (
    <View style={[styles.files, mine ? styles.mine : null]}>
      {files.map((file, n) => {
        const chip = <FileChip file={file} key={n} />

        return isPicture(file) ? <Picture file={file} instead={chip} key={n} /> : chip
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  files: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: space.sm, paddingBottom: space.sm },
  mine: { justifyContent: "flex-end" },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    maxWidth: 260,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    paddingHorizontal: space.md,
  },
  name: { flexShrink: 1 },
})
