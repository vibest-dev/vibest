import { KeyboardAwareLegendList, useKeyboardScrollToEnd } from "@legendapp/list/keyboard"
import type { LegendListRef } from "@legendapp/list/react-native"
import type { Row } from "@vibest/app-api/rows"
import { type ReactElement, type RefObject, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react"
import { KeyboardController, KeyboardEvents, useKeyboardHandler } from "react-native-keyboard-controller"
import type { SharedValue } from "react-native-reanimated"
import { useDerivedValue, useReducedMotion, useSharedValue } from "react-native-reanimated"

import { IOS } from "../platform.ts"
import { RowView } from "./line.tsx"

const LANDS_WITHIN = 700

const SETTLES_WITHIN = 250

const NEAR = 0.1

const COMES_TO_REST = 60

const DOCK_SETTLES_WITHIN = 100

export interface ConversationListRef {
  readonly toEnd: () => void
  readonly dockChanges: () => void
}

const kindOf = ({ line }: Row) => (line.type === "item" ? line.item.type : line.type)

const keyOf = ({ key }: Row) => key

const renderRow = ({ item }: { item: Row }) => <RowView row={item} />

export function ConversationList({
  rows,
  open,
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
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dragged = useRef(false)
  const dock = useRef<ReturnType<typeof setTimeout>>(undefined)
  const stays = useRef(false)
  const still = useReducedMotion()
  const [landed, setLanded] = useState(false)
  const [settled, setSettled] = useState(open)
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef: list })
  const openBefore = useSharedValue(Math.max(0, KeyboardController.state().height - underKeyboard))
  const covered = useDerivedValue(() => dockHeight.value + openBefore.value)

  const countedByTheList = () => {
    "worklet"
    openBefore.value = 0
  }

  useKeyboardHandler({ onStart: countedByTheList, onEnd: countedByTheList }, [])

  useImperativeHandle(ref, () => ({
    toEnd: () => {
      dragged.current = false
      setSettled(open)
      void scrollMessageToEnd({ animated: !still, closeKeyboard: false })
    },
    dockChanges: () => {
      const state = list.current?.getState()
      stays.current ||= state !== undefined && (state.isAtEnd || (state.isFollowingEnd && settled === open))
      clearTimeout(dock.current)
      dock.current = setTimeout(() => {
        if (stays.current && list.current?.getState().isAtEnd === false)
          void scrollMessageToEnd({ animated: !still, closeKeyboard: false })

        stays.current = false
      }, DOCK_SETTLES_WITHIN)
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

  const moves = () => clearTimeout(rest.current)

  const drags = () => {
    moves()
    dragged.current = true
  }

  const rests = () => {
    moves()
    rest.current = setTimeout(() => {
      const state = list.current?.getState()

      if (state === undefined || !dragged.current) return
      dragged.current = state.distanceFromEnd > NEAR * state.scrollLength

      if (dragged.current) list.current?.anchorVisibleContent()
    }, COMES_TO_REST)
  }

  const lookLater = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const state = list.current?.getState()

      if (state === undefined) return
      onAbove(state.distanceFromEnd > NEAR * state.scrollLength && !(state.isFollowingEnd && settled === open))

      if (state.isAtEnd) setSettled(open)
    }, SETTLES_WITHIN)
  }, [onAbove, open, settled])

  useEffect(() => {
    const state = list.current?.getState()

    if (!landed || state === undefined) return
    lookLater()

    const end = state.listen("isAtEnd", (isAtEnd) => {
      if (isAtEnd) setSettled(open)
      lookLater()
    })

    const near = state.listen("isNearEnd", lookLater)

    return () => {
      clearTimeout(timer.current)
      end()
      near()
    }
  }, [landed, lookLater, open])

  return (
    <KeyboardAwareLegendList
      applyWorkaroundForContentInsetHitTestBug
      contentInsetAdjustmentBehavior="never"
      contentInsetEndAdjustment={covered}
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
      maintainScrollAtEnd={settled === open}
      maintainScrollAtEndThreshold={0.05}
      maintainVisibleContentPosition
      onReady={() => setLanded(true)}
      onEndReachedThreshold={NEAR}
      onMomentumScrollBegin={moves}
      onMomentumScrollEnd={rests}
      onScroll={landed ? lookLater : undefined}
      onScrollBeginDrag={drags}
      onScrollEndDrag={rests}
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
