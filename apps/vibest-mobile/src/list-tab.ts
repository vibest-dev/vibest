import { useNavigationContainerRef, useRootNavigationState } from "expo-router"
import { TabActions } from "expo-router/react-navigation"

export const useListTab = () => {
  const navigation = useNavigationContainerRef()
  const [first] = useRootNavigationState().routes[0]?.state?.routes ?? []
  const tabs = first?.state

  return {
    open: tabs?.routes[tabs.index ?? 0]?.name,
    show: (route: string) => navigation.dispatch({ ...TabActions.jumpTo(route), target: tabs?.key }),
  }
}
