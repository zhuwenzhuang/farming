import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { FarmingFlowerSupport } from '../../src/components/code/pet/FarmingFlowerSupport'
import '../../src/styles/pet.css'

// The HTML preview lives inside the desktop frame. Keep its flower local to
// this sandbox. Only an explicit visit starts a new flight, never a theme change.
function Garden() {
  const stage = useRef<HTMLElement>(null)
  const [bloomed, setBloomed] = useState(false)
  const [generation, setGeneration] = useState(0)
  const zh = new URLSearchParams(location.search).get('lang') === 'zh'

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent.parent || event.data?.type !== 'garden') return
      const { theme, trail, pollen, action } = event.data
      const root = document.documentElement
      root.dataset.appearance = theme
      root.dataset.trail = String(trail)
      root.dataset.pollen = String(pollen)
      if (action === 'reset') {
        setBloomed(false)
        setGeneration(n => n + 1)
      } else if (action === 'visit') {
        stage.current?.querySelector('button')?.click()
      }
    }
    window.addEventListener('message', onMessage)
    window.parent.parent.postMessage({ type: 'garden-ready' }, '*')
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <main ref={stage}>
      <FarmingFlowerSupport
        key={generation}
        followWithin={stage}
        state={bloomed ? 'accepted' : 'pending'}
        ariaLabel={zh ? '采蜜' : 'Visit the daisy'}
        onActivate={() => setBloomed(true)}
      />
    </main>
  )
}

render(<Garden />, document.body)
