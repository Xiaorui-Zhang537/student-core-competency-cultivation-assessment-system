import { onMounted, onUnmounted, ref } from 'vue'

// Home-only smooth scroll (Lenis). We keep it isolated so other pages keep native scrolling.
export function useLenisHomeScroll(options?: {
  enabled?: boolean
  smoothWheel?: boolean
  smoothTouch?: boolean
}) {
  const enabled = options?.enabled ?? true
  const lenisRef = ref<any>(null)
  const rafId = ref<number | null>(null)

  let generation = 0
  let owner: any = null

  async function setup() {
    const current = ++generation
    if (!enabled) return
    if (typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return

    let LenisCtor: any = null
    try {
      // lenis is ESM; default export is the class.
      const mod: any = await import('lenis')
      LenisCtor = mod?.default || mod?.Lenis || mod
    } catch {
      return
    }
    // A lazy import can finish after the home route has already unmounted.
    if (!LenisCtor || current !== generation) return

    const lenis = new LenisCtor({
      smoothWheel: options?.smoothWheel ?? true,
      smoothTouch: options?.smoothTouch ?? false,
      // Keep it snappy to match ScrollTrigger scrubbing on the page.
      lerp: 0.12,
      wheelMultiplier: 0.95,
    })
    owner = lenis
    lenisRef.value = lenis

    const raf = (time: number) => {
      if (current !== generation) return
      rafId.value = null
      try {
        lenis.raf(time)
      } finally {
        if (current === generation) rafId.value = requestAnimationFrame(raf)
      }
    }
    rafId.value = requestAnimationFrame(raf)

    // Expose for debugging only; safe no-op if blocked.
    try { ;(window as any).__lenis = lenis } catch {}
  }

  function destroy() {
    generation++
    if (rafId.value != null) {
      try { cancelAnimationFrame(rafId.value) } catch {}
      rafId.value = null
    }
    const lenis = owner
    owner = null
    if (lenis) {
      try { lenis.destroy?.() } catch {}
    }
    lenisRef.value = null
    try { if (lenis && (window as any).__lenis === lenis) delete (window as any).__lenis } catch {}
  }

  onMounted(() => { setup() })
  onUnmounted(() => { destroy() })

  return { lenis: lenisRef, destroy }
}

