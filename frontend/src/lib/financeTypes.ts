/** Types and token mappings for the Money ledger and API key endpoints. */

export interface PaginatedResponse<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

/* ------------------------------------------------------------------ */
/* API keys (§1)                                                       */
/* ------------------------------------------------------------------ */

export type ApiKeyScope = 'finance'

export interface ApiKey {
  id: number
  name: string
  prefix: string
  scopes: string[]
  created_at: string
  last_used_at: string | null
}

export interface ApiKeyCreated extends ApiKey {
  token: string
}

export interface ApiKeyCreatePayload {
  name: string
}

/* ------------------------------------------------------------------ */
/* Finance (§2)                                                        */
/* ------------------------------------------------------------------ */

export type TransactionKind = 'expense' | 'income'
export type CreatedVia = 'app' | 'api_key' | 'recurring'
export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly'

export type ChangeLogEntity = 'transaction' | 'category' | 'budget' | 'recurring_rule'
export type ChangeLogAction = 'create' | 'update' | 'delete' | 'restore' | 'purge' | 'generate'
export type ChangeLogActor = 'user' | 'api_key' | 'system'

export interface FinanceCategory {
  id: number
  kind: TransactionKind
  name: string
  color: string
  archived: boolean
  sort_order: number
}

export interface FinanceCategoryCreatePayload {
  kind: TransactionKind
  name: string
  color?: string
  archived?: boolean
  sort_order?: number
}

export interface FinanceCategoryUpdatePayload {
  name?: string
  color?: string
  archived?: boolean
  sort_order?: number
}

export interface TransactionCategoryRef {
  id: number
  name: string
  color: string
}

export interface Transaction {
  id: number
  kind: TransactionKind
  amount: string
  occurred_at: string
  category: TransactionCategoryRef
  merchant: string
  note: string
  tags: string[]
  recurring_rule: number | null
  recurring_date?: string | null
  created_via: CreatedVia
  api_key_name: string
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface TransactionCreatePayload {
  kind: TransactionKind
  amount: string
  occurred_at?: string
  category?: number
  category_name?: string
  merchant?: string
  note?: string
  tags?: string[]
}

export type TransactionUpdatePayload = Partial<TransactionCreatePayload>

export interface TransactionListParams {
  from?: string
  to?: string
  kind?: TransactionKind
  category?: number
  tag?: string
  q?: string
  deleted?: boolean
  page?: number
  page_size?: number
}

export interface Budget {
  id: number
  category: number | TransactionCategoryRef
  amount: string
  created_at?: string
  updated_at?: string
}

export interface BudgetCreatePayload {
  category: number
  amount: string
}

export interface BudgetUpdatePayload {
  category?: number
  amount?: string
}

export interface RecurringRule {
  id: number
  kind: TransactionKind
  amount: string
  category: number | TransactionCategoryRef
  merchant: string
  note: string
  tags: string[]
  frequency: RecurringFrequency
  interval: number
  start_date: string
  end_date: string | null
  time_of_day: string
  active: boolean
  created_at?: string
  updated_at?: string
}

export interface RecurringRuleCreatePayload {
  kind: TransactionKind
  amount: string
  category: number
  merchant?: string
  note?: string
  tags?: string[]
  frequency: RecurringFrequency
  interval: number
  start_date: string
  end_date?: string | null
  time_of_day?: string
  active?: boolean
}

export type RecurringRuleUpdatePayload = Partial<RecurringRuleCreatePayload>

export interface SummaryCategory {
  id: number
  name: string
  kind: TransactionKind
  color: string
  total: string
  budget: string | null
  remaining: string | null
  over_budget: boolean
}

export interface FinanceSummary {
  month: string
  income: string
  expense: string
  net: string
  categories: SummaryCategory[]
}

export interface ChangeLogEntry {
  id: number
  entity: ChangeLogEntity
  entity_id: number
  action: ChangeLogAction
  actor: ChangeLogActor
  api_key?: number | null
  api_key_name: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  at: string
}

export interface ChangeLogListParams {
  entity?: ChangeLogEntity
  entity_id?: number
  page?: number
  page_size?: number
}

/* ------------------------------------------------------------------ */
/* Helpers & palette token mapping                                     */
/* ------------------------------------------------------------------ */

export function categoryIdOf(cat: number | TransactionCategoryRef): number {
  return typeof cat === 'number' ? cat : cat.id
}

export interface PaletteColorOption {
  key: string
  label: string
  /** Tailwind background class for dots and bars (token-backed). */
  dotClass: string
  /** Tailwind border class for chips (token-backed). */
  borderClass: string
}

/** Palette keys mapped onto tokens.css swatches (matching COURSE_COLORS). */
export const FINANCE_COLOR_OPTIONS: PaletteColorOption[] = [
  { key: 'amber', label: 'Amber', dotClass: 'bg-accent', borderClass: 'border-accent' },
  { key: 'olive', label: 'Olive', dotClass: 'bg-olive', borderClass: 'border-olive' },
  { key: 'mustard', label: 'Mustard', dotClass: 'bg-mustard', borderClass: 'border-mustard' },
  { key: 'teal', label: 'Teal', dotClass: 'bg-teal', borderClass: 'border-teal' },
  { key: 'rust', label: 'Rust', dotClass: 'bg-rust', borderClass: 'border-rust' },
  { key: 'sage', label: 'Sage', dotClass: 'bg-sage', borderClass: 'border-sage' },
  { key: 'ochre', label: 'Ochre', dotClass: 'bg-ochre', borderClass: 'border-ochre' },
  { key: 'plum', label: 'Plum', dotClass: 'bg-plum', borderClass: 'border-plum' },
]

const COLOR_ALIASES: Record<string, string> = {
  orange: 'amber',
  gold: 'mustard',
  yellow: 'mustard',
  green: 'sage',
  blue: 'teal',
  cyan: 'teal',
  slate: 'teal',
  red: 'rust',
  coral: 'rust',
  terracotta: 'rust',
  crimson: 'rust',
  brown: 'ochre',
  sand: 'ochre',
  tan: 'ochre',
  purple: 'plum',
  violet: 'plum',
  indigo: 'plum',
}

const MUTED_PALETTE: PaletteColorOption = {
  key: 'muted',
  label: 'Muted',
  dotClass: 'bg-border-strong',
  borderClass: 'border-border-strong',
}

export function getCategoryColor(key: string | null | undefined): PaletteColorOption {
  const norm = (key ?? '').trim().toLowerCase()
  if (norm === 'gray' || norm === 'grey' || norm === 'neutral' || norm === 'muted') {
    return MUTED_PALETTE
  }
  const canonical = COLOR_ALIASES[norm] ?? norm
  return FINANCE_COLOR_OPTIONS.find((c) => c.key === canonical) ?? FINANCE_COLOR_OPTIONS[0]
}
