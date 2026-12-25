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

export interface ConversationListRef {
  readonly toEnd: () => void
}

const kindOf = ({ line }: Row) => (line.type === "item" ? line.item.type : line.type)

const keyOf = ({ key }: Row) => key

const renderRow = ({ item }: { item: Row }) => <RowView row={item} />

export function ConversationList({
  rows,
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
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef: list })

  useImperativeHandle(ref, () => ({
    toEnd: () => void scrollMessageToEnd({ animated: !still, closeKeyboard: false }),
  }))

  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), LANDS_WITHIN)

    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    let stays = false

    const opens = KeyboardEvents.addListener("keyboardWillShow", () => {
      const state = list.current?.getState()

      stays = state?.isAtEnd === true || state?.isFollowingEnd === true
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

    const tell = () => {
      const { isAtEnd, isFollowingEnd } = list.current?.getState() ?? state

      onAbove(!isAtEnd && !isFollowingEnd)
    }

    const [end, following] = [state.listen("isAtEnd", tell), state.listen("isFollowingEnd", tell)]

    return () => {
      end()
      following()
    }
  }, [landed, onAbove])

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
      maintainScrollAtEnd
      maintainScrollAtEndThreshold={0.05}
      maintainVisibleContentPosition
      onReady={() => setLanded(true)}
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
