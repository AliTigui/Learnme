import { useState } from 'react'
import { useI18n } from './lib/i18n'
import { translate } from '../../shared/localizer'
import { SiteHeader, SiteFooter } from '../../shared/SiteChrome'
import heroImage from './assets/hero-workshop.jpg'
import './App.css'

function App() {
  const { lang, setLanguage } = useI18n()
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  const sections = [
    { href: '/formations/', title: tr('Learn a practical skill', 'تعلّم مهارة عملية'), category: tr('Formations', 'الدورات'),
      text: tr('Find instructor-led electronics and technology formations. See the topics, schedule, fees, and how to apply.', 'اكتشف دورات الإلكترونيات والتكنولوجيا بإشراف مدربين. تعرّف على المواضيع والمواعيد والرسوم وطريقة التسجيل.'),
      action: tr('Browse formations', 'تصفح الدورات') },
    { href: '/store/', title: tr('Find the parts you need', 'اعثر على القطع التي تحتاجها'), category: tr('Store', 'المتجر'),
      text: tr('Shop components, boards, sensors, and workshop equipment. Prepare an order or request a quotation from our team.', 'تصفح المكونات واللوحات والحساسات ومعدات الورشة. حضّر طلبك أو اطلب عرض سعر من فريقنا.'),
      action: tr('Browse the store', 'تصفح المتجر') },
    { href: '/articles/', title: tr('Read, then try it yourself', 'اقرأ، ثم جرّب بنفسك'), category: tr('Articles', 'المقالات'),
      text: tr('Explore guides, explanations, and project notes in English and Arabic, written to help you put ideas into practice.', 'استكشف الأدلة والشروحات وملاحظات المشاريع بالإنجليزية والعربية لتطبيق أفكارك عملياً.'),
      action: tr('Read articles', 'اقرأ المقالات') },
  ]
  const faqs = [
    { question: tr('Do I need experience to join a formation?', 'هل أحتاج إلى خبرة للانضمام إلى دورة؟'), answer: tr('Each formation lists its level and prerequisites. If you are unsure where to start, contact us and we will help you choose.', 'توضح كل دورة مستواها ومتطلباتها. إذا لم تكن متأكداً من أين تبدأ، تواصل معنا وسنساعدك في الاختيار.') },
    { question: tr('Can I buy components used in a formation?', 'هل يمكنني شراء المكونات المستخدمة في الدورة؟'), answer: tr('Yes. Check the component kit on the formation page, then visit the store to see availability and prices.', 'نعم. اطّلع على مجموعة المكونات في صفحة الدورة، ثم زر المتجر لمعرفة التوفر والأسعار.') },
    { question: tr('How do orders and payments work?', 'كيف تتم الطلبات والمدفوعات؟'), answer: tr('Add products to your cart and submit your order. Our team confirms the details and arranges payment and delivery with you. Payments are handled offline.', 'أضف المنتجات إلى سلتك وأرسل طلبك. يؤكد فريقنا التفاصيل وينسق معك الدفع والتوصيل. تتم المدفوعات خارج الموقع.') },
  ]
  return <div className="landing-shell" id="top" data-no-translate>
    <SiteHeader current="home" lang={lang} onLanguage={setLanguage} />
    <main id="main-content">
      <section className="home-intro home-wrap">
        <div className="home-intro-copy">
          <p className="home-eyebrow">{tr('Education & electronics · Algeria', 'التعليم والإلكترونيات · الجزائر')}</p>
          <h1>{tr('Learn it.', 'تعلّم.')}<br />{tr('Build it.', 'اصنع.')}<br /><span>{tr('Make it yours.', 'طوّر فكرتك.')}</span></h1>
          <p>{tr('Practical formations, electronic components, and useful guides. Everything you need to move from an idea to a working project.', 'دورات عملية، مكونات إلكترونية، وأدلة مفيدة. كل ما تحتاجه للانتقال من فكرة إلى مشروع يعمل.')}</p>
          <div className="home-actions"><a className="btn btn-primary" href="/courses/">{tr('Explore courses', 'استكشف الدورات')}</a><a className="text-link" href="/store/">{tr('Shop electronics', 'تسوق الإلكترونيات')} →</a></div>
        </div>
        <figure className="home-photo"><img src={heroImage} alt={tr('Planning a project with technical drawings and workshop tools', 'تخطيط مشروع باستخدام الرسومات التقنية وأدوات الورشة')} width="1200" height="800" fetchPriority="high" /><figcaption>{tr('A practical approach to learning and making.', 'أسلوب عملي للتعلّم والصناعة.')}</figcaption></figure>
      </section>
      <section className="home-explore home-wrap" aria-labelledby="explore-title">
        <div className="home-section-heading"><h2 id="explore-title">{tr('What would you like to do?', 'ماذا تريد أن تفعل؟')}</h2><p>{tr('One place to learn, find your tools, and keep exploring.', 'مكان واحد للتعلّم، والعثور على أدواتك، ومواصلة الاستكشاف.')}</p></div>
        <div className="home-destinations">{sections.map(section => <a className="home-destination" href={section.href} key={section.href}>
          <small>{section.category}</small><h3>{section.title}</h3><p>{section.text}</p><span>{section.action} <b aria-hidden="true">→</b></span>
        </a>)}</div>
      </section>
      <section className="home-about"><div className="home-wrap home-about-inner">
        <div><p className="home-eyebrow">{tr('About Learn Me', 'عن Learn Me')}</p><h2>{tr('Understand the idea.', 'افهم الفكرة.')}<br />{tr('Put it to work.', 'طبّقها عملياً.')}</h2></div>
        <div><p>{tr('We bring learning and electronics together. Our formations connect the fundamentals with practical work, and our store helps you find the components to keep building.', 'نجمع بين التعلّم والإلكترونيات. تربط دوراتنا الأساسيات بالعمل التطبيقي، ويساعدك متجرنا في العثور على المكونات لمواصلة البناء.')}</p>
          <p>{tr('Start at your level. Ask questions, test your ideas, and develop your skills through practice.', 'ابدأ من مستواك. اطرح الأسئلة واختبر أفكارك وطوّر مهاراتك بالممارسة.')}</p>
          <a className="text-link" href="/courses/">{tr('Find your next course', 'اختر دورتك القادمة')} →</a>
        </div>
      </div></section>
      <section className="home-faq home-wrap">
        <div><h2>{tr('Before you start', 'قبل أن تبدأ')}</h2><p>{tr('A few useful answers. For anything else, get in touch.', 'إجابات مفيدة. لأي استفسار آخر، تواصل معنا.')}</p></div>
        <div>{faqs.map((faq, index) => <div className="home-faq-item" key={index}>
          <h3><button type="button" onClick={() => setOpenFaq(openFaq === index ? null : index)} aria-expanded={openFaq === index} aria-controls={`faq-${index}`}>{faq.question}<span aria-hidden="true">{openFaq === index ? '−' : '+'}</span></button></h3>
          {openFaq === index && <p id={`faq-${index}`}>{faq.answer}</p>}
        </div>)}</div>
      </section>
      <section className="home-contact home-wrap"><div><h2>{tr('Need a hand choosing?', 'تحتاج إلى مساعدة في الاختيار؟')}</h2><p>{tr('Tell us what you want to learn or build. We will help you find the right starting point.', 'أخبرنا بما تريد تعلّمه أو صنعه. سنساعدك في اختيار نقطة البداية المناسبة.')}</p></div><a className="btn btn-primary" href="mailto:Learn.me.schooldz@gmail.com">{tr('Contact the team', 'تواصل مع الفريق')}</a></section>
    </main>
    <SiteFooter lang={lang} />
  </div>
}
export default App
