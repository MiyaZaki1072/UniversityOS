import { ApiError, DATA_MODE, apiFetch } from './api'
import type {
  ApiKey,
  ApiKeyCreatePayload,
  ApiKeyCreated,
  Budget,
  BudgetCreatePayload,
  BudgetUpdatePayload,
  ChangeLogEntry,
  ChangeLogListParams,
  FinanceCategory,
  FinanceCategoryCreatePayload,
  FinanceCategoryUpdatePayload,
  FinanceSummary,
  PaginatedResponse,
  RecurringRule,
  RecurringRuleCreatePayload,
  RecurringRuleUpdatePayload,
  Transaction,
  TransactionCreatePayload,
  TransactionKind,
  TransactionListParams,
  TransactionUpdatePayload,
} from './financeTypes'

/** Server-only features (Money, API keys) are disabled in local and sample modes. */
export function isServerConnected(): boolean {
  return DATA_MODE === 'server' || DATA_MODE === 'api'
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    qs.set(k, String(v))
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

function unwrapList<T>(res: T[] | PaginatedResponse<T>): T[] {
  return Array.isArray(res) ? res : res.results
}

function flattenFieldMessage(val: unknown): string {
  if (typeof val === 'string') return val
  if (Array.isArray(val)) {
    return val.map(flattenFieldMessage).filter(Boolean).join(' ')
  }
  if (val && typeof val === 'object') {
    return Object.values(val as Record<string, unknown>)
      .map(flattenFieldMessage)
      .filter(Boolean)
      .join(' ')
  }
  return ''
}

/** Extract field-level validation messages from an ApiError's `{fields}` map. */
export function extractFieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {}
  const raw = err.body?.fields
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const msg = flattenFieldMessage(v)
    if (msg) out[k] = msg
  }
  return out
}

/** Readable top-level message for any thrown error. */
export function errorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}

/* ------------------------------------------------------------------ */
/* API keys (§1)                                                       */
/* ------------------------------------------------------------------ */

export async function listApiKeys(): Promise<ApiKey[]> {
  const res = await apiFetch<ApiKey[] | PaginatedResponse<ApiKey>>('/auth/api-keys/')
  return unwrapList(res)
}

export function createApiKey(payload: ApiKeyCreatePayload): Promise<ApiKeyCreated> {
  return apiFetch<ApiKeyCreated>('/auth/api-keys/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function revokeApiKey(id: number): Promise<void> {
  return apiFetch<void>(`/auth/api-keys/${id}/`, { method: 'DELETE' })
}

/* ------------------------------------------------------------------ */
/* Categories (§2.6)                                                   */
/* ------------------------------------------------------------------ */

export async function listCategories(params?: {
  kind?: TransactionKind
  include_archived?: boolean
}): Promise<FinanceCategory[]> {
  const query = buildQuery({
    kind: params?.kind,
    include_archived: params?.include_archived ? 'true' : undefined,
  })
  const res = await apiFetch<FinanceCategory[] | PaginatedResponse<FinanceCategory>>(
    `/finance/categories/${query}`,
  )
  return unwrapList(res)
}

export function createCategory(payload: FinanceCategoryCreatePayload): Promise<FinanceCategory> {
  return apiFetch<FinanceCategory>('/finance/categories/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateCategory(
  id: number,
  payload: FinanceCategoryUpdatePayload,
): Promise<FinanceCategory> {
  return apiFetch<FinanceCategory>(`/finance/categories/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteCategory(id: number): Promise<void> {
  return apiFetch<void>(`/finance/categories/${id}/`, { method: 'DELETE' })
}

/* ------------------------------------------------------------------ */
/* Transactions (§2.6)                                                 */
/* ------------------------------------------------------------------ */

export function listTransactions(
  params?: TransactionListParams,
): Promise<PaginatedResponse<Transaction>> {
  const query = buildQuery({
    from: params?.from,
    to: params?.to,
    kind: params?.kind,
    category: params?.category,
    tag: params?.tag,
    q: params?.q,
    deleted: params?.deleted ? 'true' : undefined,
    page: params?.page,
    page_size: params?.page_size,
  })
  return apiFetch<PaginatedResponse<Transaction>>(`/finance/transactions/${query}`)
}

export function getTransaction(id: number): Promise<Transaction> {
  return apiFetch<Transaction>(`/finance/transactions/${id}/`)
}

export function createTransaction(payload: TransactionCreatePayload): Promise<Transaction> {
  return apiFetch<Transaction>('/finance/transactions/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateTransaction(
  id: number,
  payload: TransactionUpdatePayload,
): Promise<Transaction> {
  return apiFetch<Transaction>(`/finance/transactions/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteTransaction(id: number): Promise<void> {
  return apiFetch<void>(`/finance/transactions/${id}/`, { method: 'DELETE' })
}

export function restoreTransaction(id: number): Promise<Transaction> {
  return apiFetch<Transaction>(`/finance/transactions/${id}/restore/`, { method: 'POST' })
}

export function purgeTransaction(id: number): Promise<void> {
  return apiFetch<void>(`/finance/transactions/${id}/purge/`, { method: 'DELETE' })
}

/* ------------------------------------------------------------------ */
/* Budgets (§2.6)                                                      */
/* ------------------------------------------------------------------ */

export async function listBudgets(): Promise<Budget[]> {
  const res = await apiFetch<Budget[] | PaginatedResponse<Budget>>(
    '/finance/budgets/?page_size=100',
  )
  return unwrapList(res)
}

export function createBudget(payload: BudgetCreatePayload): Promise<Budget> {
  return apiFetch<Budget>('/finance/budgets/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateBudget(id: number, payload: BudgetUpdatePayload): Promise<Budget> {
  return apiFetch<Budget>(`/finance/budgets/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteBudget(id: number): Promise<void> {
  return apiFetch<void>(`/finance/budgets/${id}/`, { method: 'DELETE' })
}

/* ------------------------------------------------------------------ */
/* Recurring rules (§2.6)                                              */
/* ------------------------------------------------------------------ */

export async function listRecurringRules(): Promise<RecurringRule[]> {
  const res = await apiFetch<RecurringRule[] | PaginatedResponse<RecurringRule>>(
    '/finance/recurring/?page_size=100',
  )
  return unwrapList(res)
}

export function createRecurringRule(payload: RecurringRuleCreatePayload): Promise<RecurringRule> {
  return apiFetch<RecurringRule>('/finance/recurring/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateRecurringRule(
  id: number,
  payload: RecurringRuleUpdatePayload,
): Promise<RecurringRule> {
  return apiFetch<RecurringRule>(`/finance/recurring/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteRecurringRule(id: number): Promise<void> {
  return apiFetch<void>(`/finance/recurring/${id}/`, { method: 'DELETE' })
}

/* ------------------------------------------------------------------ */
/* Summary & change log (§2.6)                                         */
/* ------------------------------------------------------------------ */

export function getFinanceSummary(month?: string): Promise<FinanceSummary> {
  const query = buildQuery({ month })
  return apiFetch<FinanceSummary>(`/finance/summary/${query}`)
}

export function listFinanceChanges(
  params?: ChangeLogListParams,
): Promise<PaginatedResponse<ChangeLogEntry>> {
  const query = buildQuery({
    entity: params?.entity,
    entity_id: params?.entity_id,
    page: params?.page,
    page_size: params?.page_size,
  })
  return apiFetch<PaginatedResponse<ChangeLogEntry>>(`/finance/changes/${query}`)
}
