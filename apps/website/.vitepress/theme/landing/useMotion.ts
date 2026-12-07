import { onBeforeUnmount, onMounted, ref, type Ref } from "vue"

export const useMotion = (root: Ref<SVGSVGElement | HTMLElement | null>) => {
  const moving = ref(false)
  let observer: IntersectionObserver | undefined

  onMounted(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    moving.value = true
    observer = new IntersectionObserver(([entry]) => {
      const svgs = root.value?.querySelectorAll("svg") ?? []

      for (const svg of svgs) {
        if (entry?.isIntersecting) svg.unpauseAnimations()
        else svg.pauseAnimations()
      }
    })

    if (root.value) observer.observe(root.value)
  })

  onBeforeUnmount(() => observer?.disconnect())

  return moving
}
