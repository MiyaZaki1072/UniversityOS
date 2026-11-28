import { getCategoryColor } from '../../lib/financeTypes'

interface CategoryChipProps {
  name: string
  color?: string | null
  archived?: boolean
}

/** Compact category badge using design-token swatches only. */
export function CategoryChip({ name, color, archived = false }: CategoryChipProps) {
  const palette = getCategoryColor(color)
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-xs border text-[12px] bg-surface-sunken ${
        archived ? 'border-border border-dashed text-ink-muted' : 'border-border text-ink'
      }`}
    >
      <span className={`w-2 h-2 rounded-[1px] shrink-0 ${palette.dotClass}`} aria-hidden="true" />
      <span className="truncate max-w-[140px]">{name}</span>
    </span>
  )
}
