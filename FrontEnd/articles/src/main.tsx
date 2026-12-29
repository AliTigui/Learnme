import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../shared/marketing.css'
import '../../shared/language.css'
import App from './App.tsx'
import { I18nProvider } from './lib/i18n'
import { applyLanguage, getStoredLanguage } from '../../shared/localizer'
import '../../shared/product.css'
import './App.css'

applyLanguage(getStoredLanguage())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
)
