import { SiteHeader, SiteFooter } from '../../shared/SiteChrome'
import { useI18n } from './lib/i18n'
import { translate } from '../../shared/localizer'
import './App.css'

export default function App() {
  const { lang, setLanguage } = useI18n()
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  return <div className="lm-page courses-page" id="top" data-no-translate>
    <SiteHeader current="courses" lang={lang} onLanguage={setLanguage} />
    <main id="main-content" className="course-content">
      <a className="course-back" href="/courses/">← {tr('Courses', 'الدورات')}</a>
      <small>{tr('Learning at Learn Me', 'التعلّم في Learn Me')}</small>
      <h1>{tr('Learn with us.', 'تعلّم معنا.')}</h1>
      <p className="course-lead">{tr('Our current learning opportunities are available through instructor-led courses. Browse the catalogue to find a topic, level, and schedule that suits you.', 'فرص التعلّم الحالية متاحة من خلال دورات بإشراف مدربين. تصفح الكتالوج للعثور على الموضوع والمستوى والموعد المناسب لك.')}</p>
      <div className="course-actions"><a className="btn btn-primary" href="/courses/">{tr('Browse courses', 'تصفح الدورات')}</a><a className="text-btn" href="/articles/">{tr('Read our guides', 'اقرأ أدلتنا')} →</a></div>
      <section className="course-note"><h2>{tr('Looking for online courses?', 'تبحث عن دورات عبر الإنترنت؟')}</h2><p>{tr('Self-paced courses are not available yet. Contact the team for help choosing a course or finding a resource.', 'الدورات الذاتية غير متاحة حالياً. تواصل مع الفريق للمساعدة في اختيار دورة أو العثور على مصدر تعليمي.')}</p><a href="mailto:Learn.me.schooldz@gmail.com">{tr('Contact Learn Me', 'تواصل مع Learn Me')}</a></section>
    </main>
    <SiteFooter lang={lang} />
  </div>
}
