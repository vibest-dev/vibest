import { View } from "react-native"

const motion = { duration: () => motion, springify: () => motion, delay: () => motion }

export const FadeIn = motion

export const FadeOut = motion

export const FadeInDown = motion

export const FadeOutDown = motion

export const FadeInUp = motion

export const FadeOutUp = motion

export const LinearTransition = motion

export const Easing = { out: () => undefined, quad: undefined, cubic: undefined }

export const useSharedValue = (value: number) => ({ value })

export const useDerivedValue = (read: () => number) => ({ value: read() })

export const useAnimatedStyle = () => null

export const useReducedMotion = () => true

export const withRepeat = (value: number) => value

export const withTiming = (value: number) => value

export default { View }
