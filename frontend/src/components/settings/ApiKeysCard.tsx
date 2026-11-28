import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  createApiKey,
  errorMessage,
  extractFieldErrors,
  isServerConnected,
  listApiKeys,
  revokeApiKey,
} from '../../lib/financeApi'
import type { ApiKey, ApiKeyCreated } from '../../lib/financeTypes'
import { formatDateTime } from '../../lib/format'
import { Button } from '../ui/Button'
import { DataTable, type Column } from '../ui/DataTable'
import { FormField } from '../ui/FormField'
import { Modal } from '../ui/Overlay'
import { EmptyState, ErrorNotice, RecordCard, SectionHeader, SkeletonRows } from '../ui/Panels'

/** Server-only API key management section for Settings. */
export function ApiKeysCard() {
  const connected = isServerConnected()
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [loading, setLoading] = useState(connected)
  const [error, setError] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const [createdKey, setCreatedKey] = useState<ApiKeyCreated | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)

  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!connected) return
    setLoading(true)
    setError(null)
    try {
      const data = await listApiKeys()
      setKeys(data)
    } catch (err) {
      setError(errorMessage(err, "Couldn't load API keys."))
    } finally {
      setLoading(false)
    }
  }, [connected])

  useEffect(() => {
    if (!connected) return
    void load()
  }, [connected, load])

  const openCreate = () => {
    setNewName('')
    setCreateError(null)
    setFieldErrors({})
    setCreateOpen(true)
  }

  const handleCreate = async (e?: FormEvent) => {
    e?.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed) {
      setFieldErrors({ name: 'Enter a name for this key.' })
      return
    }
    setCreating(true)
    setCreateError(null)
    setFieldErrors({})
    try {
      const created = await createApiKey({ name: trimmed })
      setKeys((prev) => [created, ...prev])
      setCreateOpen(false)
      setCreatedKey(created)
      setCopied(false)
      setCopyError(null)
    } catch (err) {
      const fields = extractFieldErrors(err)
      setFieldErrors(fields)
      if (!fields.name) setCreateError(errorMessage(err, "Couldn't create API key."))
    } finally {
      setCreating(false)
    }
  }

  const handleCopy = async () => {
    if (!createdKey) return
    setCopyError(null)
    try {
      await navigator.clipboard.writeText(createdKey.token)
      setCopied(true)
    } catch {
      setCopyError('Copy failed. Select the token above and copy it manually.')
    }
  }

  const handleRevoke = async () => {
    if (!revokeTarget) return
    setRevoking(true)
    setRevokeError(null)
    try {
      await revokeApiKey(revokeTarget.id)
      setKeys((prev) => prev.filter((k) => k.id !== revokeTarget.id))
      setRevokeTarget(null)
    } catch (err) {
      setRevokeError(errorMessage(err, "Couldn't revoke API key."))
    } finally {
      setRevoking(false)
    }
  }

  const columns: Column<ApiKey>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (k) => (
        <div className="min-w-0">
          <div className="font-medium text-ink break-words">{k.name}</div>
          <div className="sm:hidden mt-0.5 tabular text-[12px] text-ink-muted">
            {k.prefix}… · {k.last_used_at ? `Used ${formatDateTime(k.last_used_at)}` : 'Never used'}
          </div>
        </div>
      ),
    },
    {
      key: 'prefix',
      header: 'Prefix',
      mono: true,
      hideOnMobile: true,
      cell: (k) => <span className="text-[13px] text-ink-muted">{k.prefix}…</span>,
    },
    {
      key: 'created_at',
      header: 'Created',
      mono: true,
      hideOnMobile: true,
      cell: (k) => <span className="text-[12.5px] text-ink-muted">{formatDateTime(k.created_at)}</span>,
    },
    {
      key: 'last_used_at',
      header: 'Last used',
      mono: true,
      hideOnMobile: true,
      cell: (k) => (
        <span className="text-[12.5px] text-ink-muted">
          {k.last_used_at ? formatDateTime(k.last_used_at) : 'Never'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (k) => (
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={14} />}
          onClick={() => {
            setRevokeError(null)
            setRevokeTarget(k)
          }}
          className="!text-danger hover:!bg-danger-wash"
        >
          Revoke
        </Button>
      ),
    },
  ]

  return (
    <RecordCard className="lg:col-span-2">
      <SectionHeader
        index="06"
        title="API keys"
        meta={connected && !loading ? `${keys.length} active` : undefined}
        action={
          connected ? (
            <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={openCreate}>
              New key
            </Button>
          ) : undefined
        }
      />

      {!connected ? (
        <EmptyState
          code="SERVER REQUIRED"
          title="Connect to your LifeOS server to use this"
          body="API keys let scripts and services on your home network read and write money entries on your server."
        />
      ) : (
        <div className="flex flex-col">
          <div className="px-4 sm:px-5 py-3.5 border-b border-rule bg-surface-sunken flex flex-col gap-2 text-[13px] text-ink-muted">
            <p>
              Use an API key to read and write money entries from scripts on your home network. Send the key in the
              request header:
            </p>
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-x-6 gap-y-1.5 tabular text-[12px] text-ink">
              <div className="min-w-0 break-all">
                <span className="text-ink-muted">Header: </span>
                <code className="px-1.5 py-0.5 bg-surface border border-border rounded-xs">
                  Authorization: Bearer &lt;key&gt;
                </code>
              </div>
              <div className="min-w-0 break-all">
                <span className="text-ink-muted">Base URL: </span>
                <code className="px-1.5 py-0.5 bg-surface border border-border rounded-xs">
                  http://&lt;server&gt;:8080/api/v1/finance/
                </code>
              </div>
            </div>
          </div>

          {error && <ErrorNotice message={error} onRetry={() => void load()} />}

          {loading ? (
            <SkeletonRows rows={3} />
          ) : !error && keys.length === 0 ? (
            <EmptyState
              code="NO KEYS ISSUED"
              title="No API keys yet"
              body="Create a key to let a script or home-server service log money entries."
              action={
                <Button size="sm" variant="primary" icon={<KeyRound size={14} />} onClick={openCreate}>
                  Create API key
                </Button>
              }
            />
          ) : (
            <DataTable columns={columns} rows={keys} rowKey={(k) => k.id} caption="Active API keys" />
          )}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        label="FORM K-1"
        title="New API key"
        footer={
          <>
            <Button variant="ghost" disabled={creating} onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={creating} onClick={() => void handleCreate()}>
              {creating ? 'Creating…' : 'Create key'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreate(e)} className="grid gap-4">
          {createError && (
            <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
              {createError}
            </div>
          )}
          <FormField
            label="Key name"
            placeholder="e.g. home-server bot"
            maxLength={60}
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            error={fieldErrors.name}
            hint="Unique among active keys. Shown in the ledger and change log."
          />
          <button type="submit" className="hidden" />
        </form>
      </Modal>

      <Modal
        open={createdKey !== null}
        onClose={() => setCreatedKey(null)}
        label="ISSUED TOKEN"
        title={createdKey ? `API key · ${createdKey.name}` : 'API key'}
        footer={
          <Button variant="primary" onClick={() => setCreatedKey(null)}>
            Done
          </Button>
        }
      >
        {createdKey && (
          <div className="flex flex-col gap-4">
            <div
              role="alert"
              className="p-3.5 border-[1.5px] border-accent bg-accent-wash rounded-xs text-[13.5px] text-ink font-medium"
            >
              Copy this key now. You won&apos;t see it again.
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="micro !text-ink">Token</span>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  readOnly
                  value={createdKey.token}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="New API key token"
                  className="h-10 px-3 flex-1 min-w-0 bg-surface-sunken border border-border-strong rounded-xs tabular text-[12.5px] text-ink"
                />
                <Button
                  variant="primary"
                  icon={copied ? <Check size={15} /> : <Copy size={15} />}
                  onClick={() => void handleCopy()}
                >
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              {copyError && <p className="text-[12px] text-danger">{copyError}</p>}
            </div>
            <div className="p-3 bg-surface-sunken border border-rule rounded-xs text-[12px] text-ink-muted tabular break-all">
              Authorization: Bearer {createdKey.token}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={revokeTarget !== null}
        onClose={() => !revoking && setRevokeTarget(null)}
        label="CONFIRM REVOKE"
        title="Revoke API key"
        footer={
          <>
            <Button variant="ghost" disabled={revoking} onClick={() => setRevokeTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={revoking}
              onClick={() => void handleRevoke()}
              className="!text-danger !border-danger"
            >
              {revoking ? 'Revoking…' : 'Revoke key'}
            </Button>
          </>
        }
      >
        {revokeTarget && (
          <div className="flex flex-col gap-3 text-sm text-ink-muted">
            {revokeError && (
              <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
                {revokeError}
              </div>
            )}
            <p>
              Revoke <span className="text-ink font-medium">{revokeTarget.name}</span>{' '}
              <span className="tabular text-[12px]">({revokeTarget.prefix}…)</span>? Any script using this key will
              immediately stop working.
            </p>
          </div>
        )}
      </Modal>
    </RecordCard>
  )
}
