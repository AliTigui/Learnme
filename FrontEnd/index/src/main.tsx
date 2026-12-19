import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import Profile from './Profile.tsx'
import { I18nProvider } from './lib/i18n'
import { applyLanguage, getStoredLanguage } from '../../shared/localizer'
import '../../shared/language.css'
import '../../shared/product.css'

applyLanguage(getStoredLanguage())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {window.location.pathname === '/account/' ? <Profile /> : <App />}
    </I18nProvider>
  </StrictMode>,
)
