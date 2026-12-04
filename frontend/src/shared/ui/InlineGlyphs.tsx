import { Ellipsis, Heart } from 'lucide-react'
import type { ReactNode } from 'react'

// Copy that points at a control ("save it with ♥", "the ⋯ menu") draws that
// control's icon: neither glyph is in Inter, so they fell back to a system font.
const ICONS: Record<string, ReactNode> = {
  '♥': <Heart className="inline-icon fill-current text-hot" aria-hidden />,
  '⋯': <Ellipsis className="inline-icon" aria-hidden />,
}

export function withGlyphs(text: string): ReactNode {
  const parts = text.split(/([♥⋯])/)
  if (parts.length === 1) return text
  return parts.map((part, i) =>
    ICONS[part] ? (
      <span key={i} role="img" aria-label={part}>
        {ICONS[part]}
      </span>
    ) : (
      part
    ),
  )
}
