import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import { I18nProvider } from './lib/i18n';
import { applyLanguage, getStoredLanguage } from '../../shared/localizer';
import '../../shared/language.css';
import '../../shared/product.css';
import './staff.css';

applyLanguage(getStoredLanguage());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
