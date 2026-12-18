export type SiteAccount = { authenticated: boolean; is_staff: boolean; is_superuser: boolean; is_customer: boolean; is_student: boolean; name: string }

export const guestAccount: SiteAccount = { authenticated: false, is_staff: false, is_superuser: false, is_customer: false, is_student: false, name: '' }

export function csrfToken() {
  return document.cookie.split('; ').find(value => value.startsWith('csrftoken='))?.slice(10) || ''
}

let refreshRequest: Promise<string | null> | null = null
async function refreshAccess() {
  const token = localStorage.getItem('refresh')
  if (!token) return null
  const response = await fetch('/api/token/refresh/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh: token }),
  })
  if (!response.ok) return null
  const data = await response.json()
  localStorage.setItem('access', data.access)
  if (data.refresh) localStorage.setItem('refresh', data.refresh)
  return data.access as string
}

export async function getAccount(): Promise<SiteAccount> {
  const headers = new Headers({ Accept: 'application/json' })
  const token = localStorage.getItem('access') || localStorage.getItem('access_token')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const send = () => fetch('/api/account/', { headers, credentials: 'same-origin' })
  let response = await send()
  if ((response.status === 401 || response.status === 403) && token) {
    if (!refreshRequest) refreshRequest = refreshAccess().finally(() => { refreshRequest = null })
    const refreshed = await refreshRequest
    if (refreshed) headers.set('Authorization', `Bearer ${refreshed}`)
    else {
      for (const key of ['access', 'access_token', 'refresh']) localStorage.removeItem(key)
      headers.delete('Authorization')
    }
    response = await send()
  }
  if (!response.ok) throw new Error('Unable to load your account.')
  return response.json()
}

export async function connectSession() {
  const token = localStorage.getItem('access') || localStorage.getItem('access_token')
  if (!token) return
  const response = await fetch('/api/account/session/', {
    method: 'POST', credentials: 'same-origin',
    headers: { Authorization: `Bearer ${token}`, 'X-CSRFToken': decodeURIComponent(csrfToken()) },
  })
  if (!response.ok) throw new Error('Could not complete sign-in. Please try again.')
  window.dispatchEvent(new Event('learnme:account'))
}

export async function changePassword(currentPassword: string, newPassword: string, confirmPassword: string) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-CSRFToken': decodeURIComponent(csrfToken()),
  })
  const token = localStorage.getItem('access') || localStorage.getItem('access_token')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const send = () => fetch('/api/account/password/', {
    method: 'POST', credentials: 'same-origin', headers,
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword, confirm_password: confirmPassword }),
  })
  let response = await send()
  if (response.status === 401 && token) {
    const refreshed = await refreshAccess()
    if (refreshed) {
      headers.set('Authorization', `Bearer ${refreshed}`)
      response = await send()
    }
  }
  const data = await response.json()
  if (!response.ok) {
    const messages = Object.values(data).flat().filter(value => typeof value === 'string')
    throw new Error(messages.join('\n') || 'Could not change your password. Please try again.')
  }
}

export async function signOut() {
  const response = await fetch('/api/account/logout/', {
    method: 'POST', credentials: 'same-origin', headers: { 'X-CSRFToken': decodeURIComponent(csrfToken()) },
  })
  if (!response.ok) throw new Error('Could not sign out. Please try again.')
  for (const key of ['access', 'access_token', 'refresh']) localStorage.removeItem(key)
  window.dispatchEvent(new Event('learnme:account'))
  window.location.assign('/')
}
