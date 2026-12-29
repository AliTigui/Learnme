import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check, Clock3, Download, Edit3, Plus, Search, Share2, SlidersHorizontal, Star, Trash2, X } from 'lucide-react'
import DOMPurify from 'dompurify'
import { useI18n } from './lib/i18n'
import { translate } from '../../shared/localizer'
import { SiteHeader, SiteFooter } from '../../shared/SiteChrome'
import { exportTableToExcel } from '../../shared/exportExcel'
import { allPages, api, articleHref, editHref, errorMessage, home } from './lib/api'
import type { Article, Page, Stats, Taxonomy, User } from './types'
import ArticleCard, { Cover } from './components/ArticleCard'
import TaxonomySelect from './components/TaxonomySelect'
import { articleLanguage, articleText, dateLabel } from './lib/article'

const ArticleEditor = lazy(() => import('./components/ArticleEditor'))
const params = new URLSearchParams(window.location.search)
const initialSlug = params.get('article') || (window.location.pathname.startsWith('/articles/')
  ? decodeURIComponent(window.location.pathname.split('/').filter(Boolean)[1] || '') : '')
type Remote<T> = { key: string; value: T | null; error: string }

function Loading() {
  return <div className="loading-state" role="status"><span className="spinner" /> Loading…</div>
}
function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="notice error" role="alert">{message}{retry && <button className="text-btn" onClick={retry}>Try again</button>}</div>
}
function Pagination({ page, count, next, onPage }: { page: number; count: number; next: boolean; onPage: (page: number) => void }) {
  const { lang } = useI18n()
  if (page === 1 && !next) return null
  return <nav className="pagination" aria-label="Article pages" data-no-translate>
    <button className="btn btn-outline btn-small" disabled={page === 1} onClick={() => onPage(page - 1)}><ArrowLeft size={16} /> {translate('Previous', lang)}</button>
    <span>{translate('Page', lang)} {page} · {count} {translate('articles', lang)}</span>
    <button className="btn btn-outline btn-small" disabled={!next} onClick={() => onPage(page + 1)}>{translate('Next', lang)} <ArrowRight size={16} /></button>
  </nav>
}

function Library({ categories, tags }: { categories: Taxonomy[]; tags: Taxonomy[] }) {
  const { lang } = useI18n()
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  const [search, setSearch] = useState(params.get('q') || '')
  const [query, setQuery] = useState(search)
  const [categorySlugs, setCategorySlugs] = useState<string[]>(() => (params.get('category') || '').split(',').filter(Boolean))
  const [tagSlugs, setTagSlugs] = useState<string[]>(() => (params.get('tag') || '').split(',').filter(Boolean))
  const [language, setLanguage] = useState(params.get('language') || '')
  const [ordering, setOrdering] = useState(params.get('ordering') || '-published_at')
  const [page, setPage] = useState(1)
  const [articles, setArticles] = useState<Article[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [featured, setFeatured] = useState<Article | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  const categoryKey = categorySlugs.join(',')
  const tagKey = tagSlugs.join(',')
  const filtered = Boolean(query || categorySlugs.length || tagSlugs.length || language)

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (search !== query) {
        setQuery(search)
        setPage(1)
        setArticles([])
      }
    }, 300)
    return () => window.clearTimeout(timeout)
  }, [search, query])

  useEffect(() => {
    const controller = new AbortController()
    const first = page === 1
    if (first) setLoading(true)
    else setLoadingMore(true)
    setError('')
    const queryParams = new URLSearchParams({ q: query, language, ordering, page: String(page), status: 'live' })
    if (categoryKey) queryParams.set('category', categoryKey)
    if (tagKey) queryParams.set('tag', tagKey)
    const visibleParams = new URLSearchParams(queryParams)
    visibleParams.delete('status')
    for (const [key, value] of [...visibleParams.entries()]) if (!value || (key === 'page' && value === '1')) visibleParams.delete(key)
    window.history.replaceState(null, '', `${home}?${visibleParams}`)
    api<Page<Article>>(`/articles/?${queryParams}`, { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return
        setArticles(current => first ? value.results : [...current, ...value.results])
        setTotal(value.count)
        setHasMore(Boolean(value.next))
      })
      .catch(err => { if (!controller.signal.aborted) setError(errorMessage(err)) })
      .finally(() => { if (!controller.signal.aborted) { setLoading(false); setLoadingMore(false) } })
    return () => controller.abort()
  }, [query, categoryKey, tagKey, language, ordering, page, retry])

  useEffect(() => {
    const controller = new AbortController()
    api<Article | null>('/articles/featured/', { signal: controller.signal }).then(setFeatured).catch(() => {})
    return () => controller.abort()
  }, [])

  function changeCategories(values: string[]) {
    setCategorySlugs(values)
    setPage(1)
    setArticles([])
  }
  function changeTags(values: string[]) {
    setTagSlugs(values)
    setPage(1)
    setArticles([])
  }
  const reset = () => {
    setSearch(''); setQuery(''); setCategorySlugs([]); setTagSlugs([]); setLanguage(''); setPage(1); setArticles([])
  }
  const selectedCategories = categories.filter(item => categorySlugs.includes(item.slug))
  const selectedTags = tags.filter(item => tagSlugs.includes(item.slug))

  return <main data-no-translate>
    <section className="blog-hero">
      <div className="lm-wrap">
        <div className="blog-hero-copy"><div><span className="section-kicker">{tr('Learn Me / Articles', 'Learn Me / المقالات')}</span><h1>{tr('Guides & project notes', 'أدلة وملاحظات المشاريع')}</h1></div>
          <p>{tr('Practical explanations and ideas to try, in English and Arabic.', 'شروحات عملية وأفكار للتجربة بالإنجليزية والعربية.')}</p></div>
        {featured && <ArticleCard article={featured} featured />}
      </div>
    </section>
    <section className="lm-wrap library-section" id="library">
      <div className="library-heading"><div><h2>{tr('All articles', 'كل المقالات')}</h2></div>
        <div className="search-box"><Search size={19} /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={tr('Search ideas, topics, articles…', 'ابحث عن أفكار، مواضيع، مقالات…')} aria-label={tr('Search articles', 'البحث عن مقالات')} /></div></div>

      <div className="category-bar">
        <div className="category-pills">
          <button className={!filtered ? 'active' : ''} onClick={reset}>{tr('All stories', 'كل المقالات')}</button>
        </div>
        <button className={`filter-toggle ${showFilters || filtered ? 'active' : ''}`} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}><SlidersHorizontal size={16} />{tr('Filters', 'تصفية')}</button>
      </div>

      {showFilters && <div className="filter-panel taxonomy-filter-panel">
        <TaxonomySelect
          compact
          label={tr('Categories', 'التصنيفات')}
          options={categories}
          selected={categorySlugs}
          onChange={changeCategories}
          keyOf={item => item.slug}
          placeholder={tr('All categories', 'كل التصنيفات')}
        />
        <TaxonomySelect
          compact
          label={tr('Tags', 'الوسوم')}
          options={tags}
          selected={tagSlugs}
          onChange={changeTags}
          keyOf={item => item.slug}
          placeholder={tr('All tags', 'كل الوسوم')}
        />
        <label>{tr('Language', 'اللغة')}<select value={language} onChange={event => { setLanguage(event.target.value); setPage(1); setArticles([]) }}>
          <option value="">{tr('All languages', 'كل اللغات')}</option><option value="en">English</option><option value="ar">العربية</option><option value="both">{tr('Bilingual', 'ثنائي اللغة')}</option>
        </select></label>
        <label>{tr('Sort by', 'ترتيب حسب')}<select value={ordering} onChange={event => { setOrdering(event.target.value); setPage(1); setArticles([]) }}>
          <option value="-published_at">{tr('Newest first', 'الأحدث أولاً')}</option><option value="published_at">{tr('Oldest first', 'الأقدم أولاً')}</option><option value="title">{tr('Title', 'العنوان')}</option>
        </select></label>
      </div>}

      {filtered && <div className="applied-filters">
        {selectedCategories.map(item => <button className="filter-chip" key={item.id} onClick={() => changeCategories(categorySlugs.filter(slug => slug !== item.slug))}>{lang === 'ar' ? item.name_ar || item.name : item.name}<X size={13} /></button>)}
        {selectedTags.map(item => <button className="filter-chip" key={item.id} onClick={() => changeTags(tagSlugs.filter(slug => slug !== item.slug))}>#{lang === 'ar' ? item.name_ar || item.name : item.name}<X size={13} /></button>)}
        {language && <button className="filter-chip" onClick={() => { setLanguage(''); setPage(1); setArticles([]) }}>{language === 'both' ? tr('Bilingual', 'ثنائي اللغة') : language.toUpperCase()}<X size={13} /></button>}
        {query && <button className="filter-chip" onClick={() => { setSearch(''); setQuery(''); setPage(1); setArticles([]) }}>“{query}”<X size={13} /></button>}
        <button className="text-btn" onClick={reset}><X size={14} /> {tr('Clear filters', 'مسح التصفية')}</button>
      </div>}

      <div className="results-heading"><span aria-live="polite">{loading ? tr('Finding stories…', 'جارٍ البحث…') : `${total} ${tr('articles to explore', 'مقال للاستكشاف')}`}</span></div>
      {error ? <ErrorNotice message={error} retry={() => setRetry(value => value + 1)} /> : loading ? <Loading /> : articles.length
        ? <><div className="article-grid">{articles.map(article => <ArticleCard key={article.id} article={article} showTaxonomy={Boolean(categorySlugs.length)} />)}</div>
          <div className="load-more-row">
            <small>{tr('Showing', 'عرض')} {articles.length} / {total}</small>
            {hasMore && <button className="btn btn-outline" disabled={loadingMore} onClick={() => setPage(value => value + 1)}>{loadingMore ? tr('Loading…', 'جارٍ التحميل…') : tr('Load more articles', 'تحميل المزيد من المقالات')}</button>}
          </div></>
        : <div className="empty-state"><BookOpen size={38} /><h3>{filtered ? tr('No stories found.', 'لم نجد مقالات.') : tr('The next chapter is coming.', 'الفصل القادم قريباً.')}</h3>
          <p>{filtered ? tr('Try another search or explore a different topic.', 'جرّب بحثاً آخر أو استكشف موضوعاً مختلفاً.') : tr('New guides and stories will appear here as they are published.', 'ستظهر الأدلة والمقالات الجديدة هنا عند نشرها.')}</p>
          {filtered && <button className="btn btn-outline btn-small" onClick={reset}>{tr('Show all articles', 'عرض كل المقالات')}</button>}</div>}
    </section>
  </main>
}

function Reader({ article, canEdit }: { article: Article; canEdit: boolean }) {
  const { lang } = useI18n()
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  const [chosen, setChosen] = useState<'en' | 'ar' | null>(null)
  const language = chosen || articleLanguage(article, lang)
  const [shared, setShared] = useState(false)
  const [shareError, setShareError] = useState('')
  const [progress, setProgress] = useState(0)
  const [now] = useState(() => Date.now())
  const bodyRef = useRef<HTMLDivElement>(null)
  const [headings, setHeadings] = useState<{ id: string; title: string }[]>([])
  const content = DOMPurify.sanitize(articleText(article, 'content', language))
  useEffect(() => {
    document.title = `${articleText(article, 'title', language)} | Learn Me`
    const nodes = bodyRef.current?.querySelectorAll('h2, h3') || []
    setHeadings(Array.from(nodes).map((node, index) => {
      node.id = `section-${index}`
      return { id: node.id, title: node.textContent || '' }
    }))
    const onScroll = () => {
      const body = bodyRef.current
      if (body) {
        const rect = body.getBoundingClientRect()
        setProgress(Math.min(100, Math.max(0, ((window.innerHeight - rect.top) / rect.height) * 100)))
      }
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [article, language, content])
  const scheduled = article.is_published && article.published_at && Date.parse(article.published_at) > now
  async function share() {
    try { await navigator.clipboard.writeText(new URL(articleHref(article.slug), window.location.origin).href); setShared(true); setShareError('') }
    catch { setShareError(tr('Copy the article address from your browser to share it.', 'انسخ عنوان المقال من المتصفح لمشاركته.')) }
  }
  return <main className="lm-wrap reader-page" data-no-translate>
    <div className="reading-progress" style={{ width: `${progress}%` }} />
    <div className="reader-nav"><a className="back-link" href={home}><ArrowLeft size={16} />{tr('All articles', 'كل المقالات')}</a>
      <div className="button-row">{canEdit && <a className="btn btn-outline btn-small" href={editHref(article.slug)}><Edit3 size={15} />{tr('Edit article', 'تعديل المقال')}</a>}
        <button className="btn btn-outline btn-small" onClick={() => void share()}>{shared ? <Check size={15} /> : <Share2 size={15} />}{shared ? tr('Link copied', 'تم نسخ الرابط') : tr('Share', 'مشاركة')}</button></div>
    </div>
    {shareError && <p role="status" className="notice">{shareError}</p>}
    {(!article.is_published || scheduled) && <div className="notice">{scheduled ? tr('Scheduled article — only editors can see it until publication.', 'مقال مجدول — يظهر للمحررين فقط حتى موعد النشر.') : tr('Draft preview — this article is only visible to editors.', 'معاينة مسودة — هذا المقال مرئي للمحررين فقط.')}</div>}
    <div className="reader-layout">
      <article className="reader-article" dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language}>
        <div className="reader-categories">{article.categories.map(item => <a key={item.id} href={`${home}?category=${encodeURIComponent(item.slug)}`}>{language === 'ar' ? item.name_ar || item.name : item.name}</a>)}</div>
        <h1>{articleText(article, 'title', language)}</h1>
        <p className="reader-summary">{articleText(article, 'summary', language)}</p>
        <div className="reader-meta"><span className="author-avatar">{(article.author_name || 'L').slice(0, 1).toUpperCase()}</span>
          <span><strong>{article.author_name || 'Learn Me'}</strong><small>{dateLabel(article.published_at || article.created_at, language)}</small></span>
          <span className="read-time"><Clock3 size={16} /> {article.reading_time} {language === 'ar' ? 'دقائق قراءة' : 'min read'}</span>
          {article.language === 'both' && <div className="reader-language" role="group" aria-label="Article language">
            <button className={language === 'en' ? 'active' : ''} aria-pressed={language === 'en'} onClick={() => setChosen('en')}>English</button>
            <button className={language === 'ar' ? 'active' : ''} aria-pressed={language === 'ar'} onClick={() => setChosen('ar')}>العربية</button>
          </div>}
        </div>
        {article.image && <div className="reader-cover"><Cover article={article} language={language} /></div>}
        <div className="article-prose" ref={bodyRef} dangerouslySetInnerHTML={{ __html: content }} />
        <div className="reader-tags">{article.tags.map(item => <a key={item.id} href={`${home}?tag=${encodeURIComponent(item.slug)}`}>#{language === 'ar' ? item.name_ar || item.name : item.name}</a>)}</div>
        <div className="reader-end"><BookOpen size={22} /><p>{tr('Keep your curiosity going.', 'واصل رحلة الفضول.')} <a href={home}>{tr('Explore more stories', 'استكشف المزيد من المقالات')} →</a></p></div>
      </article>
      <aside className="reader-sidebar">
        {headings.length > 0 && <section className="panel table-of-contents"><span className="section-kicker">{tr('IN THIS ARTICLE', 'في هذا المقال')}</span><nav aria-label="Table of contents">{headings.map(heading => <a key={heading.id} href={`#${heading.id}`}>{heading.title}</a>)}</nav></section>}
        <section><h2>{tr('Keep reading', 'اقرأ أيضاً')}</h2>
          {article.related_articles?.length ? article.related_articles.map(item => <ArticleCard key={item.id} article={item} />)
            : <div className="panel"><p>{tr('More ideas are on their way. Explore our practical courses in the meantime.', 'المزيد من الأفكار قريباً. استكشف دوراتنا العملية في هذه الأثناء.')}</p><a className="text-btn" href="/courses/">{tr('Explore courses', 'استكشف الدورات')} →</a></div>}
        </section>
      </aside>
    </div>
  </main>
}

function Manage({ categories, tags }: { categories: Taxonomy[]; tags: Taxonomy[] }) {
  const { lang } = useI18n()
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [categorySlugs, setCategorySlugs] = useState<string[]>([])
  const [tagSlugs, setTagSlugs] = useState<string[]>([])
  const [result, setResult] = useState<Remote<{ articles: Page<Article>; stats: Stats }> | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [now] = useState(() => Date.now())
  const categoryKey = categorySlugs.join(',')
  const tagKey = tagSlugs.join(',')
  const requestKey = JSON.stringify([status, query, page, categoryKey, tagKey, revision])
  const loading = result?.key !== requestKey
  const data = loading ? null : result?.value?.articles
  const stats = result?.value?.stats
  useEffect(() => {
    const timeout = window.setTimeout(() => { setQuery(search); setPage(1) }, 300)
    return () => window.clearTimeout(timeout)
  }, [search])
  useEffect(() => {
    const controller = new AbortController()
    const queryParams = new URLSearchParams({ status, q: query, page: String(page), ordering: '-updated_at' })
    if (categoryKey) queryParams.set('category', categoryKey)
    if (tagKey) queryParams.set('tag', tagKey)
    Promise.all([
      api<Page<Article>>(`/articles/?${queryParams}`, { signal: controller.signal }),
      api<Stats>('/articles/meta/', { signal: controller.signal }),
    ]).then(([articles, summary]) => setResult({ key: requestKey, value: { articles, stats: summary }, error: '' }))
      .catch(err => { if (!controller.signal.aborted) setResult({ key: requestKey, value: null, error: errorMessage(err) }) })
    return () => controller.abort()
  }, [status, query, page, categoryKey, tagKey, requestKey])
  async function exportArticles() {
    if (exporting) return
    setExporting(true)
    setError('')
    try {
      const params = new URLSearchParams({ status, q: query, ordering: '-updated_at' })
      if (categoryKey) params.set('category', categoryKey)
      if (tagKey) params.set('tag', tagKey)
      const items = await allPages<Article>(`/articles/?${params}`)
      const nowMs = Date.now()
      await exportTableToExcel('learnme-articles.xlsx',
        ['ID', 'Title', 'Title (AR)', 'Slug', 'Status', 'Language', 'Categories', 'Tags', 'Author', 'Featured', 'Reading time (min)', 'Published at', 'Created at', 'Updated at'],
        items.map((a) => {
          const scheduled = a.is_published && a.published_at && Date.parse(a.published_at) > nowMs
          return [
            a.id, a.title, a.title_ar || '', a.slug,
            scheduled ? 'Scheduled' : a.is_published ? 'Published' : 'Draft',
            a.language === 'both' ? 'EN / AR' : a.language.toUpperCase(),
            (a.categories || []).map((c) => c.name).join(', '),
            (a.tags || []).map((t) => t.name).join(', '),
            a.author_name || '', a.is_featured ? 'Yes' : 'No', a.reading_time,
            a.published_at ? dateLabel(a.published_at, 'en') : '',
            dateLabel(a.created_at, 'en'), dateLabel(a.updated_at, 'en'),
          ]
        }), 'Articles')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setExporting(false)
    }
  }
  async function mutate(article: Article, action: 'feature' | 'delete') {
    setBusy(article.id); setError('')
    try {
      await api(`/articles/${encodeURIComponent(article.slug)}/`, action === 'delete'
        ? { method: 'DELETE' } : { method: 'PATCH', body: JSON.stringify({ is_featured: !article.is_featured }) })
      setDeleting(null)
      if (action === 'delete' && data?.results.length === 1 && page > 1) setPage(page - 1)
      else setRevision(value => value + 1)
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(null) }
  }
  return <main className="lm-wrap manage-page" data-no-translate>
    <a className="back-link" href={home}><ArrowLeft size={16} />{tr('Back to the journal', 'العودة إلى المدونة')}</a>
    <div className="page-heading"><div><span className="section-kicker">{tr('EDITORIAL STUDIO', 'استوديو التحرير')}</span><h1>{tr('Your stories, organised.', 'مقالاتك، بكل تنظيم.')}</h1><p>{tr('A home for every idea, from first draft to published guide.', 'مساحة لكل فكرة، من المسودة الأولى إلى الدليل المنشور.')}</p></div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="btn btn-outline" onClick={() => void exportArticles()} disabled={exporting}><Download size={17} />{exporting ? tr('Exporting…', 'جارٍ التصدير…') : tr('Export Excel', 'تصدير Excel')}</button>
        <a className="btn btn-primary" href={`${home}?view=new`}><Plus size={18} />{tr('Write an article', 'كتابة مقال')}</a>
      </div></div>
    <div className="stats-grid">{([
      ['total', tr('All articles', 'كل المقالات')], ['published', tr('Published', 'منشور')], ['drafts', tr('Drafts', 'مسودات')], ['scheduled', tr('Scheduled', 'مجدول')],
    ] as const).map(([key, label]) => <div className="panel stat-card" key={key}><span>{label}</span><strong>{stats?.[key] ?? '—'}</strong></div>)}</div>
    <div className="manage-filters"><div className="category-pills">{[['all', tr('All', 'الكل')], ['live', tr('Published', 'منشور')], ['draft', tr('Drafts', 'مسودات')], ['scheduled', tr('Scheduled', 'مجدول')]].map(([value, label]) =>
      <button key={value} className={status === value ? 'active' : ''} onClick={() => { setStatus(value); setPage(1) }}>{label}</button>)}</div>
      <div className="search-box"><Search size={18} /><input type="search" aria-label="Search your articles" placeholder={tr('Search your articles…', 'ابحث في مقالاتك…')} value={search} onChange={event => setSearch(event.target.value)} /></div></div>
    <div className="manage-taxonomy-filters">
      <TaxonomySelect compact label={tr('Filter by category', 'تصفية حسب التصنيف')} options={categories} selected={categorySlugs} onChange={values => { setCategorySlugs(values); setPage(1) }} keyOf={item => item.slug} placeholder={tr('All categories', 'كل التصنيفات')} />
      <TaxonomySelect compact label={tr('Filter by tag', 'تصفية حسب الوسم')} options={tags} selected={tagSlugs} onChange={values => { setTagSlugs(values); setPage(1) }} keyOf={item => item.slug} placeholder={tr('All tags', 'كل الوسوم')} />
      {(categorySlugs.length > 0 || tagSlugs.length > 0) && <button className="text-btn" onClick={() => { setCategorySlugs([]); setTagSlugs([]); setPage(1) }}><X size={14} /> {tr('Clear taxonomy filters', 'مسح تصفية التصنيفات')}</button>}
    </div>
    {(error || (!loading && result?.error)) && <ErrorNotice message={error || result?.error || ''} retry={() => { setError(''); setRevision(value => value + 1) }} />}
    {loading ? <Loading /> : <div className="manage-list">
      {data?.results.map(article => {
        const language = articleLanguage(article, lang)
        const scheduled = article.is_published && article.published_at && Date.parse(article.published_at) > now
        return <article className="manage-row" key={article.id}>
          {article.image && <a href={articleHref(article.slug)} className="manage-cover"><Cover article={article} language={language} /></a>}
          <div className="manage-copy"><a href={articleHref(article.slug)} dir="auto">{articleText(article, 'title', language) || article.title || article.title_ar}</a>
            <div><span className={`status-badge ${article.is_published ? 'live' : ''}`}>{scheduled ? tr('Scheduled', 'مجدول') : article.is_published ? tr('Published', 'منشور') : tr('Draft', 'مسودة')}</span>
              <span>{article.language === 'both' ? 'EN / ع' : article.language.toUpperCase()}</span><span>{dateLabel(article.updated_at, lang)}</span></div></div>
          <div className="row-actions">
            <button disabled={busy === article.id} aria-label={article.is_featured ? 'Remove featured' : 'Feature article'} aria-pressed={article.is_featured} className={article.is_featured ? 'starred' : ''} onClick={() => void mutate(article, 'feature')}><Star size={18} /></button>
            <a href={editHref(article.slug)} aria-label="Edit article"><Edit3 size={18} /></a>
            <button disabled={busy === article.id} aria-label="Delete article" onClick={() => setDeleting(article.id)}><Trash2 size={18} /></button>
          </div>
          {deleting === article.id && <div className="delete-confirm" role="alert">
            <span>{tr('Delete this article permanently?', 'حذف هذا المقال نهائياً؟')}</span>
            <button disabled={busy === article.id} className="btn btn-danger btn-small" onClick={() => void mutate(article, 'delete')}>{tr('Delete', 'حذف')}</button>
            <button className="text-btn" onClick={() => setDeleting(null)}>{tr('Cancel', 'إلغاء')}</button>
          </div>}
        </article>
      })}
      {!data?.results.length && <div className="empty-state"><Edit3 size={32} /><h3>{tr('Every story starts with an idea.', 'كل مقال يبدأ بفكرة.')}</h3><p>{tr('No articles in this view. Try another filter or write a new one.', 'لا توجد مقالات هنا. جرّب تصفية أخرى أو اكتب مقالاً جديداً.')}</p></div>}
    </div>}
    {data && <Pagination page={page} count={data.count} next={Boolean(data.next)} onPage={setPage} />}
  </main>
}

export default function App() {
  const { lang, setLanguage } = useI18n()
  const tr = (en: string, ar: string) => lang === 'ar' ? ar : translate(en, lang)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [categories, setCategories] = useState<Taxonomy[]>([])
  const [tags, setTags] = useState<Taxonomy[]>([])
  const [taxonomiesReady, setTaxonomiesReady] = useState(false)
  const [taxonomyError, setTaxonomyError] = useState('')
  const [article, setArticle] = useState<Article | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const view = params.get('view') || 'library'
  const editing = view === 'new' || params.get('edit') === '1'
  const canEdit = Boolean(user?.is_staff || user?.is_superuser)
  useEffect(() => {
    let active = true
    api<User>('/me/').then(result => { if (active) setUser(result) }).catch(() => {})
      .finally(() => { if (active) setAuthReady(true) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    let active = true
    Promise.all([allPages<Taxonomy>('/categories/'), allPages<Taxonomy>('/tags/')])
      .then(([categoryData, tagData]) => {
        if (active) { setCategories(categoryData); setTags(tagData); setTaxonomiesReady(true); setTaxonomyError('') }
      }).catch(err => { if (active) setTaxonomyError(errorMessage(err)) })
    return () => { active = false }
  }, [revision])
  useEffect(() => {
    if (!initialSlug || !authReady) return
    const controller = new AbortController()
    api<Article>(`/articles/${encodeURIComponent(initialSlug)}/`, { signal: controller.signal }).then(value => { setArticle(value); setError('') })
      .catch(err => { if (!controller.signal.aborted) setError(errorMessage(err)) })
    return () => controller.abort()
  }, [authReady, revision])
  let body
  if ((editing || view === 'manage') && !authReady) body = <Loading />
  else if ((editing || view === 'manage') && !canEdit) body = <div className="lm-wrap empty-state" data-no-translate><BookOpen size={38} /><h1>{tr('Your editorial workspace', 'مساحة التحرير الخاصة بك')}</h1><p>{tr('Sign in with an admin or manager account to write and manage articles.', 'سجّل الدخول بحساب مسؤول أو مدير لكتابة المقالات وإدارتها.')}</p><a className="btn btn-primary" href={`/admin/django/login/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}>{tr('Staff sign in', 'دخول الموظفين')}</a></div>
  else if (error) body = <div className="lm-wrap error-page"><ErrorNotice message={error} retry={() => setRevision(value => value + 1)} /><a href={home}>{tr('Back to articles', 'العودة إلى المقالات')}</a></div>
  else if (initialSlug && !article) body = <Loading />
  else if (editing) body = !taxonomiesReady
    ? taxonomyError ? <div className="lm-wrap error-page"><ErrorNotice message={taxonomyError} retry={() => setRevision(value => value + 1)} /></div> : <Loading />
    : <Suspense fallback={<Loading />}><ArticleEditor article={article || undefined} categories={categories} tags={tags} /></Suspense>
  else if (view === 'manage') body = <Manage categories={categories} tags={tags} />
  else if (article) body = <Reader article={article} canEdit={canEdit} />
  else body = <>{taxonomyError && <div className="lm-wrap"><ErrorNotice message={taxonomyError} retry={() => setRevision(value => value + 1)} /></div>}<Library categories={categories} tags={tags} /></>
  return <div className="lm-page blog-page" id="top">
    <SiteHeader current="articles" lang={lang} onLanguage={setLanguage} staff={canEdit} />
    <div id="main-content" className="blog-content">{body}</div>
    <SiteFooter lang={lang} />
  </div>
}
