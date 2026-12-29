import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPopup } from '../../../shared/useAnchoredPopup'
import { Plus, X } from 'lucide-react'
import type { Taxonomy } from '../types'

interface TaxonomySelectProps {
  label: string
  options: Taxonomy[]
  selected: string[]
  onChange: (values: string[]) => void
  placeholder?: string
  keyOf?: (item: Taxonomy) => string
  onCreate?: (name: string) => Promise<Taxonomy | null>
  createLabel?: string
  compact?: boolean
  disabled?: boolean
}

export default function TaxonomySelect({
  label,
  options,
  selected,
  onChange,
  placeholder = 'Select…',
  keyOf = (item) => String(item.id),
  onCreate,
  createLabel = 'Add',
  compact = false,
  disabled = false,
}: TaxonomySelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const { triggerRef, panelRef, panelStyle, listStyle } = useAnchoredPopup({
    open,
    onClose: () => setOpen(false),
    minWidth: 220,
    preferredMaxHeight: 290,
  })

  const selectedItems = useMemo(
    () => options.filter((item) => selected.includes(keyOf(item))),
    [options, selected, keyOf],
  )
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return options
    return options.filter((item) => `${item.name} ${item.name_ar ?? ''}`.toLowerCase().includes(term))
  }, [options, query])
  const canCreate = Boolean(
    onCreate &&
      query.trim() &&
      !options.some((item) => item.name.trim().toLowerCase() === query.trim().toLowerCase()),
  )

  function toggle(item: Taxonomy) {
    const key = keyOf(item)
    onChange(selected.includes(key) ? selected.filter((value) => value !== key) : [...selected, key])
  }

  function remove(key: string) {
    onChange(selected.filter((value) => value !== key))
  }

  async function create() {
    if (!onCreate || !query.trim()) return
    setBusy(true)
    try {
      const item = await onCreate(query.trim())
      if (item) onChange([...selected, keyOf(item)])
      setQuery('')
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`taxonomy-select ${compact ? 'taxonomy-select-compact' : ''}`}>
      <span className="taxonomy-select-label">{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className={`taxonomy-control ${open ? 'open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span className="taxonomy-chips">
          {selectedItems.length ? selectedItems.map((item) => (
            <span className="taxonomy-chip" key={keyOf(item)}>
              {item.name}
              <span
                role="button"
                tabIndex={0}
                aria-label={`Remove ${item.name}`}
                onClick={(event) => { event.stopPropagation(); remove(keyOf(item)) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    event.stopPropagation()
                    remove(keyOf(item))
                  }
                }}
              >
                <X size={11} />
              </span>
            </span>
          )) : <span className="taxonomy-placeholder">{placeholder}</span>}
        </span>
        <span className="taxonomy-caret">▾</span>
      </button>

      {open && createPortal(
        <div ref={panelRef} className="taxonomy-menu" style={panelStyle}>
          <input
            autoFocus
            className="taxonomy-search"
            style={{ flexShrink: 0 }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && canCreate && !busy) {
                event.preventDefault()
                void create()
              }
            }}
            placeholder={`Search ${label.toLowerCase()}…`}
            aria-label={`Search ${label.toLowerCase()}`}
          />
          <div className="taxonomy-menu-list" role="listbox" aria-multiselectable="true" style={listStyle}>
            {visible.map((item) => {
              const key = keyOf(item)
              const active = selected.includes(key)
              return (
                <button
                  type="button"
                  key={key}
                  role="option"
                  aria-selected={active}
                  className={active ? 'active' : ''}
                  onClick={() => toggle(item)}
                >
                  <span className="taxonomy-check">{active ? '✓' : ''}</span>
                  <span>{item.name}</span>
                  {item.name_ar && <small dir="rtl">{item.name_ar}</small>}
                  {typeof item.article_count === 'number' && <b>{item.article_count}</b>}
                </button>
              )
            })}
            {!visible.length && !canCreate && <p className="taxonomy-empty">No matches in this list.</p>}
            {canCreate && (
              <button type="button" className="taxonomy-create-option" onClick={() => void create()} disabled={busy}>
                <Plus size={14} /> {busy ? 'Adding…' : `${createLabel} “${query.trim()}”`}
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
