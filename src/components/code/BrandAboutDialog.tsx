import { CloseGlyph } from '@/components/IconGlyphs'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { StarPromptMode, StarPromptStatus } from '../../../shared/star-prompt'
import { FARMING_GITHUB_URL } from '../../../shared/star-prompt'
import { appPath } from '@/lib/base-path'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import {
  STAR_PROMPT_UPDATED_EVENT,
  acceptStarInvitation,
  dispatchStarPromptUpdated,
  fetchStarPromptStatus,
  openStarRepoInNewTab,
  readStarPromptUpdate,
  starFarmingWithGh,
} from '@/lib/pet/star-prompt'
import type { UiLanguage } from '@/lib/ui-preferences'
import { FarmingFlowerSupport } from './pet/FarmingFlowerSupport'
import type { FlowerState } from './pet/FarmingFlowerSupport'
import type { CodeCopy } from './copy'

const FARMING_DOCS_URL: Record<UiLanguage, string> = {
  en: 'https://zhuwenzhuang.github.io/farming/en/',
  zh: 'https://zhuwenzhuang.github.io/farming/cn/',
}

export function BrandAboutDialog({
  copy,
  language,
  version,
  onClose,
  returnFocusRef,
}: {
  copy: CodeCopy
  language: UiLanguage
  version: string
  onClose: () => void
  returnFocusRef: RefObject<HTMLElement | null>
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const mountedRef = useRef(true)
  const acceptedRef = useRef(false)
  // Until the probe settles the same click could mean either opening a link
  // or starring the repo. Only enable it once we can name the action.
  const [starStatus, setStarStatus] = useState<StarPromptStatus | null>()
  const [modeOverride, setModeOverride] = useState<StarPromptMode | null>(null)
  const [starBusy, setStarBusy] = useState(false)
  const [openedGithub, setOpenedGithub] = useState(false)
  const dialogRef = useModalFocusScope<HTMLElement>({
    open: true,
    initialFocusRef: closeButtonRef,
    returnFocusRef,
    onEscape: onClose,
    dismissOnPointerOutside: true,
  })

  useEffect(() => {
    mountedRef.current = true
    let awaitingProbe = true
    void fetchStarPromptStatus({ probe: true }).then((status) => {
      if (!awaitingProbe) return
      setStarStatus(status)
      if (status) dispatchStarPromptUpdated(status, 'probe')
    })
    // Only star changes and fresh probes describe GitHub state. Invitation
    // responses (accept, close, decline) can arrive late and must not override
    // the star state or mode this dialog has just probed.
    const onUpdated = (event: Event) => {
      const update = readStarPromptUpdate(event)
      if (!update || update.source !== 'star' || !mountedRef.current) return
      awaitingProbe = false
      setStarStatus(update.status)
      if (update.status.outcome === 'starred') setModeOverride(null)
    }
    window.addEventListener(STAR_PROMPT_UPDATED_EVENT, onUpdated)
    return () => {
      awaitingProbe = false
      mountedRef.current = false
      window.removeEventListener(STAR_PROMPT_UPDATED_EVENT, onUpdated)
    }
  }, [])

  const repoUrl = starStatus?.repoUrl || FARMING_GITHUB_URL
  const readOnly = starStatus?.readOnly === true
  const isStarred = starStatus?.outcome === 'starred'
  const effectiveMode: StarPromptMode = modeOverride
    ?? (starStatus && !readOnly ? starStatus.mode : 'web')
  const flowerState: FlowerState = starStatus === undefined
    ? 'checking'
    : isStarred
      ? 'starred'
      : starBusy
        ? 'busy'
        : openedGithub
          ? 'accepted'
          : 'pending'

  const recordAccepted = useCallback(() => {
    setOpenedGithub(true)
    if (readOnly || acceptedRef.current) return
    acceptedRef.current = true
    void acceptStarInvitation()
  }, [readOnly])

  const handleStarWithGh = useCallback(async () => {
    if (starBusy) return
    setStarBusy(true)
    try {
      const result = await starFarmingWithGh()
      if (!mountedRef.current) return
      if (result?.starred) {
        setStarStatus(result.status)
        setModeOverride(null)
        return
      }
      if (result?.status) setStarStatus(result.status)
      // Continue the same intent on GitHub without surfacing local gh details.
      setModeOverride('web')
      if (openStarRepoInNewTab(result?.repoUrl || repoUrl)) recordAccepted()
    } finally {
      if (mountedRef.current) setStarBusy(false)
    }
  }, [recordAccepted, repoUrl, starBusy])

  const webLink = flowerState === 'pending' && effectiveMode === 'web'
  const labels: Record<FlowerState, string> = {
    checking: copy.brandStarSupport,
    pending: webLink ? copy.brandStarOpenGithub : copy.brandStarAction,
    busy: copy.brandStarring,
    starred: copy.brandFlowerReplay,
    accepted: copy.brandFlowerReplay,
  }
  const actionLabel = labels[flowerState]
  const pending = flowerState === 'pending'

  return createPortal(
    <div className="code-brand-backdrop" data-testid="code-brand-dialog" role="presentation">
      <section
        ref={dialogRef}
        className="code-brand-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="code-brand-title"
      >
        <button ref={closeButtonRef} type="button" className="code-brand-close code-dialog-close" aria-label={copy.close} onClick={onClose}><CloseGlyph /></button>
        <img className="code-brand-logo" src={appPath('/farming-2/app-icon-v2-180.png')} alt="" aria-hidden="true" />
        <div className="code-brand-heading">
          <h2 id="code-brand-title">Farming Code</h2>
          {version && <span>{version}</span>}
        </div>
        <div className="code-brand-story">
          <p>{copy.brandStoryOrigin}</p>
          <p>{copy.brandStoryPurpose}</p>
        </div>
        <div className="code-brand-flower-support">
          <FarmingFlowerSupport
            ariaLabel={actionLabel}
            state={flowerState}
            href={webLink ? repoUrl : undefined}
            onActivate={flowerState === 'pending' ? (webLink ? recordAccepted : handleStarWithGh) : undefined}
            followWithin={dialogRef}
            testId="brand-about-flower"
            hitTestId="brand-about-flower-hit"
          />
        </div>
        <div className="code-brand-links">
          <a className="code-brand-github" href={FARMING_DOCS_URL[language]} target="_blank" rel="noreferrer">
            {language === 'zh' ? '文档' : 'Documentation'}
          </a>
          <span className="code-brand-links-sep" aria-hidden="true">·</span>
          <a className="code-brand-github" href={repoUrl} target="_blank" rel="noreferrer">{copy.brandGithub}</a>
          <span className="code-brand-star" data-testid="brand-about-star-caption" aria-hidden="true">
            {(pending || isStarred) && (
              <span className="code-brand-star-message">
                <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" fill={isStarred ? 'currentColor' : 'none'}>
                  <path d="M8 1.5 10 5.7 14.6 6.3 11.3 9.5 12.1 14 8 11.9 3.9 14 4.7 9.5 1.4 6.3 6 5.7Z" />
                </svg>
                {pending && copy.brandStarSupport}
              </span>
            )}
            {pending && <span className="code-brand-star-action">{actionLabel}</span>}
          </span>
        </div>
      </section>
    </div>,
    document.body,
  )
}
