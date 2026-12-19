import { useEffect, useState } from 'react'
import { getAccount, signOut } from '../../shared/account'
import { SiteFooter, SiteHeader } from '../../shared/SiteChrome'
import { PasswordChangeDialog } from '../../shared/PasswordChange'
import { translate } from '../../shared/localizer'
import { useI18n } from './lib/i18n'
import type { AccountProfile, ProfileApplication, ProfileCourse, ProfileOrder } from './profile-types'
import './profile.css'

const sections = [
  ['overview', 'Overview'], ['learning', 'My learning'], ['applications', 'Applications'],
  ['interests', 'Interested courses'], ['orders', 'Orders'], ['wishlists', 'Wishlists'],
] as const
type Section = typeof sections[number][0]
const sectionFromLocation = (): Section => {
  const value = new URLSearchParams(window.location.search).get('section')
  return sections.find(([id]) => id === value)?.[0] || 'overview'
}
const learningStatuses = ['ENTRANCE_PAID', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED']

export default function Profile() {
  const { lang, setLanguage } = useI18n()
  const t = (text: string) => translate(text, lang)
  const [section, setSection] = useState<Section>(sectionFromLocation)
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [guest, setGuest] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [learningFilter, setLearningFilter] = useState('all')
  const [applicationFilter, setApplicationFilter] = useState('all')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void (async () => {
      const account = await getAccount()
      if (!active) return
      setGuest(!account.authenticated)
      if (!account.authenticated) { setProfile(null); return }
      const token = localStorage.getItem('access') || localStorage.getItem('access_token')
      const response = await fetch('/api/account/profile/', {
        credentials: 'same-origin', headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!response.ok) throw new Error('Could not load your profile. Please try again.')
      const data: AccountProfile = await response.json()
      if (active) setProfile(data)
    })().catch(() => { if (active) setError('Could not load your profile. Please try again.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refresh])

  useEffect(() => {
    const reload = () => setRefresh(value => value + 1)
    const pop = () => setSection(sectionFromLocation())
    window.addEventListener('focus', reload)
    window.addEventListener('learnme:account', reload)
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('focus', reload)
      window.removeEventListener('learnme:account', reload)
      window.removeEventListener('popstate', pop)
    }
  }, [])

  useEffect(() => { document.title = `${translate('My profile', lang)} · Learn Me` }, [lang])

  const go = (value: Section) => {
    setSection(value)
    const url = new URL(window.location.href)
    url.searchParams.set('section', value)
    window.history.pushState(null, '', url)
  }
  const date = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString(lang === 'ar' ? 'ar-DZ' : lang === 'fr' ? 'fr-DZ' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const money = (value: string, currency = 'DZD') => new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : lang === 'fr' ? 'fr-DZ' : 'en-GB', { style: 'currency', currency }).format(Number(value))
  const localized = (text: string, arabic: string) => lang === 'ar' && arabic ? arabic : text
  const courseTitle = (course: ProfileCourse) => course.url
    ? <a href={course.url}>{localized(course.title, course.title_ar)}</a>
    : localized(course.title, course.title_ar)
  const empty = (heading: string, detail: string, href: string, action: string) => <div className="profile-empty">
    <h3>{t(heading)}</h3><p>{t(detail)}</p><a className="profile-button" href={href}>{t(action)} →</a>
  </div>
  const badge = (status: string, label: string) => <span className={`profile-badge profile-status-${status.toLowerCase()}`}>{t(label)}</span>
  const learning = profile?.applications.filter(row => learningStatuses.includes(row.status)) || []
  const completed = learning.filter(row => row.status === 'COMPLETED')
  const activeLearning = learning.filter(row => row.status !== 'COMPLETED' && row.season_status !== 'CANCELLED')
  const certificates = completed.filter(row => row.progress.certificate)
  const visibleLearning = learningFilter === 'current' ? activeLearning : learningFilter === 'completed' ? completed : learning
  const counts: Partial<Record<Section, number>> = profile ? {
    learning: learning.length, applications: profile.applications.length, interests: profile.interests.length,
    orders: profile.orders.length, wishlists: profile.wishlists.length,
  } : {}

  const learningCard = (row: ProfileApplication) => {
    const progress = row.progress
    const certificate = progress.certificate
    const next = progress.next_class
    return <article className="profile-card profile-learning-card" key={row.id}>
      <div className="profile-card-heading"><span className="profile-eyebrow">{localized(row.season_name, row.season_name_ar)}</span>{badge(row.status, row.status_label)}</div>
      <h3>{courseTitle(row.course)}</h3>
      <p className="profile-muted">{date(row.starts_on)} – {date(row.ends_on)}</p>
      <p className="profile-muted">{t('Study group')}: {localized(row.group_name, row.group_name_ar) || t('Awaiting group assignment')}</p>
      {row.season_status === 'CANCELLED' && <p className="profile-alert">{t('This season has been cancelled.')}</p>}
      <div className="profile-progress-heading"><span>{t('Class progress')}</span><strong>{progress.progress_percent}%</strong></div>
      <progress max={100} value={progress.progress_percent} aria-label={`${t('Class progress')}: ${localized(row.course.title, row.course.title_ar)}`} />
      <div className="profile-progress-facts"><span>{progress.completed_sessions}/{progress.total_sessions} {t('classes completed')}</span><span>{progress.attended_sessions} {t('classes attended')}</span></div>
      {row.status === 'COMPLETED'
        ? <div className="profile-completed"><strong>✓ {t('Course completed')}</strong>{!certificate && <p>{t('Your certificate will appear after the school confirms your completion.')}</p>}</div>
        : <div className="profile-next"><strong>{t('Next class')}</strong><p>{next ? <>{date(next.date)}{next.starts_at && <> · {next.starts_at.slice(0, 5)}</>}<br />{next.topic || t('Class session')}{next.teacher_name && <> · {next.teacher_name}</>}</> : t('No upcoming class scheduled yet.')}</p></div>}
      {certificate && <div className="profile-certificate">
        <strong>{t('Your certificate is ready')}</strong>
        <div className="profile-actions"><a className="profile-button" href={certificate.url} target="_blank" rel="noopener noreferrer">{t('View certificate')} ↗</a><a className="profile-button profile-primary" href={certificate.download_url}>{t('Download certificate')} ↓</a></div>
        <a className="profile-certificate-url" dir="ltr" href={certificate.url} target="_blank" rel="noopener noreferrer">{new URL(certificate.url, window.location.origin).href}</a>
      </div>}
      {!!progress.sessions.length && <details className="profile-details"><summary>{t('Class schedule & attendance')}</summary>
        <ul className="profile-session-list">{progress.sessions.map(session => <li key={session.id}><div><strong>{session.topic || `${t('Class session')} ${session.session_number}`}</strong><small>{date(session.date)}{session.starts_at && ` · ${session.starts_at.slice(0, 5)}`}</small></div><span>{session.attendance ? t(session.attendance.charAt(0) + session.attendance.slice(1).toLowerCase()) : t('Not marked')}</span></li>)}</ul>
      </details>}
      {row.courses.length > 1 && <details className="profile-details"><summary>{t('Included courses')}</summary><ul>{row.courses.map(course => <li key={course.id}>{courseTitle(course)}</li>)}</ul></details>}
    </article>
  }
  const orderCard = (order: ProfileOrder) => <article className="profile-card profile-order" key={order.id}>
    <div className="profile-card-heading"><h3>{order.reference}</h3>{badge(order.status, order.status_label)}</div>
    <p className="profile-muted">{date(order.created_at)} · {t(order.fulfillment)}</p>
    <ul className="profile-order-items">{order.items.map(item => <li key={item.id}><span>{item.quantity} × {item.name}</span><span>{money(String(Number(item.unit_price) * item.quantity), order.currency)}</span></li>)}</ul>
    <div className="profile-order-total"><span>{t(order.payment_status)}</span><strong>{money(order.total, order.currency)}</strong></div>
    <div className="profile-actions"><a className="profile-button" href={order.invoice_url} target="_blank" rel="noopener noreferrer">{t('View invoice')} ↗</a><a className="profile-button" href={order.download_url}>{t('Download PDF')} ↓</a></div>
  </article>

  return <div className="profile-shell" id="top" data-no-translate>
    <SiteHeader current="account" lang={lang} onLanguage={setLanguage} />
    <main id="main-content" className="profile-wrap">
      {!profile && loading && <p role="status" className="profile-loading">{t('Loading your profile…')}</p>}
      {error && <div className="profile-alert" role="alert">{t(error)} <button type="button" onClick={() => setRefresh(value => value + 1)}>{t('Try again')}</button></div>}
      {guest && !loading && empty('Sign in to your profile', 'Your learning, certificates, orders and wishlists, all in one place.', '/courses/?signin=1&next=/account/', 'Sign in')}
      {profile && <>
        <header className="profile-hero">
          <div className="profile-avatar" aria-hidden="true">{profile.user.name.slice(0, 1).toLocaleUpperCase()}</div>
          <div className="profile-identity"><p className="profile-eyebrow">{t('My profile')}</p><h1>{profile.user.name}</h1><p className="profile-muted">{profile.user.email || `@${profile.user.username}`}{profile.user.phone && <> · <span dir="ltr">{profile.user.phone}</span></>}</p><small>{t('Member since')} {date(profile.user.joined_at)}</small></div>
          <div className="profile-actions profile-account-actions">
            <button type="button" className="profile-button" onClick={() => setRefresh(value => value + 1)} disabled={loading}>{t(loading ? 'Refreshing…' : 'Refresh profile')}</button>
            <button type="button" className="profile-button" onClick={() => setPasswordOpen(true)}>{t('Change password')}</button>
            <button type="button" className="profile-text-button" onClick={() => void signOut().catch(() => setError('Could not sign out. Please try again.'))}>{t('Sign out')}</button>
          </div>
        </header>
        <div className="profile-layout">
          <nav className="profile-nav" aria-label={t('Profile sections')}>{sections.map(([id, label]) => <a key={id} href={`/account/?section=${id}`} onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); go(id) } }} aria-current={section === id ? 'page' : undefined}><span>{t(label)}</span>{counts[id] !== undefined && <small>{counts[id]}</small>}</a>)}</nav>
          <section className="profile-content" aria-label={t(sections.find(([id]) => id === section)![1])}>
            {section === 'overview' && <>
              <div className="profile-section-heading"><div><h2>{t('Your activity at a glance')}</h2><p>{t('Your learning, certificates, orders and wishlists, all in one place.')}</p></div></div>
              <div className="profile-stats">{([
                ['learning', activeLearning.length, 'Current courses'], ['applications', profile.applications.length, 'Applications'],
                ['learning', certificates.length, 'Certificates'], ['orders', profile.orders.length, 'Orders'],
              ] as const).map(([id, count, label]) => <button key={label} type="button" onClick={() => { if (label === 'Certificates') setLearningFilter('completed'); else if (label === 'Current courses') setLearningFilter('current'); go(id) }}><strong>{count}</strong><span>{t(label)}</span></button>)}</div>
              <div className="profile-section-heading"><h2>{t('My learning')}</h2><button className="profile-text-button" type="button" onClick={() => go('learning')}>{t('View all')} →</button></div>
              {learning.length ? <div className="profile-grid">{[...activeLearning, ...completed, ...learning.filter(row => row.status !== 'COMPLETED' && row.season_status === 'CANCELLED')].slice(0, 2).map(learningCard)}</div> : empty('No courses yet', 'Your courses and progress will appear here once your application is confirmed.', '/courses/', 'Explore courses')}
              <div className="profile-section-heading"><h2>{t('Recent orders')}</h2><button className="profile-text-button" type="button" onClick={() => go('orders')}>{t('View all')} →</button></div>
              {profile.orders.length ? <div className="profile-grid">{profile.orders.slice(0, 2).map(orderCard)}</div> : empty('No orders yet', 'Your purchases will appear here after you place an order.', '/store/', 'Browse the store')}
            </>}
            {section === 'learning' && <>
              <div className="profile-section-heading"><h2>{t('My learning')}</h2><label>{t('Show courses')}<select value={learningFilter} onChange={event => setLearningFilter(event.target.value)}><option value="all">{t('All courses')}</option><option value="current">{t('Current courses')}</option><option value="completed">{t('Completed courses')}</option></select></label></div>
              {visibleLearning.length
                ? <div className="profile-grid">{visibleLearning.map(learningCard)}</div>
                : empty('No courses to show', 'Your courses and progress will appear here once your application is confirmed.', '/courses/', 'Explore courses')}
            </>}
            {section === 'applications' && <>
              <div className="profile-section-heading"><h2>{t('My applications')}</h2><label>{t('Application status')}<select value={applicationFilter} onChange={event => setApplicationFilter(event.target.value)}><option value="all">{t('All statuses')}</option>{Array.from(new Map(profile.applications.map(row => [row.status, row.status_label]))).map(([status, label]) => <option key={status} value={status}>{t(label)}</option>)}</select></label></div>
              {profile.applications.length ? <div className="profile-list">{profile.applications.filter(row => applicationFilter === 'all' || row.status === applicationFilter).map(row => <article key={row.id} className="profile-card profile-application">
                <div className="profile-card-heading"><h3>{courseTitle(row.course)}</h3>{badge(row.status, row.status_label)}</div>
                <p>{localized(row.season_name, row.season_name_ar)} · {date(row.starts_on)} – {date(row.ends_on)}</p><p className="profile-muted">{t('Applied on')} {date(row.applied_at)}{row.group_name && <> · {localized(row.group_name, row.group_name_ar)}</>}</p>
                {row.courses.length > 1 && <p>{t('Included courses')}: {row.courses.map(course => localized(course.title, course.title_ar)).join(' · ')}</p>}
                {learningStatuses.includes(row.status) && <button type="button" className="profile-text-button" onClick={() => { setLearningFilter(row.status === 'COMPLETED' ? 'completed' : 'current'); go('learning') }}>{t('View progress')} →</button>}
              </article>)}</div> : empty('No applications yet', 'Apply to a course to follow your application status here.', '/courses/', 'Explore courses')}
            </>}
            {section === 'interests' && <>
              <div className="profile-section-heading"><h2>{t('Interested courses')}</h2><a href="/courses/">{t('Explore courses')} →</a></div>
              {profile.interests.length ? <div className="profile-grid">{profile.interests.map(row => <article key={row.id} className="profile-card"><span className="profile-eyebrow">{t('Saved course')}</span><h3>{courseTitle(row.course)}</h3><p className="profile-muted">{t('Saved on')} {date(row.saved_at)}</p>{row.course.url && <a className="profile-button" href={row.course.url}>{t('View course')} →</a>}</article>)}</div> : empty('No interested courses yet', 'Save courses you like to find them here later.', '/courses/', 'Explore courses')}
            </>}
            {section === 'orders' && <>
              <div className="profile-section-heading"><h2>{t('My orders')}</h2><a href="/store/?account=1">{t('Orders & quotations')} →</a></div>
              {profile.orders.length ? <div className="profile-grid">{profile.orders.map(orderCard)}</div> : empty('No orders yet', 'Your purchases will appear here after you place an order.', '/store/', 'Browse the store')}
            </>}
            {section === 'wishlists' && <>
              <div className="profile-section-heading"><h2>{t('My wishlists')}</h2><a href="/store/?account=wishlist">{t('Manage wishlists')} →</a></div>
              {profile.wishlists.length ? <div className="profile-list">{profile.wishlists.map(list => <article key={list.id} className="profile-card">
                <h3>{list.name}</h3>{list.items.length ? <ul className="profile-wishlist-items">{list.items.map(item => <li key={item.id}><div><a href={item.url}>{localized(item.name, item.name_ar)}</a><small>{t('Quantity')}: {item.quantity} · {t(item.in_stock ? 'In stock' : 'Out of stock')}</small></div><strong>{money(String(Number(item.unit_price) * item.quantity))}</strong></li>)}</ul> : <p className="profile-muted">{t('This wishlist is empty')}</p>}
              </article>)}</div> : empty('No wishlists yet', 'Save products in the store to build your wishlists.', '/store/', 'Browse the store')}
            </>}
          </section>
        </div>
      </>}
    </main>
    <SiteFooter lang={lang} />
    {passwordOpen && <PasswordChangeDialog onClose={() => setPasswordOpen(false)} />}
  </div>
}
