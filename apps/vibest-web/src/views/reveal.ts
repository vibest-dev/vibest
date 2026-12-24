const nodeAt = (root: Node, at: number): readonly [Node, number] => {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let left = at

  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const length = node.textContent?.length ?? 0

    if (left <= length) return [node, left]
    left -= length
  }

  return [root, 0]
}

export const reveal = (turns: readonly Element[], text: string): void => {
  for (const turn of turns) {
    const at = (turn.textContent ?? "").toLowerCase().indexOf(text.toLowerCase())

    if (at === -1) continue

    const range = document.createRange()
    const [end, offset] = nodeAt(turn, at + text.length)

    range.setStart(...nodeAt(turn, at))
    range.setEnd(end, offset)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    end.parentElement?.scrollIntoView({ block: "center" })

    return
  }

  turns[0]?.scrollIntoView({ block: "start" })
}
