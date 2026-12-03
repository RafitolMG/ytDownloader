import { Compass, House } from 'lucide-react'
import { useT } from '@/shared/i18n'
import { ButtonLink } from '@/shared/ui/Button'
import { Notice } from '@/shared/ui/Section'

export function NotFound() {
  const t = useT()
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="font-display text-7xl text-chromatic sm:text-8xl">404</div>
      <Notice icon={<Compass className="size-6" />} title={t('common.lostInVoid')} hint={t('common.notFoundHint')}>
        <ButtonLink to="/" variant="primary" icon={<House className="size-4" />}>
          {t('common.backHome')}
        </ButtonLink>
      </Notice>
    </div>
  )
}
