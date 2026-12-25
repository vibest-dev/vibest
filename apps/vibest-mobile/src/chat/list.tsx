import { KeyboardAwareLegendList, useKeyboardScrollToEnd } from "@legendapp/list/keyboard"
import type { LegendListRef } from "@legendapp/list/react-native"
import type { Row } from "@vibest/app-api/rows"
import { type ReactElement, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react"
import { KeyboardEvents } from "react-native-keyboard-controller"
import type { SharedValue } from "react-native-reanimated"
import { useReducedMotion } from "react-native-reanimated"

import { IOS } from "../platform.ts"
import { RowView } from "./line.tsx"

const LANDS_WITHIN = 700

const SETTLES_WITHIN = 250

export interface ConversationListRef {
  readonly toEnd: () => void
}

const kindOf = ({ line }: Row) => (line.type === "item" ? line.item.type : line.type)

const keyOf = ({ key }: Row) => key

const renderRow = ({ item }: { item: Row }) => <RowView row={item} />

export function ConversationList({
  rows,
  open,
  above,
  sessionId,
  header,
  top,
  dockHeight,
  underKeyboard,
  loadOlder,
  onAbove,
  ref,
}: {
  rows: readonly Row[]
  open: ReadonlySet<string>
  above: boolean
  sessionId: string
  header: ReactElement
  top: number
  dockHeight: SharedValue<number>
  underKeyboard: number
  loadOlder: () => void
  onAbove: (above: boolean) => void
  ref: RefObject<ConversationListRef | null>
}) {
  const list = useRef<LegendListRef>(null)
  const still = useReducedMotion()
  const [landed, setLanded] = useState(false)
  const [settled, setSettled] = useState(open)
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef: list })

  useImperativeHandle(ref, () => ({
    toEnd: () => {
      setSettled(open)
      void scrollMessageToEnd({ animated: !still, closeKeyboard: false })
    },
  }))

  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), LANDS_WITHIN)

    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    let stays = false

    const opens = KeyboardEvents.addListener("keyboardWillShow", () => {
      stays = list.current?.getState().isAtEnd === true
    })

    const opened = KeyboardEvents.addListener("keyboardDidShow", () => {
      if (stays && list.current?.getState().isAtEnd === false)
        void scrollMessageToEnd({ animated: !still, closeKeyboard: false })
    })

    return () => {
      opens.remove()
      opened.remove()
    }
  }, [scrollMessageToEnd, still])

  useEffect(() => {
    const state = list.current?.getState()

    if (!landed || state === undefined) return

    const look = () => {
      const { isAtEnd, isNearEnd } = list.current?.getState() ?? state

      onAbove(!isNearEnd)

      if (isAtEnd) setSettled(open)
    }

    let timer = setTimeout(look, SETTLES_WITHIN)

    const lookLater = () => {
      clearTimeout(timer)
      timer = setTimeout(look, SETTLES_WITHIN)
    }

    const end = state.listen("isAtEnd", (isAtEnd) => {
      if (isAtEnd) setSettled(open)
      lookLater()
    })

    const near = state.listen("isNearEnd", lookLater)

    return () => {
      clearTimeout(timer)
      end()
      near()
    }
  }, [landed, onAbove, open])

  return (
    <KeyboardAwareLegendList
      applyWorkaroundForContentInsetHitTestBug
      contentInsetAdjustmentBehavior="never"
      contentInsetEndAdjustment={dockHeight}
      data={rows}
      dataKey={sessionId}
      estimatedItemSize={64}
      freeze={freeze}
      getItemType={kindOf}
      initialScrollAtEnd
      keyboardDismissMode={IOS ? "interactive" : "none"}
      keyboardLiftBehavior="whenAtEnd"
      keyboardOffset={underKeyboard}
      keyboardShouldPersistTaps="handled"
      keyExtractor={keyOf}
      ListHeaderComponent={header}
      maintainScrollAtEnd={settled === open && !above}
      maintainScrollAtEndThreshold={0.05}
      maintainVisibleContentPosition
      onReady={() => setLanded(true)}
      onEndReachedThreshold={0.1}
      onStartReached={loadOlder}
      onStartReachedThreshold={1.25}
      ref={list}
      renderItem={renderRow}
      scrollIndicatorInsets={{ top }}
      scrollsChildToFocus={false}
      style={{ flex: 1, opacity: landed ? 1 : 0 }}
    />
  )
}
