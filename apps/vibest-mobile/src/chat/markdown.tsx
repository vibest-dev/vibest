import { pictureIn } from "@vibest/app-api/pictures"
import MarkdownIt from "markdown-it"
import { Fragment, memo, type ReactNode, useMemo, useState } from "react"
import { type ColorValue, Linking, PixelRatio, StyleSheet, Text, type TextStyle, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { space, type Theme, type, useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"
import { CodeBlock } from "./code.tsx"
import { useDirectory } from "./context.ts"
import { NamedPicture } from "./picture.tsx"
import { Sideways } from "./sideways.tsx"

const parser = new MarkdownIt({ html: false, linkify: true })

const isValid = parser.validateLink

parser.validateLink = (address) => address.startsWith("file://") || isValid(address)

type Token = ReturnType<typeof parser.parse>[number]

interface Node {
  readonly token: Token
  readonly text: string
  readonly children: readonly Node[]
}

const treeOf = (tokens: readonly Token[]): readonly Node[] => {
  const root: Node[] = []
  const stack = [root]

  for (const token of tokens) {
    if (token.nesting === -1) {
      stack.pop()
      continue
    }

    const children: Node[] = token.type === "inline" ? [...treeOf(token.children ?? [])] : []

    stack.at(-1)?.push({ token, text: token.content, children })

    if (token.nesting === 1) stack.push(children)
  }

  return root
}

const WEB = /^(?:https?:|mailto:)/i

const openLink = (href: string) => {
  if (WEB.test(href)) void Linking.openURL(href).catch(() => undefined)
}

const pictureOf = ({ token }: Node) => {
  const address = String(token.attrGet("src") ?? "")

  return { address, name: token.content || address.slice(address.lastIndexOf("/") + 1) }
}

const inlineOf = (nodes: readonly Node[], theme: Theme): ReactNode =>
  nodes.map(({ token, text, children }, n) => {
    switch (token.type) {
      case "text":
        return text
      case "softbreak":
        return " "
      case "hardbreak":
        return "\n"
      case "code_inline":
        return (
          <Text key={n} style={[styles.code, { backgroundColor: theme.fill }]}>
            {token.content}
          </Text>
        )
      case "strong_open":
        return (
          <Text key={n} style={styles.strong}>
            {inlineOf(children, theme)}
          </Text>
        )
      case "em_open":
        return (
          <Text key={n} style={styles.emphasis}>
            {inlineOf(children, theme)}
          </Text>
        )
      case "s_open":
        return (
          <Text key={n} style={styles.struck}>
            {inlineOf(children, theme)}
          </Text>
        )
      case "link_open": {
        const href = String(token.attrGet("href") ?? "")

        return (
          <Text accessibilityRole="link" key={n} onPress={() => openLink(href)} style={styles.link}>
            {inlineOf(children, theme)}
          </Text>
        )
      }

      case "image": {
        const { address, name } = pictureOf(nodes[n]!)

        return WEB.test(address) ? (
          <Text accessibilityRole="link" key={n} onPress={() => openLink(address)} style={styles.link}>
            {name}
          </Text>
        ) : (
          name
        )
      }

      default:
        return token.nesting === 1 ? <Fragment key={n}>{inlineOf(children, theme)}</Fragment> : text
    }
  })

type Piece =
  | { readonly type: "words"; readonly nodes: Node[] }
  | { readonly type: "picture"; readonly path: string; readonly name: string }

const piecesOf = (nodes: readonly Node[], directory: string | undefined): readonly Piece[] => {
  const pieces: Piece[] = []

  for (const node of nodes) {
    const last = pieces.at(-1)
    const { address, name } = pictureOf(node)
    const path = node.token.type === "image" && directory !== undefined ? pictureIn(directory, address) : null

    if (path !== null) pieces.push({ type: "picture", path, name })
    else if (last?.type === "words") last.nodes.push(node)
    else if (node.token.type !== "softbreak") pieces.push({ type: "words", nodes: [node] })
  }

  return pieces
}

function Paragraph({ nodes, color }: { nodes: readonly Node[]; color: ColorValue }) {
  const theme = useTheme()
  const directory = useDirectory()

  return piecesOf(nodes, directory).map((piece, n) =>
    piece.type === "picture" ? (
      <NamedPicture key={n} name={piece.name} path={piece.path} />
    ) : (
      <Txt color={color} key={n} selectable>
        {inlineOf(piece.nodes, theme)}
      </Txt>
    ),
  )
}

const HEADINGS = new Map<string, "title3" | "headline">([
  ["h1", "title3"],
  ["h2", "title3"],
])

const plainOf = (nodes: readonly Node[]): string =>
  nodes.map(({ text, children }) => (children.length > 0 ? plainOf(children) : text)).join("")

const TASK = /^\[([ xX])\] /

const taskOf = (item: Node): boolean | null => {
  const [first] = item.children
  const found = TASK.exec(first?.children[0]?.children[0]?.text ?? "")

  return found === null ? null : found[1] !== " "
}

const withoutBox = (node: Node): Node =>
  node.children.length === 0
    ? { ...node, text: node.text.replace(TASK, "") }
    : { ...node, children: node.children.map((child, n) => (n === 0 ? withoutBox(child) : child)) }

function Marker({ children }: { children: string }) {
  const theme = useTheme()

  return (
    <Txt color={theme.mutedForeground} style={styles.marker}>
      {children}
    </Txt>
  )
}

function ListBlock({ node, color }: { node: Node; color: ColorValue }) {
  const theme = useTheme()
  const ordered = node.token.type === "ordered_list_open"
  const first = Number(node.token.attrGet("start") ?? 1)

  return (
    <View style={styles.list}>
      {node.children.map((item, n) => {
        const task = taskOf(item)

        return (
          <View key={n} style={styles.item}>
            {task === null ? (
              <Marker>{ordered ? `${first + n}.` : "•"}</Marker>
            ) : (
              <View accessibilityLabel={task ? "Done" : "Not done"} accessible style={styles.box}>
                <Icon color={theme.mutedForeground} name={task ? ICONS.checked : ICONS.unchecked} size={17} />
              </View>
            )}
            <View style={styles.itemBody}>
              <Blocks color={color} nodes={(task === null ? item : withoutBox(item)).children} />
            </View>
          </View>
        )
      })}
    </View>
  )
}

const NARROW = 72

const WIDE = 240

const LETTER = 9.4

const FITS = 3

const alignOf = ({ token }: Node): TextStyle["textAlign"] => {
  const style = String(token.attrGet("style") ?? "")

  if (style.includes("right")) return "right"

  return style.includes("center") ? "center" : "left"
}

export const fittingIn = (room: number, wanted: readonly number[]): readonly number[] => {
  const over = wanted.reduce((sum, width) => sum + width, 0) > room
  const narrow = wanted.filter((width) => width <= room / wanted.length)
  const share = (room - narrow.reduce((sum, width) => sum + width, 0)) / (wanted.length - narrow.length)

  return over ? wanted.map((width) => Math.min(width, share)) : wanted
}

function Table({ node }: { node: Node }) {
  const theme = useTheme()
  const rows = node.children.flatMap(({ children }) => children)
  const scale = Math.min(PixelRatio.getFontScale(), 1.8)
  const [room, setRoom] = useState(0)

  const wanted = (rows[0]?.children ?? []).map((_, at) => {
    const letters = Math.max(...rows.map(({ children }) => plainOf(children[at]?.children ?? []).length))

    return Math.min(WIDE, Math.max(NARROW, letters * LETTER + space.md * 2)) * scale
  })

  const fits = wanted.length <= FITS
  const widths = fits && room > 0 ? fittingIn(room, wanted) : wanted

  const table = (
    <View style={[styles.table, { borderColor: theme.separator }]}>
      {rows.map((row, n) => (
        <View
          key={n}
          style={[
            styles.tableRow,
            n === 0 ? { backgroundColor: theme.fill } : [styles.ruled, { borderTopColor: theme.separator }],
          ]}
        >
          {row.children.map((cell, at) => (
            <Txt
              key={at}
              kind="subhead"
              selectable
              style={[styles.cell, { width: widths[at], textAlign: alignOf(cell) }, n === 0 ? styles.strong : null]}
            >
              {inlineOf(cell.children[0]?.children ?? [], theme)}
            </Txt>
          ))}
        </View>
      ))}
    </View>
  )

  return fits ? (
    <View onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.width - 2)}>{table}</View>
  ) : (
    <Sideways>{table}</Sideways>
  )
}

function Block({ node, color }: { node: Node; color: ColorValue }) {
  const theme = useTheme()
  const { token, children } = node

  switch (token.type) {
    case "paragraph_open":
      return <Paragraph color={color} nodes={children[0]?.children ?? []} />
    case "heading_open":
      return (
        <Txt
          accessibilityRole="header"
          color={color}
          kind={HEADINGS.get(token.tag) ?? "headline"}
          selectable
          style={styles.heading}
        >
          {inlineOf(children[0]?.children ?? [], theme)}
        </Txt>
      )
    case "bullet_list_open":
    case "ordered_list_open":
      return <ListBlock color={color} node={node} />
    case "blockquote_open":
      return (
        <View style={[styles.quote, { borderLeftColor: theme.separator }]}>
          <Blocks color={theme.mutedForeground} nodes={children} />
        </View>
      )
    case "fence":
    case "code_block":
      return <CodeBlock code={token.content.trimEnd()} language={token.info.trim().split(/\s/)[0] ?? ""} />
    case "hr":
      return <View style={[styles.rule, { backgroundColor: theme.separator }]} />
    case "table_open":
      return <Table node={node} />
    default:
      return token.content === "" ? null : (
        <Txt color={color} selectable>
          {token.content}
        </Txt>
      )
  }
}

function Blocks({ nodes, color }: { nodes: readonly Node[]; color: ColorValue }) {
  return nodes.map((node, n) => <Block color={color} key={n} node={node} />)
}

export const Markdown = memo(function Markdown({ text, quiet = false }: { text: string; quiet?: boolean }) {
  const theme = useTheme()
  const nodes = useMemo(() => treeOf(parser.parse(text, {})), [text])

  return (
    <View style={styles.blocks}>
      <Blocks color={quiet ? theme.mutedForeground : theme.foreground} nodes={nodes} />
    </View>
  )
})

const styles = StyleSheet.create({
  blocks: { gap: space.md },
  strong: { fontWeight: "600" },
  emphasis: { fontStyle: "italic" },
  struck: { textDecorationLine: "line-through" },
  link: { textDecorationLine: "underline" },
  code: { ...type.mono, fontSize: 15, lineHeight: undefined },
  heading: { marginTop: space.xs },
  list: { gap: 6 },
  item: { flexDirection: "row", gap: space.sm },
  marker: { minWidth: 20, textAlign: "right", fontVariant: ["tabular-nums"] },
  box: { width: 20, height: 22, alignItems: "flex-end", justifyContent: "center" },
  itemBody: { flex: 1, gap: 6 },
  quote: { borderLeftWidth: 3, paddingLeft: space.md, gap: space.sm },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: space.xs },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, borderCurve: "continuous", overflow: "hidden" },
  tableRow: { flexDirection: "row" },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth },
  cell: { paddingHorizontal: space.md, paddingVertical: space.sm },
})
