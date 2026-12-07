import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './ImageLightbox.css'

interface Props {
  src: string
  alt: string
  onClose: () => void
}

/**
 * Full-screen view of a chat image. It opens fitted to the screen; clicking the image
 * shows it at full size (scrollable, for full-page screenshots). Escape, the close
 * button or a click outside the image closes it.
 */
export default function ImageLightbox({ src, alt, onClose }: Props) {
  const [fullSize, setFullSize] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  return createPortal(
    <div
      className={`lightbox${fullSize ? ' lightbox--full' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <button ref={closeRef} type="button" className="lightbox-close" onClick={onClose} aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
      <img
        src={src}
        alt={alt}
        className="lightbox-image"
        title={fullSize ? 'Click to fit the screen' : 'Click for full size'}
        onClick={() => setFullSize((f) => !f)}
      />
    </div>,
    document.body,
  )
}
