import { connectSession, csrfToken } from './account'

export type ExcelSheetInput = {
  name: string
  headers: Array<string | number>
  rows: unknown[][]
}

function accessToken(): string {
  try {
    return localStorage.getItem('access') || localStorage.getItem('access_token') || ''
  } catch {
    return ''
  }
}

function parseFilename(header: string | null, fallback: string): string {
  if (!header) return fallback
  const starMatch = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header)
  if (starMatch) {
    try { return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, '')) } catch { /* fall through */ }
  }
  const normalMatch = /filename\s*=\s*("?)([^";]+)\1/i.exec(header)
  return normalMatch ? normalMatch[2].trim() : fallback
}

async function refreshAccessToken(): Promise<string | null> {
  let refresh = ''
  try { refresh = localStorage.getItem('refresh') || '' } catch { return null }
  if (!refresh) return null
  try {
    const response = await fetch('/api/token/refresh/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ refresh }),
    })
    if (!response.ok) return null
    const data = await response.json()
    if (!data.access) return null
    localStorage.setItem('access', data.access)
    if (data.refresh) localStorage.setItem('refresh', data.refresh)
    return data.access as string
  } catch {
    return null
  }
}

async function saveBlobResponse(response: Response, fallbackName: string): Promise<string> {
  const blob = await response.blob()
  const filename = parseFilename(response.headers.get('Content-Disposition'), fallbackName)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 20000)
  return filename
}

async function extractError(response: Response, fallback: string): Promise<Error> {
  const contentType = response.headers.get('Content-Type') || ''
  if (contentType.includes('json')) {
    try {
      const data = await response.json()
      if (data?.detail) return new Error(String(data.detail))
      if (data && typeof data === 'object') {
        const messages = Object.values(data).flat().filter((v) => typeof v === 'string')
        if (messages.length) return new Error(messages.join(' '))
      }
    } catch { /* ignore body parse error */ }
  }
  if (response.status === 401 || response.status === 403) {
    return new Error('Staff sign-in is required to download Excel exports. Please sign in again and retry.')
  }
  return new Error(`${fallback} (HTTP ${response.status})`)
}

async function performFetch(url: string, init?: RequestInit, tokenOverride?: string): Promise<Response> {
  const headers = new Headers(init?.headers || {})
  const token = tokenOverride !== undefined ? tokenOverride : accessToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(url, { ...init, headers, credentials: 'same-origin' })
}

function isAttachmentResponse(response: Response): boolean {
  return (response.headers.get('Content-Disposition') || '').toLowerCase().includes('attachment')
}

async function downloadWithRetry(url: string, init: RequestInit | undefined, fallbackName: string): Promise<string> {
  let response = await performFetch(url, init)

  if (!isAttachmentResponse(response)) {
    // Token may be expired, or user has JWT in storage without a Django session cookie.
    const refreshed = await refreshAccessToken()
    if (refreshed) {
      response = await performFetch(url, init, refreshed)
    }
    if (!isAttachmentResponse(response)) {
      // Attempt to bind a Django session from any valid Bearer token, then retry once.
      try {
        await connectSession()
      } catch { /* ignore */ }
      if (!isAttachmentResponse(response) || response.status === 401 || response.status === 403) {
        const retried = await performFetch(url, init)
        if (isAttachmentResponse(retried) || retried.ok) response = retried
      }
    }
  }

  if (!response.ok || !isAttachmentResponse(response)) {
    throw await extractError(response, 'Could not generate the Excel file')
  }
  return saveBlobResponse(response, fallbackName)
}

/**
 * Download any of our server-generated .xlsx endpoints with session or JWT
 * authentication, CSRF safety and filename handling.
 *
 * Pass a path like `/exports/xlsx/store.sales/?status=COMPLETED` and optional
 * query params object as the second argument.
 */
export async function downloadExcel(
  url: string,
  params?: Record<string, string | number | null | undefined>,
  fallbackFilename = 'learnme-export.xlsx',
): Promise<string> {
  let finalUrl = url
  if (params) {
    const search = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && String(value).trim() !== '' && String(value) !== 'ALL') {
        search.set(key, String(value))
      }
    })
    const qs = search.toString()
    if (qs) finalUrl += (url.includes('?') ? '&' : '?') + qs
  }
  return downloadWithRetry(finalUrl, { method: 'GET', headers: { Accept: 'application/json,*/*' } }, fallbackFilename)
}

async function ensureCsrfCookie(): Promise<string> {
  let token = csrfToken()
  if (token) return decodeURIComponent(token)
  try {
    await performFetch('/exports/api/datasets/', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
  } catch { /* ignore */ }
  token = csrfToken()
  return token ? decodeURIComponent(token) : ''
}

export function exportTableToExcel(
  filename: string,
  headers: Array<string | number>,
  rows: unknown[][],
  sheetName?: string,
): Promise<string>
export function exportTableToExcel(
  filename: string,
  sheets: ExcelSheetInput[],
): Promise<string>
/**
 * Export client-side filtered rows (e.g. the exact filtered view shown on screen)
 * to a real multi-sheet .xlsx workbook via `/exports/xlsx/table/`.
 */
export async function exportTableToExcel(
  filename: string,
  headersOrSheets: Array<string | number> | ExcelSheetInput[],
  rows?: unknown[][],
  sheetName?: string,
): Promise<string> {
  const sheets: ExcelSheetInput[] = Array.isArray(headersOrSheets) && headersOrSheets.length > 0 && typeof headersOrSheets[0] === 'object' && !Array.isArray(headersOrSheets[0])
    ? (headersOrSheets as ExcelSheetInput[])
    : [{ name: sheetName || 'Export', headers: headersOrSheets as Array<string | number>, rows: rows || [] }]

  const csrf = await ensureCsrfCookie()
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'application/json,*/*',
  })
  if (csrf) headers.set('X-CSRFToken', csrf)

  const cleanName = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`
  return downloadWithRetry(
    '/exports/xlsx/table/',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ filename: cleanName, sheets }),
    },
    cleanName,
  )
}
