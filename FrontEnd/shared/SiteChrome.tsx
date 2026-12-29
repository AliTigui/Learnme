import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { getAccount, guestAccount, signOut } from './account'
import type { SiteAccount } from './account'
import type { Lang } from './localizer'
import { translate } from './localizer'
import { getStoredTheme, initTheme, setStoredTheme } from './theme'
import type { Theme } from './theme'
import { PasswordChangeDialog } from './PasswordChange'

initTheme()

type Section = 'home' | 'formations' | 'courses' | 'store' | 'articles' | 'stock' | 'management' | 'account'
const navigation: [Section, string, string, string][] = [
  ['home', '/', 'Home', 'الرئيسية'],
  ['formations', '/courses/', 'Courses', 'الدورات'],
  ['store', '/store/', 'Store', 'المتجر'],
  ['articles', '/articles/', 'Articles', 'المقالات'],
]
const workspaces = [
  ['/admin/', 'Overview', 'نظرة عامة'], ['/courses/?workspace=1', 'Courses', 'الدورات'],
  ['/store/?workspace=1', 'Store', 'المتجر'], ['/stock/', 'Stock', 'المخزون'],
  ['/articles/?view=manage', 'Articles', 'المقالات'], ['/management/', 'Team', 'الفريق'],
  ['/exports/', 'Export Center', 'مركز التصدير'],
]

export function SiteHeader({ current, lang, onLanguage, actions, onLogin, staff }: {
  current: Section; lang: Lang; onLanguage: (language: Lang) => void;
  actions?: ReactNode; onLogin?: () => void; staff?: boolean
}) {
  const [menu, setMenu] = useState(false)
  const [accountMenu, setAccountMenu] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [account, setAccount] = useState<SiteAccount>(guestAccount)
  const [theme, setTheme] = useState<Theme>(() => getStoredTheme())
  const [error, setError] = useState('')
  const header = useRef<HTMLElement>(null)
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  useEffect(() => {
    let active = true
    const refresh = () => { void getAccount().then(value => { if (active) setAccount(value) }).catch(() => { if (active) setAccount(guestAccount) }) }
    refresh()
    window.addEventListener('learnme:account', refresh)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('learnme:account', refresh); window.removeEventListener('focus', refresh) }
  }, [])
  useEffect(() => {
    if (!menu && !accountMenu) return
    const close = (event: PointerEvent) => { if (!header.current?.contains(event.target as Node)) { setMenu(false); setAccountMenu(false) } }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(false); setAccountMenu(false) } }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key) }
  }, [menu, accountMenu])
  return <>
    <a href="#main-content" className="lm-skip" data-no-translate>{tr('Skip to content', 'انتقل إلى المحتوى')}</a>
    <header className="lm-site-header" ref={header} data-no-translate>
      <div className="lm-header-inner">
        <a className="lm-site-brand" href="/" aria-label={tr('Learn Me home', 'الرئيسية Learn Me')}>
          <img src="/static/index/learn-me-logo.png" alt="Learn Me" width="72" height="56" />
        </a>
        <nav className={`lm-site-nav ${menu ? 'is-open' : ''}`} id="lm-site-navigation" aria-label={tr('Main navigation', 'التنقل الرئيسي')}>
          {navigation.map(([id, href, en, ar]) => <a key={id} href={href} aria-current={id === current || (id === 'formations' && current === 'courses') ? 'page' : undefined}>{tr(en, ar)}</a>)}
        </nav>
        <div className="lm-site-actions">
          <button type="button" className="lm-theme-toggle" onClick={() => { const next: Theme = theme === 'dark' ? 'light' : 'dark'; setTheme(next); setStoredTheme(next) }} aria-label={theme === 'dark' ? tr('Switch to light theme', 'التبديل إلى الوضع الفاتح') : tr('Switch to dark theme', 'التبديل إلى الوضع الداكن')} aria-pressed={theme === 'dark'} title={theme === 'dark' ? tr('Light mode', 'الوضع الفاتح') : tr('Dark mode', 'الوضع الداكن')}>
            {theme === 'dark'
              ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="4.2" /><path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" /></svg>
              : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8Z" /></svg>}
          </button>
          <div className="lm-site-language" role="group" aria-label={tr('Language', 'اللغة')}>
            <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => onLanguage('en')}>EN</button>
            <button type="button" lang="fr" aria-pressed={lang === 'fr'} onClick={() => onLanguage('fr')}>FR</button>
            <button type="button" lang="ar" aria-pressed={lang === 'ar'} onClick={() => onLanguage('ar')}>ع</button>
          </div>
          {actions}
          {account.authenticated || staff ? <div className="lm-account">
            {account.is_staff || staff ? <button type="button" className="lm-account-trigger" onClick={() => { setAccountMenu(!accountMenu); setMenu(false) }} aria-expanded={accountMenu} aria-controls="lm-account-menu">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>
              <span>{account.is_staff || staff ? tr('Workspace', 'مساحة العمل') : tr('Account', 'حسابي')}</span>
            </button> : <a className="lm-account-trigger" href="/account/" aria-label={tr('My profile', 'ملفي الشخصي')} aria-current={current === 'account' ? 'page' : undefined} style={{ textDecoration: 'none' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>
              <span>{tr('Account', 'حسابي')}</span>
            </a>}
            {accountMenu && <div className="lm-account-menu" id="lm-account-menu">
              {account.name && <div className="lm-account-name">{account.name}</div>}
              <a href="/account/">{tr('My profile', 'ملفي الشخصي')}</a>
              {account.is_staff || staff
                ? workspaces.map(([href, en, ar]) => <a key={href} href={href}>{tr(en, ar)}</a>)
                : <><a href="/courses/?account=1">{tr('My learning', 'تعلمي')}</a><a href="/store/?account=1">{tr('My purchases', 'مشترياتي')}</a></>}
              <button type="button" onClick={() => { setPasswordOpen(true); setAccountMenu(false) }}>{tr('Change password', 'تغيير كلمة المرور')}</button>
              <button type="button" onClick={() => void signOut().catch(err => setError(err.message))}>{tr('Sign out', 'تسجيل الخروج')}</button>
              {error && <p role="alert">{error}</p>}
            </div>}
          </div> : onLogin
            ? <button type="button" className="lm-sign-in" onClick={onLogin}>{tr('Sign in', 'تسجيل الدخول')}</button>
            : <a className="lm-sign-in" href={current === 'account' ? '/courses/?signin=1&next=/account/' : '/courses/?signin=1'}>{tr('Sign in', 'تسجيل الدخول')}</a>}
          <button type="button" className="lm-menu-toggle" onClick={() => { setMenu(!menu); setAccountMenu(false) }} aria-expanded={menu} aria-controls="lm-site-navigation" aria-label={tr('Toggle navigation', 'فتح القائمة')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{menu ? <path d="m6 6 12 12M6 18 18 6" /> : <path d="M4 6h16M4 12h16M4 18h16" />}</svg>
          </button>
        </div>
      </div>
    </header>
    {passwordOpen && <PasswordChangeDialog onClose={() => setPasswordOpen(false)} />}
  </>
}

export function SiteFooter({ lang }: { lang: Lang }) {
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  return <footer className="lm-site-footer" data-no-translate>
    <div className="lm-footer-inner">
      <div><a className="lm-footer-brand" href="/">Learn Me</a><p>{tr('Learning, electronics, and practical ideas.', 'تعلّم، إلكترونيات، وأفكار عملية.')}</p><span>{tr('Algeria', 'الجزائر')}</span></div>
      <nav aria-label={tr('Explore Learn Me', 'استكشف Learn Me')}>{navigation.map(([id, href, en, ar]) => <a key={id} href={href}>{tr(en, ar)}</a>)}</nav>
      <div className="lm-footer-contact"><a href="mailto:Learn.me.schooldz@gmail.com">Learn.me.schooldz@gmail.com</a><a href="tel:+213540175075" dir="ltr">0540 17 50 75</a><div><a href="https://www.instagram.com/learn_me_dz" target="_blank" rel="noreferrer">Instagram</a><a href="https://t.me/learnmeschool" target="_blank" rel="noreferrer">Telegram</a></div></div>
    </div>
    <div className="lm-footer-bottom"><span>© Learn Me</span><a href="#top">{tr('Back to top', 'العودة للأعلى')} ↑</a></div>
  </footer>
}
