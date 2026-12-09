import { X } from 'lucide-react'
import { useT } from '@/shared/i18n'

/** The small prompt bar that narrows a list: the search bar's `>`, at list size. */
export function FilterField({
  value,
  onChange,
  label,
  placeholder,
  className = '',
}: {
  value: string
  onChange: (v: string) => void
  label: string
  placeholder: string
  className?: string
}) {
  const t = useT()
  return (
    <label className={`library-filter ${className}`}>
      <span aria-hidden className="font-pixel text-lg leading-none text-hot">
        &gt;
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent font-pixel text-lg leading-none text-ink-hi caret-cool placeholder:text-ink-lo outline-none"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label={t('search.clear')} className="text-ink-lo hover:text-ink-hi">
          <X className="size-4" />
        </button>
      )}
    </label>
  )
}
