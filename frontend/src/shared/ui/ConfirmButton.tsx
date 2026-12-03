import { useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { useT } from '@/shared/i18n'
import { Button, IconButton } from './Button'

/** Two-step delete: the first tap arms it, the second fires. Disarms by itself
 *  so a stray armed button doesn't sit waiting for a mis-tap. */
export function ConfirmButton({
  onConfirm,
  disabled,
  label,
  confirmLabel,
}: {
  onConfirm: () => void
  disabled?: boolean
  label: string
  confirmLabel?: string
}) {
  const t = useT()
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(id)
  }, [armed])

  if (!armed) {
    return (
      <IconButton label={label} onClick={() => setArmed(true)} disabled={disabled} className="hover:!text-crit">
        <Trash2 className="size-[18px]" />
      </IconButton>
    )
  }
  return (
    <span className="flex items-center gap-1 animate-[pop-in_.15s_ease-out]">
      <Button
        size="sm"
        variant="danger"
        disabled={disabled}
        autoFocus
        onClick={() => {
          setArmed(false)
          onConfirm()
        }}
      >
        {confirmLabel ?? t('common.delete')}
      </Button>
      <IconButton label={t('common.cancel')} size="sm" onClick={() => setArmed(false)}>
        <X className="size-4" />
      </IconButton>
    </span>
  )
}
