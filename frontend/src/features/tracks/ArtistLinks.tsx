import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '@/shared/i18n'
import { artistPath, splitArtists } from './links'

export function ArtistLinks({ artist, className = '', onNavigate }: { artist: string | null; className?: string; onNavigate?: () => void }) {
  const t = useT()
  const names = splitArtists(artist)
  if (names.length === 0) return <span className={className}>{t('common.unknownArtist')}</span>
  return (
    <span className={className}>
      {names.map((n, i) => (
        <Fragment key={n}>
          {i > 0 && ', '}
          <Link to={artistPath(n)} onClick={onNavigate} className="hover:underline hover:text-ink-hi">
            {n}
          </Link>
        </Fragment>
      ))}
    </span>
  )
}
