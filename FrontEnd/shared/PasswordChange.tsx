import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { changePassword } from './account'
import { translate } from './localizer'
import './password.css'

export function PasswordChangeForm() {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const submitting = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const current = String(data.get('current_password') || '')
    const password = String(data.get('new_password') || '')
    const confirm = String(data.get('confirm_password') || '')
    setError('')
    setSuccess(false)
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    submitting.current = true
    setBusy(true)
    try {
      await changePassword(current, password, confirm)
      form.reset()
      setSuccess(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not change your password. Please try again.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <form className="lm-password-form" onSubmit={event => void submit(event)} aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`}>{translate('Change password')}</h2>
    <p>{translate('Update the password for your Learn Me account.')}</p>
    <fieldset disabled={busy}>
      <label htmlFor={`${id}-current`}>{translate('Current password')}<input id={`${id}-current`} name="current_password" type="password" autoComplete="current-password" required /></label>
      <label htmlFor={`${id}-new`}>{translate('New password')}<input id={`${id}-new`} name="new_password" type="password" autoComplete="new-password" minLength={8} required /></label>
      <label htmlFor={`${id}-confirm`}>{translate('Confirm new password')}<input id={`${id}-confirm`} name="confirm_password" type="password" autoComplete="new-password" minLength={8} required /></label>
      <button type="submit">{translate(busy ? 'Saving…' : 'Update password')}</button>
    </fieldset>
    {error && <p className="lm-password-error" role="alert">{translate(error)}</p>}
    {success && <p className="lm-password-success" role="status">{translate('Password updated. You are still signed in.')}</p>}
  </form>
}

export function PasswordChangeDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="lm-password-dialog" aria-label={translate('Change password')} onCancel={onClose} onClose={onClose}>
    <button className="lm-password-close" type="button" aria-label={translate('Close')} onClick={onClose}>×</button>
    <PasswordChangeForm />
  </dialog>
}
