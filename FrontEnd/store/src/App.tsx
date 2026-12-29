import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Modal from './components/Modal'
import { useI18n } from './lib/i18n'
import { SiteHeader, SiteFooter } from '../../shared/SiteChrome'
import { useAnchoredPopup } from '../../shared/useAnchoredPopup'
import { exportTableToExcel } from '../../shared/exportExcel'
import { getAccount, signOut } from '../../shared/account'
import { PasswordChangeForm } from '../../shared/PasswordChange'
import { currentLanguage, localized, translate, type Lang } from '../../shared/localizer'
import { api, apiList, apiPage, downloadFile, imageUrl, login, paths } from './lib/api'
import type {
  Cart, Customer, CustomerHistory, FacetCategory, Formation,
  Product, ProductHistory, Proforma, PublicWishlist, Role, Sale, Season, SeasonKit, Wishlist, WishlistItem,
} from './types'
import './App.css'

type StaffView = 'overview' | 'products' | 'pos' | 'sales' | 'deliveries' | 'customers' | 'proformas' | 'kits'
type CustomerView = 'shop' | 'cart' | 'wishlist' | 'orders' | 'account'
type AuthMode = 'login' | 'register'
type SaleLine = { product: Product; quantity: number; finalPrice: string; discountReason: string }

const homeHref = '/'
const POS_PREFILL_KEY = 'learnme:pos-prefill'
const emptyOrderFilters = { search: '', status: '', payment: '', fulfillment: '', from: '', to: '', sort: '-created_at' }

function sharedWishlistToken(): string | null {
  const match = window.location.pathname.match(/\/store\/wishlist\/([^/]+)\/?$/)
  return match ? decodeURIComponent(match[1]) : null
}

function productIdFromPath(): number | null {
  const match = window.location.pathname.match(/\/store\/product\/(\d+)\/?$/)
  return match ? Number(match[1]) : null
}

function shareUrl(path: string): string {
  return new URL(path, window.location.origin).href
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    return false
  }
}

const contacts = {
  phone: '0540 17 50 75',
  email: 'Learn.me.schooldz@gmail.com',
  telegram: 'https://t.me/learnmeschool',
  tiktok: 'https://www.tiktok.com/@learn_me_dz',
  instagram: 'https://www.instagram.com/learn_me_dz',
}

const staffNavigation: Array<{ id: StaffView; label: string; icon: string; group: string }> = [
  { id: 'overview', label: 'Overview', icon: '▦', group: 'WORKSPACE' },
  { id: 'pos', label: 'New sale', icon: '＋', group: 'SALES' },
  { id: 'sales', label: 'Sales journal', icon: '▤', group: 'SALES' },
  { id: 'deliveries', label: 'Deliveries', icon: '⌁', group: 'SALES' },
  { id: 'customers', label: 'Customers', icon: '◎', group: 'RELATIONSHIPS' },
  { id: 'proformas', label: 'Proforma quotes', icon: '▧', group: 'RELATIONSHIPS' },
  { id: 'products', label: 'Product catalogue', icon: '▣', group: 'CATALOGUE' },
  { id: 'kits', label: 'Formation kits', icon: '✳', group: 'CATALOGUE' },
]

function money(value: string | number | undefined | null): string {
  const amount = Number(value ?? 0)
  return `${new Intl.NumberFormat('fr-DZ', { maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0)} DA`
}

function dateLocale(): string {
  return currentLanguage() === 'ar' ? 'ar-DZ' : currentLanguage() === 'fr' ? 'fr-FR' : 'en-GB'
}

function dateLabel(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric' })
}

function dateTimeLabel(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(dateLocale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function getError(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function normalName(customer: Customer): string {
  return customer.customer_type === 'COMPANY' && customer.company_name
    ? customer.company_name
    : `${customer.first_name} ${customer.last_name}`.trim() || customer.username
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase() || 'LM'
}

function StatusPill({ value, label }: { value: string; label?: string }) {
  const normalized = value === 'DELIVERED' ? 'COMPLETED' : value
  const key = normalized.toLowerCase().replaceAll('_', '-')
  return <span className={`status-pill status-${key}`}>{label ?? normalized.replaceAll('_', ' ').toLowerCase()}</span>
}

const DELIVERY_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'DELIVERED', label: 'Completed' },
  { value: 'RETURNED', label: 'Returned' },
] as const

type DeliveryBucket = 'PENDING' | 'DELIVERED' | 'RETURNED'

function deliveryBucket(status: string | undefined | null): DeliveryBucket {
  if (status === 'DELIVERED') return 'DELIVERED'
  if (status === 'RETURNED') return 'RETURNED'
  return 'PENDING'
}

function deliveryStatusLabel(status: string | undefined | null): string {
  const bucket = deliveryBucket(status)
  return DELIVERY_STATUS_OPTIONS.find((item) => item.value === bucket)?.label ?? 'Pending'
}

function DeliveryStatusPill({ status }: { status?: string | null }) {
  const bucket = deliveryBucket(status)
  return <StatusPill value={bucket} label={deliveryStatusLabel(bucket)} />
}

function ProductVisual({ product }: { product: Product }) {
  const source = imageUrl(product.image)
  const name = localized(product, 'name', currentLanguage())
  if (source) {
    return <img className="product-visual-image" src={source} alt={name} loading="lazy" />
  }
  const glyph = (name.trim()[0] || 'L').toUpperCase()
  return (
    <div className="product-visual-placeholder" role="img" aria-label={name}>
      <span aria-hidden="true">{glyph}</span>
      <small>{product.reference}</small>
    </div>
  )
}

function storageLocation(product: Product, lang: Lang): string {
  const block = localized(product, 'block_name', lang)
  const subblock = localized(product, 'subblock_name', lang)
  const place = [block, subblock].filter(Boolean).join(' / ') || 'Unassigned'
  const shelf = Number(product.coordinate) > 0 ? ` · Shelf ${product.coordinate}` : ''
  return `${place}${shelf}`
}

function LocationChip({ product, lang }: { product: Product; lang: Lang }) {
  const block = localized(product, 'block_name', lang)
  const subblock = localized(product, 'subblock_name', lang)
  return (
    <span className="location-chip" title={`Storage location: ${storageLocation(product, lang)}`}>
      <span aria-hidden="true">⌖</span>
      <b>{block || 'Unassigned'}</b>
      {subblock && <><i>/</i><span>{subblock}</span></>}
      {Number(product.coordinate) > 0 && <><i>·</i><span>Shelf {product.coordinate}</span></>}
    </span>
  )
}

function Alert({ text, onClose }: { text: string; onClose?: () => void }) {
  if (!text) return null
  return <div className="notice-bar" role="alert"><span>i</span><p>{text}</p>{onClose && <button type="button" onClick={onClose} aria-label="Dismiss">×</button>}</div>
}

function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state"><h3>{title}</h3><p>{detail}</p>{action}</div>
}

function App() {
  const { lang, setLanguage } = useI18n()
  const wishlistToken = sharedWishlistToken()
  const [workspace, setWorkspace] = useState(() => new URLSearchParams(window.location.search).has('workspace'))
  const [role, setRole] = useState<Role>('guest')
  const [customerProfile, setCustomerProfile] = useState<Customer | null>(null)
  const [activeStaffView, setActiveStaffView] = useState<StaffView>('overview')
  const [activeCustomerView, setActiveCustomerView] = useState<CustomerView>('shop')
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [cart, setCart] = useState<Cart | null>(null)
  const [wishlists, setWishlists] = useState<Wishlist[]>([])
  const [activeWishlistId, setActiveWishlistId] = useState<number | null>(null)
  const [wishlistPicked, setWishlistPicked] = useState<number[] | null>(null)
  const [publicWishlistPicked, setPublicWishlistPicked] = useState<number[] | null>(null)
  const [publicWishlist, setPublicWishlist] = useState<PublicWishlist | null>(null)
  const [publicWishlistError, setPublicWishlistError] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [facetCategories, setFacetCategories] = useState<FacetCategory[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [customerSales, setCustomerSales] = useState<Sale[]>([])
  const [orderFilters, setOrderFilters] = useState(emptyOrderFilters)
  const [customerQuotes, setCustomerQuotes] = useState<Proforma[]>([])
  const [customerDocumentTab, setCustomerDocumentTab] = useState<'orders' | 'quotations'>(() => new URLSearchParams(window.location.search).get('documents') === 'quotations' ? 'quotations' : 'orders')
  const [documentRefresh, setDocumentRefresh] = useState(0)
  const [loadingOrders, setLoadingOrders] = useState(false)
  const [checkingOut, setCheckingOut] = useState(false)
  const checkoutPending = useRef(false)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [proformas, setProformas] = useState<Proforma[]>([])
  const [deliveries, setDeliveries] = useState<Sale[]>([])
  const [deliveryTracking, setDeliveryTracking] = useState<Sale[]>([])
  const [bestSellers, setBestSellers] = useState<Array<{ product_name: string; product_reference: string; units_sold: number; revenue: string | number }>>([])
  const [shopQuery, setShopQuery] = useState('')
  const [shopCategory, setShopCategory] = useState('')
  const [shopSubcategory, setShopSubcategory] = useState('')
  const [shopSort, setShopSort] = useState('name')
  const [shopMin, setShopMin] = useState('')
  const [shopMax, setShopMax] = useState('')
  const [inStockOnly, setInStockOnly] = useState(true)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [productEditor, setProductEditor] = useState<Product | null>(null)
  const [productFocus, setProductFocus] = useState<Product | null>(null)
  const [productDetailId, setProductDetailId] = useState<number | null>(productIdFromPath)
  const [productDetailLoading, setProductDetailLoading] = useState(false)
  const [productDetailError, setProductDetailError] = useState('')
  const [productDetailAttempt, setProductDetailAttempt] = useState(0)
  const productPushed = useRef(false)
  const posPrefillRef = useRef<Array<{ id: number; quantity: number }> | null>(null)
  const [newWishlistName, setNewWishlistName] = useState('')
  const [wishlistBusy, setWishlistBusy] = useState(false)
  const [publicWishlistLoading, setPublicWishlistLoading] = useState(Boolean(sharedWishlistToken()))
  const [productHistory, setProductHistory] = useState<ProductHistory | null>(null)
  const [historyTab, setHistoryTab] = useState<'movements' | 'sales' | 'prices'>('movements')
  const [historyAction, setHistoryAction] = useState('')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyDatePreset, setHistoryDatePreset] = useState<'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM'>('ALL')
  const [historyDateFrom, setHistoryDateFrom] = useState('')
  const [historyDateTo, setHistoryDateTo] = useState('')
  const [restockProduct, setRestockProduct] = useState<Product | null>(null)
  const [restockQty, setRestockQty] = useState('1')
  const [restockNote, setRestockNote] = useState('')
  const [restockSaving, setRestockSaving] = useState(false)
  const [restockError, setRestockError] = useState('')
  const [customerHistory, setCustomerHistory] = useState<{ customer: Customer; history: CustomerHistory } | null>(null)
  const [customerHistoryTab, setCustomerHistoryTab] = useState<'sales' | 'products'>('sales')
  const [customerHistoryQuery, setCustomerHistoryQuery] = useState('')
  const [customerHistoryStatus, setCustomerHistoryStatus] = useState('')
  const [customerHistoryDatePreset, setCustomerHistoryDatePreset] = useState<'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM'>('ALL')
  const [customerHistoryDateFrom, setCustomerHistoryDateFrom] = useState('')
  const [customerHistoryDateTo, setCustomerHistoryDateTo] = useState('')
  const [saleFocus, setSaleFocus] = useState<Sale | null>(null)
  const [deliveryFocus, setDeliveryFocus] = useState<Sale | null>(null)
  const [deliveryQuery, setDeliveryQuery] = useState('')
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('')
  const [deliveryProvider, setDeliveryProvider] = useState('')
  const [saleSearch, setSaleSearch] = useState('')
  const [saleProductRef, setSaleProductRef] = useState('')
  const [saleCustomer, setSaleCustomer] = useState('')
  const [saleStatus, setSaleStatus] = useState('')
  const [saleFulfillment, setSaleFulfillment] = useState('')
  const [salePayment, setSalePayment] = useState('')
  const [saleDatePreset, setSaleDatePreset] = useState<'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM'>('ALL')
  const [saleDateFrom, setSaleDateFrom] = useState('')
  const [saleDateTo, setSaleDateTo] = useState('')

  const [proformaQuery, setProformaQuery] = useState('')
  const [proformaValidity, setProformaValidity] = useState('')
  const [proformaDatePreset, setProformaDatePreset] = useState<'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM'>('ALL')
  const [proformaDateFrom, setProformaDateFrom] = useState('')
  const [proformaDateTo, setProformaDateTo] = useState('')
  const [exportingKey, setExportingKey] = useState('')
  const [customerSearch, setCustomerSearch] = useState('')
  const [posLines, setPosLines] = useState<SaleLine[]>([])
  const [posSearch, setPosSearch] = useState('')
  const [posCategory, setPosCategory] = useState('')
  const [posSubcategory, setPosSubcategory] = useState('')
  const [posCustomerId, setPosCustomerId] = useState('')
  const [posCustomerQuery, setPosCustomerQuery] = useState('')
  const [posCustomerOpen, setPosCustomerOpen] = useState(false)
  const posCustomerPopup = useAnchoredPopup({ open: posCustomerOpen, onClose: () => setPosCustomerOpen(false), minWidth: 280, preferredMaxHeight: 320 })
  const [posFulfillment, setPosFulfillment] = useState<'IN_STORE' | 'DELIVERY'>('IN_STORE')
  const [checkoutFulfillment, setCheckoutFulfillment] = useState<'IN_STORE' | 'DELIVERY'>('IN_STORE')
  const [posCash, setPosCash] = useState('')
  const [posShipping, setPosShipping] = useState('0')
  const [posDelivery, setPosDelivery] = useState({ recipient_name: '', phone: '', address_line: '', city: '', wilaya: '', provider: 'YALIDINE', tracking_number: '', estimated_delivery_date: '' })
  const [customerCreateOpen, setCustomerCreateOpen] = useState(false)
  const [proformaCreateOpen, setProformaCreateOpen] = useState(false)
  const [proformaCustomer, setProformaCustomer] = useState('')
  const [proformaLines, setProformaLines] = useState<SaleLine[]>([])
  const [formationList, setFormationList] = useState<Formation[]>([])
  const [selectedFormation, setSelectedFormation] = useState('')
  const [formationProducts, setFormationProducts] = useState<number[]>([])
  const [seasons, setSeasons] = useState<Season[]>([])
  const [selectedSeason, setSelectedSeason] = useState('')
  const [seasonKit, setSeasonKit] = useState<SeasonKit | null>(null)

  const refreshProducts = useCallback(async (query?: string, ordering = shopSort) => {
    const params = new URLSearchParams()
    const term = query ?? shopQuery
    if (term.trim()) params.set('search', term.trim())
    if (shopCategory) params.set('category', shopCategory)
    if (shopSubcategory) params.set('subcategory', shopSubcategory)
    if (shopMin) params.set('min_price', shopMin)
    if (shopMax) params.set('max_price', shopMax)
    if (inStockOnly) params.set('in_stock', 'true')
    if (ordering) params.set('ordering', ordering)
    const qs = params.toString()
    const page = await apiPage<Product>(`${paths.store('/products/')}${qs ? `?${qs}` : ''}`)
    setProducts(page.items)
  }, [inStockOnly, shopCategory, shopMax, shopMin, shopQuery, shopSort, shopSubcategory])

  const refreshCustomers = useCallback(async (search = customerSearch) => {
    const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''
    const result = await apiPage<Customer>(paths.store(`/customers/${query}`))
    setCustomers(result.items)
  }, [customerSearch])

  const refreshSales = useCallback(async (search = saleSearch) => {
    const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''
    setSales(await apiList<Sale>(paths.store(`/sales/${query}`)))
  }, [saleSearch])

  const refreshCart = useCallback(async () => {
    const result = await api<Cart>(paths.store('/cart/'))
    setCart(result)
  }, [])

  const refreshWishlists = useCallback(async () => {
    const result = await apiPage<Wishlist>(paths.store('/wishlist/'))
    setWishlists(result.items)
    setActiveWishlistId((current) => result.items.some((item) => item.id === current)
      ? current
      : result.items[0]?.id ?? null)
    return result.items
  }, [])

  const refreshCustomerContent = useCallback(async () => {
    const results = await Promise.allSettled([refreshProducts(), refreshCart(), refreshWishlists()])
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length) setError('Some customer information could not be refreshed. Please try again.')
  }, [refreshCart, refreshProducts, refreshWishlists])

  const refreshStaffWorkspace = useCallback(async () => {
    setRefreshing(true)
    setError('')
    const results = await Promise.allSettled([
      refreshProducts(), refreshSales(), refreshCustomers(),
      apiList<Proforma>(paths.store('/proformas/')),
      apiList<Sale>(paths.store('/sales/awaiting-delivery/')),
      apiList<{ product_name: string; product_reference: string; units_sold: number; revenue: string | number }>(paths.store('/sales/most-sold/')),
      api<{ categories: FacetCategory[] }>(paths.store('/products/facets/')),
      apiList<Sale>(paths.store('/sales/awaiting-delivery/?include_closed=1')),
    ])
    if (results[3].status === 'fulfilled') setProformas(results[3].value)
    if (results[4].status === 'fulfilled') setDeliveries(results[4].value)
    if (results[5].status === 'fulfilled') setBestSellers(results[5].value)
    if (results[6].status === 'fulfilled') {
      setFacetCategories(results[6].value.categories ?? [])
    }
    if (results[7].status === 'fulfilled') setDeliveryTracking(results[7].value)
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length) setError('Some dashboard data could not be loaded. Check your access and API availability.')
    setRefreshing(false)
  }, [refreshCustomers, refreshProducts, refreshSales])

  const detectRole = useCallback(async () => {
    const account = await getAccount().catch(() => null)
    if (!account?.authenticated) {
      setRole('guest')
      setCustomerProfile(null)
      setCart(null)
      // Visitors keep their wishlists through a guest cookie, so load them
      // instead of signing in first.
      await refreshWishlists().catch(() => {
        setWishlists([])
        setActiveWishlistId(null)
      })
      return
    }
    if (account.is_staff) {
      setRole('staff')
      setCustomerProfile(null)
      const prefillRaw = sessionStorage.getItem(POS_PREFILL_KEY)
      if (prefillRaw) {
        try {
          const prefill = JSON.parse(prefillRaw)
          if (Array.isArray(prefill) && prefill.length) {
            posPrefillRef.current = prefill
            setWorkspace(true)
            setActiveStaffView('pos')
          }
        } catch {
          /* Ignore malformed prefill payloads. */
        }
        sessionStorage.removeItem(POS_PREFILL_KEY)
      } else {
        setActiveStaffView('overview')
      }
      return
    }
    try {
      const profile = await api<Customer>(paths.store('/me/'))
      setRole('customer')
      setCustomerProfile(profile)
      const accountView = new URLSearchParams(window.location.search).get('account')
      setActiveCustomerView(accountView === 'cart' || accountView === 'account' || accountView === 'wishlist' ? accountView : accountView ? 'orders' : 'shop')
    } catch {
      setRole('guest')
      setCustomerProfile(null)
    }
  }, [refreshWishlists])

  useEffect(() => {
    void (async () => {
      setLoading(true)
      await detectRole()
      try {
        const [productPage, facetData, featured] = await Promise.all([
          apiPage<Product>(paths.store('/products/?in_stock=true&ordering=name')),
          api<{ categories: FacetCategory[] }>(paths.store('/products/facets/')),
          apiList<Product>(paths.store('/products/best-sellers/?limit=6')),
        ])
        setProducts(productPage.items)
        setFacetCategories(facetData.categories ?? [])
        setProducts((current) => current.length ? current : featured)
      } catch (loadError) {
        setError(getError(loadError))
      } finally {
        setLoading(false)
      }
    })()
  }, [detectRole])

  useEffect(() => {
    if (role === 'staff') void refreshStaffWorkspace()
    if (role === 'customer') void refreshCustomerContent()
  }, [role, refreshCustomerContent, refreshStaffWorkspace])

  useEffect(() => {
    if (role !== 'customer' || activeCustomerView !== 'orders') return
    let active = true
    setLoadingOrders(true)
    void Promise.allSettled([
      apiList<Sale>(paths.store('/sales/')),
      apiList<Proforma>(paths.store('/proformas/')),
    ]).then(([saleResult, quoteResult]) => {
      if (!active) return
      if (saleResult.status === 'fulfilled') setCustomerSales(saleResult.value)
      if (quoteResult.status === 'fulfilled') setCustomerQuotes(quoteResult.value)
      if (saleResult.status === 'rejected' || quoteResult.status === 'rejected') setError('Could not refresh your documents. Please try again.')
      setLoadingOrders(false)
    })
    return () => { active = false }
  }, [activeCustomerView, role, customerDocumentTab, documentRefresh])

  useEffect(() => {
    const refresh = () => setDocumentRefresh(value => value + 1)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  useEffect(() => {
    if (role !== 'staff' || activeStaffView !== 'kits') return
    void Promise.allSettled([
      apiList<Formation>(paths.formations('/catalog/')),
      apiList<Season>(paths.formations('/seasons/')),
    ]).then(([formationResult, seasonResult]) => {
      if (formationResult.status === 'fulfilled') {
        setFormationList(formationResult.value)
        if (!selectedFormation && formationResult.value[0]) setSelectedFormation(formationResult.value[0].slug)
      }
      if (seasonResult.status === 'fulfilled') {
        setSeasons(seasonResult.value)
        if (!selectedSeason && seasonResult.value[0]) setSelectedSeason(String(seasonResult.value[0].id))
      }
    })
  }, [activeStaffView, role, selectedFormation, selectedSeason])

  useEffect(() => {
    const formation = formationList.find((item) => item.slug === selectedFormation)
    setFormationProducts(formation?.required_products?.map((item) => item.id) ?? [])
  }, [formationList, selectedFormation])

  useEffect(() => {
    if (role !== 'staff' || activeStaffView !== 'kits' || !selectedSeason) return
    void api<SeasonKit>(paths.formations(`/seasons/${selectedSeason}/components/`))
      .then(setSeasonKit)
      .catch(() => setSeasonKit(null))
  }, [activeStaffView, role, selectedSeason])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!wishlistToken) return
    let active = true
    setPublicWishlistLoading(true)
    setPublicWishlistError('')
    api<PublicWishlist>(paths.store(`/public-wishlists/${wishlistToken}/`))
      .then((data) => { if (active) setPublicWishlist(data) })
      .catch((caught) => { if (active) setPublicWishlistError(getError(caught)) })
      .finally(() => { if (active) setPublicWishlistLoading(false) })
    return () => { active = false }
  }, [wishlistToken])

  useEffect(() => {
    setWishlistPicked(null)
  }, [activeWishlistId])

  useEffect(() => {
    setPublicWishlistPicked(null)
  }, [publicWishlist?.id])

  useEffect(() => {
    const prefill = posPrefillRef.current
    if (role !== 'staff' || !prefill?.length || !products.length) return
    const lines: SaleLine[] = []
    prefill.forEach((entry) => {
      const product = products.find((item) => item.id === entry.id)
      if (!product || product.quantity < 1) return
      lines.push({
        product,
        quantity: Math.max(1, Math.min(Number(entry.quantity) || 1, product.quantity)),
        finalPrice: String(product.price),
        discountReason: '',
      })
    })
    posPrefillRef.current = null
    if (lines.length) {
      setPosLines(lines)
      setWorkspace(true)
      setActiveStaffView('pos')
      setNotice(`${lines.length} wishlist product${lines.length === 1 ? '' : 's'} loaded into a new sale.`)
    } else {
      setError('None of the selected wishlist products are currently available in stock.')
    }
  }, [products, role])

  useEffect(() => {
    const handlePop = () => {
      setProductFocus(null)
      setProductDetailId(productIdFromPath())
    }
    window.addEventListener('popstate', handlePop)
    return () => window.removeEventListener('popstate', handlePop)
  }, [])

  useEffect(() => {
    if (!productDetailId) return
    let active = true
    setProductDetailLoading(true)
    setProductDetailError('')
    api<Product>(paths.store(`/products/${productDetailId}/`))
      .then((product) => { if (active) setProductFocus(product) })
      .catch((caught) => { if (active) setProductDetailError(getError(caught)) })
      .finally(() => { if (active) setProductDetailLoading(false) })
    return () => { active = false }
  }, [productDetailId, productDetailAttempt])

  function openProduct(product: Product) {
    setProductFocus(product)
    setProductDetailLoading(true)
    setProductDetailError('')
    setProductDetailId(product.id)
    const path = `/store/product/${product.id}/`
    if (window.location.pathname !== path) {
      window.history.pushState({ product: product.id }, '', path)
      productPushed.current = true
    }
  }

  function closeProduct() {
    if (productPushed.current) {
      window.history.back()
      return
    }
    if (window.location.pathname.startsWith('/store/product/')) {
      window.history.replaceState(null, '', '/store/')
    }
    setProductFocus(null)
    setProductDetailId(null)
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      setLoading(true)
      await login(String(form.get('username') || ''), String(form.get('password') || ''))
      await detectRole()
      setAuthOpen(false)
      setNotice('Welcome back. Your workspace is ready.')
    } catch (loginError) {
      setError(getError(loginError))
    } finally {
      setLoading(false)
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload: Record<string, string | boolean> = Object.fromEntries(Array.from(form.entries()).map(([key, value]) => [key, String(value)]))
    payload.is_minor = payload.is_minor === 'true'
    try {
      setLoading(true)
      await api('/api/register/', { method: 'POST', body: JSON.stringify(payload) })
      await login(String(payload.username), String(payload.password))
      await detectRole()
      setAuthOpen(false)
      setNotice('Your account has been created. You can now learn and shop.')
    } catch (registerError) {
      setError(getError(registerError))
    } finally {
      setLoading(false)
    }
  }

  async function handleLogout() {
    try { await signOut() } catch (caught) { setError(getError(caught)) }
  }

  async function resetShopFilters() {
    setShopQuery('')
    setShopCategory('')
    setShopSubcategory('')
    setShopMin('')
    setShopMax('')
    setInStockOnly(true)
    setShopSort('name')
    try {
      const page = await apiPage<Product>(paths.store('/products/?in_stock=true&ordering=name'))
      setProducts(page.items)
    } catch (resetError) {
      setError(getError(resetError))
    }
  }

  async function addToCart(product: Product, quantity = 1) {
    if (role !== 'customer') {
      setAuthMode('login')
      setAuthOpen(true)
      return
    }
    try {
      await api(paths.store('/cart/add-item/'), { method: 'POST', body: JSON.stringify({ product_id: product.id, quantity }) })
      await refreshCart()
      setNotice(`${localized(product, 'name', lang)} added to your cart.`)
    } catch (cartError) {
      setError(getError(cartError))
    }
  }

  async function toggleWishlist(product: Product) {
    try {
      let target = activeWishlist ?? wishlists[0]
      if (!target) {
        const lists = await refreshWishlists()
        target = lists.find((list) => list.id === activeWishlistId) ?? lists[0]
      }
      if (!target) {
        setError('Your wishlist is still loading. Please try again in a moment.')
        return
      }
      const existing = target.items.find((item) => item.product.id === product.id)
      if (existing) await removeWishlistItem(target.id, existing.id)
      else await addToWishlist(target.id, product)
    } catch (wishlistError) {
      setError(getError(wishlistError))
    }
  }

  async function createWishlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = newWishlistName.trim()
    if (!name) return
    setWishlistBusy(true)
    try {
      const created = await api<Wishlist>(paths.store('/wishlist/'), { method: 'POST', body: JSON.stringify({ name }) })
      setNewWishlistName('')
      await refreshWishlists()
      setActiveWishlistId(created.id)
      setNotice(`Wishlist “${created.name}” created.`)
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  async function addToWishlist(wishlistId: number, product: Product, quantity = 1) {
    setWishlistBusy(true)
    try {
      await api(paths.store(`/wishlist/${wishlistId}/items/`), {
        method: 'POST',
        body: JSON.stringify({ product_id: product.id, quantity }),
      })
      await refreshWishlists()
      setNotice(`${localized(product, 'name', lang)} saved to your wishlist.`)
    } finally {
      setWishlistBusy(false)
    }
  }

  async function updateWishlistItem(wishlistId: number, itemId: number, quantity: number) {
    if (quantity < 1) return
    setWishlistBusy(true)
    try {
      await api(paths.store(`/wishlist/${wishlistId}/items/${itemId}/`), {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      })
      await refreshWishlists()
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  async function removeWishlistItem(wishlistId: number, itemId: number) {
    setWishlistBusy(true)
    try {
      await api(paths.store(`/wishlist/${wishlistId}/items/${itemId}/`), { method: 'DELETE' })
      await refreshWishlists()
      setNotice('Product removed from the wishlist.')
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  async function renameWishlist(wishlist: Wishlist) {
    const name = window.prompt('Rename this wishlist', wishlist.name)
    if (!name || !name.trim() || name.trim() === wishlist.name) return
    setWishlistBusy(true)
    try {
      await api(paths.store(`/wishlist/${wishlist.id}/`), { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) })
      await refreshWishlists()
      setNotice('Wishlist renamed.')
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  async function deleteWishlist(wishlist: Wishlist) {
    if (!window.confirm(`Delete the wishlist “${wishlist.name}”? This cannot be undone.`)) return
    setWishlistBusy(true)
    try {
      await api(paths.store(`/wishlist/${wishlist.id}/`), { method: 'DELETE' })
      await refreshWishlists()
      setNotice('Wishlist deleted.')
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  async function shareWishlist(wishlist: Wishlist) {
    setWishlistBusy(true)
    try {
      const shared = await api<Wishlist>(paths.store(`/wishlist/${wishlist.id}/share/`), { method: 'POST' })
      const url = shared.share_url || shareUrl(`/store/wishlist/${shared.share_token}/`)
      const copied = await copyText(url)
      setWishlists((current) => current.map((item) => item.id === shared.id ? shared : item))
      setNotice(copied ? `Share link copied: ${url}` : `Share link ready: ${url}`)
    } catch (wishlistError) {
      setError(getError(wishlistError))
    } finally {
      setWishlistBusy(false)
    }
  }

  function copyProductLink(product: Product) {
    void (async () => {
      const copied = await copyText(shareUrl(`/store/product/${product.id}/`))
      setNotice(copied ? 'Product link copied. Share it with anyone.' : `Product link: ${shareUrl(`/store/product/${product.id}/`)}`)
    })()
  }

  async function removeCartItem(item: number) {
    try {
      await api(paths.store(`/cart-items/${item}/`), { method: 'DELETE' })
      await refreshCart()
    } catch (cartError) { setError(getError(cartError)) }
  }

  async function setCartQuantity(item: number, quantity: number) {
    try {
      if (quantity < 1) return removeCartItem(item)
      await api(paths.store(`/cart-items/${item}/`), { method: 'PATCH', body: JSON.stringify({ quantity }) })
      await refreshCart()
    } catch (cartError) { setError(getError(cartError)) }
  }

  async function saveProductPrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!productEditor) return
    const form = new FormData(event.currentTarget)
    try {
      await api(paths.store(`/products/${productEditor.id}/`), {
        method: 'PATCH',
        body: JSON.stringify({
          price: String(form.get('price')),
          purchase_price: String(form.get('purchase_price')),
          price_change_reason: String(form.get('price_change_reason') || ''),
        }),
      })
      setProductEditor(null)
      await refreshProducts()
      setNotice('Product pricing was updated and recorded in the price history.')
    } catch (saveError) { setError(getError(saveError)) }
  }

  async function openProductHistory(product: Product) {
    try {
      const history = await api<ProductHistory>(paths.store(`/products/${product.id}/history/`))
      setProductHistory(history)
      setHistoryTab('movements')
      setHistoryAction('')
      setHistoryQuery('')
      setHistoryDatePreset('ALL')
      setHistoryDateFrom('')
      setHistoryDateTo('')
    } catch (historyError) { setError(getError(historyError)) }
  }

  function openRestock(product: Product) {
    setRestockProduct(product)
    setRestockQty('1')
    setRestockNote('')
    setRestockError('')
  }

  async function submitRestock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!restockProduct) return
    const quantity = Number(restockQty)
    if (!Number.isInteger(quantity) || quantity < 1) { setRestockError('Enter a whole number (1 or more).'); return }
    setRestockSaving(true)
    setRestockError('')
    try {
      await api(paths.stock('/stock-updates/'), {
        method: 'POST',
        body: JSON.stringify({
          product_id: restockProduct.id,
          action_type: 'IN',
          quantity,
          note: restockNote.trim() || `Stock purchased / received (+${quantity})`,
        }),
      })
      setNotice(`Stock updated: +${quantity} added to ${localized(restockProduct, 'name', lang)}.`)
      const restockedId = restockProduct.id
      setRestockProduct(null)
      await refreshProducts()
      if (productHistory?.product?.id === restockedId) {
        const history = await api<ProductHistory>(paths.store(`/products/${restockedId}/history/`))
        setProductHistory(history)
      }
    } catch (err) {
      setRestockError(getError(err))
    } finally {
      setRestockSaving(false)
    }
  }

  async function openCustomerHistory(customer: Customer) {
    try {
      const history = await api<CustomerHistory>(paths.store(`/customers/${customer.id}/history/`))
      setCustomerHistory({ customer, history })
      setCustomerHistoryTab('sales')
      setCustomerHistoryQuery('')
      setCustomerHistoryStatus('')
      setCustomerHistoryDatePreset('ALL')
      setCustomerHistoryDateFrom('')
      setCustomerHistoryDateTo('')
    } catch (historyError) { setError(getError(historyError)) }
  }

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload = Object.fromEntries(form.entries())
    try {
      await api(paths.store('/customers/'), { method: 'POST', body: JSON.stringify(payload) })
      setCustomerCreateOpen(false)
      await refreshCustomers('')
      setCustomerSearch('')
      setNotice('Customer account created successfully.')
    } catch (createError) { setError(getError(createError)) }
  }

  function addPosLine(product: Product) {
    setPosLines((current) => {
      const existing = current.find((line) => line.product.id === product.id)
      if (existing) return current.map((line) => line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line)
      return [...current, { product, quantity: 1, finalPrice: String(product.price), discountReason: '' }]
    })
  }

  function updatePosLine(productId: number, update: Partial<SaleLine>) {
    setPosLines((current) => current.map((line) => line.product.id === productId ? { ...line, ...update } : line))
  }

  async function createSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!posLines.length) { setError('Add at least one product before creating the sale.'); return }
    const payload: Record<string, unknown> = {
      customer_id: posCustomerId ? Number(posCustomerId) : null,
      fulfillment_method: posFulfillment,
      items: posLines.map((line) => ({
        product_id: line.product.id,
        quantity: line.quantity,
        final_unit_price: line.finalPrice,
        discount_reason: line.discountReason,
      })),
      cash_received: posCash || '0',
      shipping_fee: posShipping || '0',
    }
    if (posFulfillment === 'DELIVERY') payload.delivery = posDelivery
    try {
      const sale = await api<Sale>(paths.store('/sales/'), { method: 'POST', body: JSON.stringify(payload) })
      setSaleFocus(sale)
      setPosLines([])
      setPosCash('')
      setPosCustomerId('')
      setPosFulfillment('IN_STORE')
      await Promise.all([refreshSales(), refreshProducts(), refreshCustomers(), refreshStaffWorkspace()])
      setNotice(`Sale ${sale.reference} created. Stock has been deducted from inventory.`)
    } catch (saleError) { setError(getError(saleError)) }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!saleFocus) return
    const form = new FormData(event.currentTarget)
    try {
      await api(paths.store('/payments/'), {
        method: 'POST',
        body: JSON.stringify({ sale_id: saleFocus.id, amount: String(form.get('amount')), note: String(form.get('note') || '') }),
      })
      const updated = await api<Sale>(paths.store(`/sales/${saleFocus.id}/`))
      setSaleFocus(updated)
      await refreshSales()
      setNotice('Cash payment recorded. The remaining balance has been updated.')
    } catch (paymentError) { setError(getError(paymentError)) }
  }

  async function returnSale(sale: Sale) {
    const reason = window.prompt(`Why is ${sale.reference} being returned?`, 'Customer returned the product')
    if (reason === null) return
    try {
      await api(paths.store(`/sales/${sale.id}/return/`), { method: 'POST', body: JSON.stringify({ reason }) })
      await Promise.all([refreshSales(), refreshProducts(), refreshStaffWorkspace()])
      setSaleFocus(null)
      setNotice('Return registered. The sale items have been restored to stock and the delivery was closed.')
    } catch (returnError) { setError(getError(returnError)) }
  }

  async function updateDelivery(sale: Sale, status: string) {
    if (!sale.delivery) return
    try {
      if (status === 'RETURNED') {
        const reason = window.prompt(`Why was delivery ${sale.reference} returned?`, 'Parcel returned to store')
        if (reason === null) return
        await api(paths.store(`/deliveries/${sale.delivery.id}/return/`), { method: 'POST', body: JSON.stringify({ reason }) })
        setNotice('Delivery marked returned. Stock has been restored automatically.')
      } else {
        await api(paths.store(`/deliveries/${sale.delivery.id}/`), { method: 'PATCH', body: JSON.stringify({ status }) })
        setNotice(status === 'DELIVERED' ? 'Delivery marked as completed.' : status === 'RETURNED' ? 'Delivery marked as returned.' : 'Delivery status updated.')
      }
      await Promise.all([refreshStaffWorkspace(), refreshSales(), refreshProducts()])
    } catch (deliveryError) { setError(getError(deliveryError)) }
  }

  async function downloadInvoice(sale: Sale) {
    try { await downloadFile(paths.store(`/sales/${sale.id}/invoice-pdf/`), `${sale.reference}.pdf`) }
    catch (downloadError) { setError(getError(downloadError)) }
  }

  async function createProforma(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!proformaLines.length) { setError('Add at least one product to the proforma.'); return }
    const form = new FormData(event.currentTarget)
    try {
      const quote = await api<Proforma>(paths.store('/proformas/'), {
        method: 'POST',
        body: JSON.stringify({
          customer_id: proformaCustomer ? Number(proformaCustomer) : undefined,
          note: String(form.get('note') || ''),
          items: proformaLines.map((line) => ({ product_id: line.product.id, quantity: line.quantity, final_unit_price: line.finalPrice })),
        }),
      })
      setProformaCreateOpen(false)
      setProformaLines([])
      setProformaCustomer('')
      setProformas(await apiList<Proforma>(paths.store('/proformas/')))
      setNotice(`Proforma ${quote.reference} created successfully.`)
      try { await downloadFile(paths.store(`/proformas/${quote.id}/pdf/`), `${quote.reference}.pdf`) } catch { /* quote remains available in the list */ }
    } catch (quoteError) { setError(getError(quoteError)) }
  }

  async function downloadProforma(quote: Proforma) {
    try { await downloadFile(paths.store(`/proformas/${quote.id}/pdf/`), `${quote.reference}.pdf`) }
    catch (downloadError) { setError(getError(downloadError)) }
  }

  async function saveFormationKit() {
    const selected = formationList.find((item) => item.slug === selectedFormation)
    if (!selected) return
    try {
      await api(paths.formations(`/catalog/${selected.slug}/`), {
        method: 'PATCH',
        body: JSON.stringify({ required_product_ids: formationProducts }),
      })
      const updated = await apiList<Formation>(paths.formations('/catalog/'))
      setFormationList(updated)
      setNotice(`Products linked to ${selected.title} have been saved.`)
    } catch (kitError) { setError(getError(kitError)) }
  }

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (checkoutPending.current) return
    const form = new FormData(event.currentTarget)
    const fulfillment = String(form.get('fulfillment_method') || 'IN_STORE')
    const delivery = {
      recipient_name: String(form.get('recipient_name') || ''),
      phone: String(form.get('phone') || ''),
      address_line: String(form.get('address_line') || ''),
      city: String(form.get('city') || ''),
      wilaya: String(form.get('wilaya') || ''),
      provider: String(form.get('provider') || 'YALIDINE'),
    }
    checkoutPending.current = true
    setCheckingOut(true)
    setError('')
    try {
      const sale = await api<Sale>(paths.store('/cart/checkout/'), {
        method: 'POST', body: JSON.stringify({ fulfillment_method: fulfillment, delivery: fulfillment === 'DELIVERY' ? delivery : undefined, customer_note: String(form.get('customer_note') || '') }),
      })
      setActiveCustomerView('orders')
      setCart(null)
      await Promise.all([refreshCart(), refreshProducts()])
      setNotice(fulfillment === 'IN_STORE'
        ? `Order ${sale.reference} submitted for collection from the store. Our team will contact you to arrange pickup and payment.`
        : `Order ${sale.reference} submitted. The Learn Me team will contact you to arrange payment and delivery.`)
    } catch (checkoutError) { setError(getError(checkoutError)) }
    finally { checkoutPending.current = false; setCheckingOut(false) }
  }

  async function createCustomerProforma() {
    if (!cart?.items.length) { setError('Your cart is empty. Add products before requesting a proforma.'); return }
    try {
      const quote = await api<Proforma>(paths.store('/proformas/'), {
        method: 'POST',
        body: JSON.stringify({ items: cart.items.map((item) => ({ product_id: item.product.id, quantity: item.quantity })) }),
      })
      await downloadFile(paths.store(`/proformas/${quote.id}/pdf/`), `${quote.reference}.pdf`)
      setNotice(`Proforma ${quote.reference} is ready to download.`)
    } catch (quoteError) { setError(getError(quoteError)) }
  }

  const activeSales = useMemo(() => sales.filter((sale) => sale.status !== 'CANCELLED' && sale.status !== 'RETURNED'), [sales])
  const staffRevenue = useMemo(() => activeSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0), [activeSales])
  const staffOutstanding = useMemo(() => activeSales.reduce((sum, sale) => sum + Number(sale.balance_due || 0), 0), [activeSales])
  const lowStock = useMemo(() => products.filter((product) => product.quantity <= 5).length, [products])
  const filteredSales = useMemo(() => sales.filter((sale) => {
    const q = saleSearch.trim().toLowerCase()
    const refQ = saleProductRef.trim().toLowerCase()
    if (q) {
      const hay = `${sale.reference} ${sale.customer_name} ${sale.items.map((item) => `${item.product_name} ${item.product_name_ar ?? ''} ${item.product_reference ?? ''}`).join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    if (refQ) {
      const refs = sale.items.map((item) => String(item.product_reference || '').toLowerCase()).join(' ')
      if (!refs.includes(refQ)) return false
    }
    if (saleCustomer) {
      const name = String(sale.customer_name || '').toLowerCase()
      if (name !== saleCustomer.toLowerCase()) return false
    }
    if (saleStatus) {
      if (saleStatus === 'PARTIALLY_PAID') { if (!(Number(sale.amount_paid) > 0 && Number(sale.balance_due) > 0)) return false }
      else if (saleStatus === 'PENDING_PAYMENT') { if (!(Number(sale.balance_due) > 0)) return false }
      else if (sale.status !== saleStatus) return false
    }
    if (saleFulfillment && sale.fulfillment_method !== saleFulfillment) return false
    if (salePayment === 'PAID' && Number(sale.balance_due) > 0) return false
    if (salePayment === 'UNPAID' && Number(sale.balance_due) <= 0) return false
    if (salePayment === 'PARTIAL' && !(Number(sale.amount_paid) > 0 && Number(sale.balance_due) > 0)) return false
    if (saleDatePreset !== 'ALL') {
      const created = new Date(sale.created_at)
      if (Number.isNaN(created.getTime())) return false
      const now = new Date()
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      if (saleDatePreset === 'TODAY') {
        if (created < startOfToday) return false
      } else if (saleDatePreset === 'LAST_7') {
        const from = new Date(startOfToday); from.setDate(from.getDate() - 6)
        if (created < from) return false
      } else if (saleDatePreset === 'LAST_30') {
        const from = new Date(startOfToday); from.setDate(from.getDate() - 29)
        if (created < from) return false
      } else if (saleDatePreset === 'CUSTOM') {
        if (saleDateFrom) {
          const from = new Date(`${saleDateFrom}T00:00:00`)
          if (created < from) return false
        }
        if (saleDateTo) {
          const to = new Date(`${saleDateTo}T23:59:59.999`)
          if (created > to) return false
        }
      }
    }
    return true
  }), [sales, saleSearch, saleProductRef, saleCustomer, saleStatus, saleFulfillment, salePayment, saleDatePreset, saleDateFrom, saleDateTo])
  const filteredCustomers = useMemo(() => customers.filter((customer) => !customerSearch.trim() || `${normalName(customer)} ${customer.username} ${customer.email} ${customer.phone}`.toLowerCase().includes(customerSearch.toLowerCase())), [customers, customerSearch])
  const cartSubtotal = cart?.items.reduce((sum, item) => sum + Number(item.line_total), 0) ?? 0
  const activeWishlist = wishlists.find((list) => list.id === activeWishlistId) ?? wishlists[0] ?? null
  const activeWishlistItems = activeWishlist?.items ?? []
  const savedProductIds = new Set(activeWishlistItems.map((item) => item.product.id))
  const totalWishlistItems = wishlists.reduce((sum, list) => sum + list.item_count, 0)
  const selectedShopCategory = facetCategories.find((category) => String(category.id) === shopCategory)
  const shopSubcategoryOptions = selectedShopCategory?.subcategories ?? []

  const posCategoryOptions = useMemo(() => {
    const map = new Map<number, string>()
    products.forEach((p) => { if (p.category) map.set(p.category, localized(p, 'category_name', lang) || `Category ${p.category}`) })
    return Array.from(map.entries()).map(([id, name]) => ({ id: String(id), name })).sort((a,b)=>a.name.localeCompare(b.name))
  }, [products, lang])
  const posSubcategoryOptions = useMemo(() => {
    const map = new Map<number, string>()
    products.forEach((p) => {
      if (!p.subcategory) return
      if (posCategory && String(p.category || '') !== posCategory) return
      map.set(p.subcategory, localized(p, 'subcategory_name', lang) || `Subcategory ${p.subcategory}`)
    })
    return Array.from(map.entries()).map(([id, name]) => ({ id: String(id), name })).sort((a,b)=>a.name.localeCompare(b.name))
  }, [products, lang, posCategory])
  const staffProducts = products.filter((product) => {
    const hay = `${product.name} ${product.name_ar ?? ''} ${product.reference} ${localized(product, 'block_name', lang)} ${localized(product, 'subblock_name', lang)}`.toLowerCase()
    if (posSearch.trim() && !hay.includes(posSearch.toLowerCase())) return false
    if (posCategory && String(product.category || '') !== posCategory) return false
    if (posSubcategory && String(product.subcategory || '') !== posSubcategory) return false
    return true
  })
  const staffPosTotal = posLines.reduce((sum, line) => sum + Number(line.finalPrice || 0) * line.quantity, 0) + (posFulfillment === 'DELIVERY' ? Number(posShipping || 0) : 0)
  const selectedPosCustomer = customers.find((c) => String(c.user) === String(posCustomerId)) || null
  const filteredPosCustomers = useMemo(() => {
    const q = posCustomerQuery.trim().toLowerCase()
    if (!q) return customers
    return customers.filter((customer) => `${normalName(customer)} ${customer.username} ${customer.email} ${customer.phone}`.toLowerCase().includes(q))
  }, [customers, posCustomerQuery])

  const wishlistAvailableItems = activeWishlistItems.filter((item) => item.product.quantity > 0)
  const wishlistSelectedIds = wishlistPicked ?? wishlistAvailableItems.map((item) => item.id)
  const publicWishlistItems = publicWishlist?.items ?? []
  const publicAvailableItems = publicWishlistItems.filter((item) => item.product.quantity > 0)
  const publicSelectedIds = publicWishlistPicked ?? publicAvailableItems.map((item) => item.id)

  function toggleWishlistPick(scope: 'customer' | 'public', itemId: number) {
    const available = scope === 'public' ? publicAvailableItems : wishlistAvailableItems
    const selected = scope === 'public' ? publicSelectedIds : wishlistSelectedIds
    const next = selected.includes(itemId)
      ? selected.filter((id) => id !== itemId)
      : [...selected, itemId]
    const valid = next.filter((id) => available.some((item) => item.id === id))
    if (scope === 'public') setPublicWishlistPicked(valid)
    else setWishlistPicked(valid)
  }

  function toggleAllWishlistPicks(scope: 'customer' | 'public') {
    const available = scope === 'public' ? publicAvailableItems : wishlistAvailableItems
    const selected = scope === 'public' ? publicSelectedIds : wishlistSelectedIds
    const allPicked = available.length > 0 && available.every((item) => selected.includes(item.id))
    const next = allPicked ? [] : available.map((item) => item.id)
    if (scope === 'public') setPublicWishlistPicked(next)
    else setWishlistPicked(next)
  }

  function startSaleFromWishlist(items: WishlistItem[]) {
    const available = items.filter((item) => item.product.quantity > 0)
    if (!available.length) {
      setError('None of the selected wishlist products are currently available in stock.')
      return
    }
    try {
      sessionStorage.setItem(POS_PREFILL_KEY, JSON.stringify(
        available.map((item) => ({ id: item.product.id, quantity: item.quantity })),
      ))
    } catch {
      setError('The sale could not be prepared in this browser. Please try again.')
      return
    }
    window.location.assign('/store/?workspace=1')
  }

  function goToStaffView(view: StaffView) {
    setActiveStaffView(view)
    setError('')
    if (view === 'products') void refreshProducts()
    if (view === 'sales') void refreshSales()
    if (view === 'customers') void refreshCustomers()
  }

  function ShopProductCard({ product, mode = 'shop' }: { product: Product; mode?: 'shop' | 'pos' }) {
    const saved = savedProductIds.has(product.id)
    const categoryLabel = localized(product, 'subcategory_name', lang) || localized(product, 'category_name', lang)
    return (
      <article className={`product-card ${!product.image ? 'product-text-card' : ''} ${mode === 'pos' ? 'product-card-pos' : ''}`}>
        <div className="product-card-visual">
          <a className="product-visual-button" href={`/store/product/${product.id}/`} onClick={(event) => { event.preventDefault(); openProduct(product) }} aria-label={`View ${localized(product, 'name', lang)}`}>
            <ProductVisual product={product} />
          </a>
          {product.quantity <= 0 && <span className="stock-ribbon">Out of stock</span>}
          {mode === 'shop' && (
            <div className="product-card-floating">
              <button type="button" className="product-icon-button" onClick={() => copyProductLink(product)} aria-label="Copy product link" title="Copy shareable link">🔗</button>
              {role !== 'staff' && (
                <button
                  className={`wishlist-toggle ${saved ? 'wishlist-saved' : ''}`}
                  type="button"
                  aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
                  onClick={() => void toggleWishlist(product)}
                >
                  {saved ? '♥' : '♡'}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="product-card-body">
          <div className="product-reference">{product.reference}</div>
          <h3><a className="product-title-button" href={`/store/product/${product.id}/`} onClick={(event) => { event.preventDefault(); openProduct(product) }}>{localized(product, 'name', lang)}</a></h3>
          {localized(product, 'summary', lang) && <p className="product-card-summary">{localized(product, 'summary', lang)}</p>}
          <div className="product-meta">
            <span>{categoryLabel || localized(product, 'subblock_name', lang) || localized(product, 'block_name', lang) || 'Electronics'}</span>
            <span className={product.quantity > 0 ? 'stock-available' : 'stock-empty'}>{product.quantity > 0 ? 'In stock' : 'Unavailable'}</span>
          </div>
          <div className="product-card-bottom">
            <strong>{money(product.price)}</strong>
            {mode === 'pos'
              ? <button className="small-add-button" type="button" disabled={product.quantity < 1} onClick={() => addPosLine(product)}>Add <span>＋</span></button>
              : <button className="small-add-button" type="button" disabled={product.quantity < 1} onClick={() => void addToCart(product)}>Add to cart <span>＋</span></button>}
          </div>
        </div>
      </article>
    )
  }

  function ShopGrid() {
    return (
      <>
        <section className="shop-intro lm-page-intro" data-no-translate>
          <div>
            <small>{lang === 'ar' ? 'Learn Me / المتجر' : translate('Learn Me / Store', lang)}</small>
            <h1>{lang === 'ar' ? 'إلكترونيات ومعدات المشاريع' : translate('Electronics & project supplies', lang)}</h1>
            <p>{lang === 'ar' ? 'مكونات ولوحات وحساسات ومعدات للتعلّم والعمل على مشاريعك.' : translate('Components, boards, sensors, and equipment for learning and building.', lang)}</p>
          </div>
        </section>
        <div className="shop-layout">
          <aside className="filter-panel">
            <div className="filter-heading"><h3>Filter products</h3><button type="button" onClick={() => void resetShopFilters()}>Reset</button></div>
            <label className="check-row"><input type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} /> Available products only</label>

            <label className="field-label">Product category
              <select value={shopCategory} onChange={(event) => { setShopCategory(event.target.value); setShopSubcategory('') }}>
                <option value="">All categories</option>
                {facetCategories.map((category) => <option key={category.id} value={category.id}>{localized(category, 'name', lang)}</option>)}
              </select>
            </label>
            <label className="field-label">Product subcategory
              <select value={shopSubcategory} onChange={(event) => setShopSubcategory(event.target.value)} disabled={!selectedShopCategory}>
                <option value="">All subcategories</option>
                {shopSubcategoryOptions.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{localized(subcategory, 'name', lang)}</option>)}
              </select>
            </label>

            <div className="field-label">Price range
              <div className="price-range-fields">
                <input type="number" min="0" value={shopMin} onChange={(event) => setShopMin(event.target.value)} placeholder="Min" />
                <input type="number" min="0" value={shopMax} onChange={(event) => setShopMax(event.target.value)} placeholder="Max" />
              </div>
            </div>
            <button className="button button-dark filter-apply" type="button" onClick={() => void refreshProducts()}>Apply filters <span>→</span></button>
            <div className="filter-note"><span>i</span><p>Payment is arranged directly with our team. No online payment is collected here.</p></div>
          </aside>
          <section className="catalogue-panel">
            <div className="catalogue-toolbar">
              <label className="search-box">
                <span>⌕</span>
                <input value={shopQuery} onChange={(event) => setShopQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void refreshProducts() }} placeholder="Search by product or reference..." />
                <button type="button" onClick={() => void refreshProducts()}>Search</button>
              </label>
              <select className="sort-select" value={shopSort} onChange={(event) => { setShopSort(event.target.value); void refreshProducts(undefined, event.target.value) }}>
                <option value="name">Name: A to Z</option>
                <option value="-price">Price: high to low</option>
                <option value="price">Price: low to high</option>
                <option value="-units_sold">Most popular</option>
              </select>
            </div>
            <div className="catalogue-caption"><span>{products.length} products displayed</span><span>Electronics · Accessories · Learning kits</span></div>
            {loading
              ? <div className="loading-state">Loading the catalogue…</div>
              : products.length
                ? <div className="product-grid">{products.map((product) => <ShopProductCard key={product.id} product={product} />)}</div>
                : <EmptyState title="No products found" detail="Try another search term or adjust your filters." />}
          </section>
        </div>
      </>
    )
  }

  function StaffOverview() {
    return (
      <>
        <div className="page-heading-row"><div><span className="page-kicker">YOUR STORE AT A GLANCE</span><h1>Good to see you.</h1><p>Here’s what is happening across the Learn Me store today.</p></div><button className="button button-primary" type="button" onClick={() => goToStaffView('pos')}>Create a sale <span>＋</span></button></div>
        <div className="metric-grid"><div className="metric-card metric-card-accent"><div className="metric-top"><span>Sales value</span><b>↗</b></div><strong>{money(staffRevenue)}</strong><small>Based on the current sales journal</small></div><div className="metric-card"><div className="metric-top"><span>Outstanding cash</span><b>◷</b></div><strong>{money(staffOutstanding)}</strong><small>Balances still to collect</small></div><div className="metric-card"><div className="metric-top"><span>Awaiting delivery</span><b>⌁</b></div><strong>{deliveries.length}</strong><small>Orders not yet completed</small></div><div className="metric-card"><div className="metric-top"><span>Low stock alerts</span><b>!</b></div><strong>{lowStock}</strong><small>Products with five units or less</small></div></div>
        <div className="dashboard-shortcuts"><a href="/stock/"><span>▦</span><div><strong>Stock workspace</strong><small>Quantities, blocks & locations</small></div><b>↗</b></a><a href="/courses/"><span>⌁</span><div><strong>Courses</strong><small>Seasons, students & enrolments</small></div><b>↗</b></a><a href="/management/"><span>✓</span><div><strong>Management</strong><small>Team tasks & reminders</small></div><b>↗</b></a></div>
        <div className="dashboard-grid"><section className="panel-card dashboard-sales"><div className="panel-title-row"><div><span className="panel-kicker">RECENT ACTIVITY</span><h2>Latest sales</h2></div><button className="text-button" type="button" onClick={() => goToStaffView('sales')}>View journal ↗</button></div>{sales.slice(0, 5).length ? <div className="compact-table-wrap"><table className="data-table"><thead><tr><th>Reference</th><th>Customer</th><th>Date</th><th>Total</th><th>Status</th></tr></thead><tbody>{sales.slice(0, 5).map((sale) => <tr key={sale.id} onClick={() => setSaleFocus(sale)}><td className="reference-cell">{sale.reference}</td><td>{sale.customer_name || 'Walk-in customer'}</td><td>{dateLabel(sale.created_at)}</td><td className="amount-cell">{money(sale.total)}</td><td><StatusPill value={sale.payment_status} /></td></tr>)}</tbody></table></div> : <EmptyState title="No sales yet" detail="Once you create your first sale, it will appear here." action={<button className="text-button" type="button" onClick={() => goToStaffView('pos')}>Create your first sale →</button>} />}</section>
          <section className="panel-card dashboard-best"><div className="panel-title-row"><div><span className="panel-kicker">WHAT CUSTOMERS LOVE</span><h2>Best sellers</h2></div><span className="mini-pill">TOP PRODUCTS</span></div>{bestSellers.length ? <div className="best-list">{bestSellers.slice(0, 5).map((item, index) => <div className="best-row" key={item.product_reference}><b className="best-rank">0{index + 1}</b><div><strong>{localized(item, 'product_name', lang)}</strong><small>{item.product_reference}</small></div><span>{item.units_sold} sold</span></div>)}</div> : <EmptyState title="No sales ranking yet" detail="Best sellers will be calculated after products are sold." />}</section>
          <section className="panel-card dashboard-delivery"><div className="panel-title-row"><div><span className="panel-kicker">FULFILMENT</span><h2>Delivery follow-up</h2></div><button className="text-button" type="button" onClick={() => goToStaffView('deliveries')}>Open deliveries ↗</button></div>{deliveries.slice(0, 3).length ? deliveries.slice(0, 3).map((sale) => <div className="delivery-preview-row" key={sale.id}><div><strong>{sale.reference}</strong><small>{sale.delivery?.recipient_name} · {sale.delivery?.wilaya}</small></div><DeliveryStatusPill status={sale.delivery?.status} /></div>) : <div className="soft-empty">All caught up. There are no pending deliveries.</div>}</section>
          <section className="quick-action-card"><div><span className="panel-kicker">QUICK ACTION</span><h2>Keep work moving.</h2><p>Start a sale, create a customer account, or prepare a quotation from one place.</p></div><div className="quick-actions"><button type="button" onClick={() => goToStaffView('pos')}>＋ New sale</button><button type="button" onClick={() => setCustomerCreateOpen(true)}>＋ Add customer</button><button type="button" onClick={() => { setProformaLines([]); setProformaCreateOpen(true) }}>＋ New proforma</button></div></section>
        </div>
      </>
    )
  }

  function StaffProducts() {
    if (productHistory) {
      const p = productHistory.product
      const inDateRange = (value: string) => {
        if (historyDatePreset === 'ALL') return true
        const d = new Date(value)
        if (Number.isNaN(d.getTime())) return false
        const now = new Date()
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        if (historyDatePreset === 'TODAY') return d >= start
        if (historyDatePreset === 'LAST_7') { const f = new Date(start); f.setDate(f.getDate() - 6); return d >= f }
        if (historyDatePreset === 'LAST_30') { const f = new Date(start); f.setDate(f.getDate() - 29); return d >= f }
        if (historyDatePreset === 'CUSTOM') {
          if (historyDateFrom && d < new Date(`${historyDateFrom}T00:00:00`)) return false
          if (historyDateTo && d > new Date(`${historyDateTo}T23:59:59.999`)) return false
          return true
        }
        return true
      }
      const q = historyQuery.trim().toLowerCase()
      const movements = productHistory.stock_movements.filter((m) => {
        if (historyAction && m.action_type !== historyAction) return false
        if (!inDateRange(m.update_date)) return false
        if (q) {
          const hay = `${m.action_type} ${m.note || ''} ${m.user || ''} ${m.quantity}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      const sales = productHistory.sales.filter((s) => {
        if (!inDateRange(s.created_at)) return false
        if (q) {
          const hay = `${s.reference} ${s.customer_name || ''} ${s.status}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      const prices = productHistory.price_history.filter((h) => {
        if (!inDateRange(h.changed_at)) return false
        if (q) {
          const hay = `${h.reason || ''} ${h.changed_by_name || ''} ${h.old_selling_price} ${h.new_selling_price}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      const hasFilters = !!(q || historyAction || historyDatePreset !== 'ALL' || historyDateFrom || historyDateTo)
      const reset = () => { setHistoryQuery(''); setHistoryAction(''); setHistoryDatePreset('ALL'); setHistoryDateFrom(''); setHistoryDateTo('') }
      return <>
        <div className="page-heading-row">
          <div><span className="page-kicker">PRODUCT HISTORY</span><h1>{localized(p, 'name', lang)}</h1><p>{p.reference} · Review stock movements, sales, and price changes.</p></div>
          <div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('product-history', () => exportTableToExcel(`learnme-product-${p.reference}-history.xlsx`, [
            {
              name: 'Stock movements',
              headers: ['Date', 'Action', 'Quantity', 'User', 'Note'],
              rows: movements.map((m) => [dateTimeLabel(m.update_date), m.action_type, m.quantity, m.user || '', m.note || '']),
            },
            {
              name: 'Sales',
              headers: ['Date', 'Reference', 'Customer', 'Status', 'Quantity', 'Unit price (DZD)', 'Line total (DZD)'],
              rows: sales.map((s) => [dateTimeLabel(s.created_at), s.reference, s.customer_name || 'Walk-in', s.status, s.quantity, Number(s.final_unit_price || 0), Number(s.line_total || 0)]),
            },
            {
              name: 'Price changes',
              headers: ['Date', 'Old price (DZD)', 'New price (DZD)', 'Reason', 'Changed by'],
              rows: prices.map((h) => [dateTimeLabel(h.changed_at), Number(h.old_selling_price || 0), Number(h.new_selling_price || 0), h.reason || '', h.changed_by_name || '']),
            },
          ]))}>{exportLabel('product-history')}</button><button className="button button-secondary" type="button" onClick={() => openRestock(p)}>+ Stock in</button><button className="button button-secondary" type="button" onClick={() => setProductHistory(null)}>← Back to products</button></div>
        </div>

        <section className="journal-summary-grid" aria-label="Product summary">
          <div className="journal-summary-card"><span className="journal-summary-label">Stock on hand</span><strong>{productHistory.summary.stock_on_hand}</strong><small>Current quantity</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Units sold</span><strong>{productHistory.summary.units_sold}</strong><small>{productHistory.summary.sale_count} sale(s)</small></div>
          <div className="journal-summary-card is-earned"><span className="journal-summary-label">Revenue</span><strong>{money(productHistory.summary.revenue)}</strong><small>Total product revenue</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Last sold</span><strong style={{fontSize:'16px'}}>{productHistory.summary.last_sold_at ? dateLabel(productHistory.summary.last_sold_at) : '—'}</strong><small>Most recent sale</small></div>
        </section>

        <section className="panel-card journal-filters">
          <div className="panel-title-row"><div><span className="panel-kicker">HISTORY FILTERS</span><h2>Filter movements</h2></div>{hasFilters && <button className="text-button" type="button" onClick={reset}>Reset filters</button>}</div>
          <div className="journal-filter-grid">
            <label className="field-label">Search<input value={historyQuery} onChange={(e) => setHistoryQuery(e.target.value)} placeholder="Note, user, reference..." /></label>
            <label className="field-label">Movement type<select value={historyAction} onChange={(e) => setHistoryAction(e.target.value)} disabled={historyTab !== 'movements'}><option value="">All types</option><option value="IN">Stock in</option><option value="OUT">Stock out</option><option value="ADJUSTMENT">Adjustment</option></select></label>
            <label className="field-label">Date range<select value={historyDatePreset} onChange={(e) => setHistoryDatePreset(e.target.value as any)}><option value="ALL">All time</option><option value="TODAY">Today</option><option value="LAST_7">Last 7 days</option><option value="LAST_30">Last 30 days</option><option value="CUSTOM">Custom range</option></select></label>
            {historyDatePreset === 'CUSTOM' && <label className="field-label">From<input type="date" value={historyDateFrom} onChange={(e) => setHistoryDateFrom(e.target.value)} /></label>}
            {historyDatePreset === 'CUSTOM' && <label className="field-label">To<input type="date" value={historyDateTo} onChange={(e) => setHistoryDateTo(e.target.value)} /></label>}
          </div>
        </section>

        <div className="history-tabs">
          <button type="button" className={`history-tab${historyTab === 'movements' ? ' active' : ''}`} onClick={() => setHistoryTab('movements')}>Stock movements <span>{movements.length}</span></button>
          <button type="button" className={`history-tab${historyTab === 'sales' ? ' active' : ''}`} onClick={() => setHistoryTab('sales')}>Sales <span>{sales.length}</span></button>
          <button type="button" className={`history-tab${historyTab === 'prices' ? ' active' : ''}`} onClick={() => setHistoryTab('prices')}>Price changes <span>{prices.length}</span></button>
        </div>

        <section className="panel-card table-panel">
          {historyTab === 'movements' && <>{movements.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Date</th><th>Type</th><th>Quantity</th><th>Note</th><th>User</th></tr></thead><tbody>{movements.map((m) => <tr key={m.id}><td>{dateLabel(m.update_date)}</td><td><span className={`movement-pill movement-${m.action_type.toLowerCase()}`}>{m.action_type === 'IN' ? 'Stock in' : m.action_type === 'OUT' ? 'Stock out' : 'Adjustment'}</span></td><td className="amount-cell">{m.action_type === 'OUT' ? `-${m.quantity}` : `+${m.quantity}`}</td><td>{m.note || '—'}</td><td>{m.user || '—'}</td></tr>)}</tbody></table></div> : <EmptyState title="No movements found" detail={hasFilters ? 'Try changing or resetting filters.' : 'No stock movements recorded for this product yet.'} />}</>}
          {historyTab === 'sales' && <>{sales.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Date</th><th>Reference</th><th>Customer</th><th>Qty</th><th>Unit price</th><th>Total</th><th>Status</th></tr></thead><tbody>{sales.map((s, i) => <tr key={`${s.sale_id}-${i}`}><td>{dateLabel(s.created_at)}</td><td className="reference-cell">{s.reference}</td><td>{s.customer_name || 'Walk-in'}</td><td>{s.quantity}</td><td>{money(s.final_unit_price)}</td><td className="amount-cell">{money(s.line_total)}</td><td><StatusPill value={s.status} /></td></tr>)}</tbody></table></div> : <EmptyState title="No sales found" detail={hasFilters ? 'Try changing or resetting filters.' : 'No sales recorded for this product yet.'} />}</>}
          {historyTab === 'prices' && <>{prices.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Date</th><th>Old price</th><th>New price</th><th>Reason</th><th>Changed by</th></tr></thead><tbody>{prices.map((h, i) => <tr key={`${h.changed_at}-${i}`}><td>{dateLabel(h.changed_at)}</td><td>{money(h.old_selling_price)}</td><td className="amount-cell">{money(h.new_selling_price)}</td><td>{h.reason || '—'}</td><td>{h.changed_by_name || '—'}</td></tr>)}</tbody></table></div> : <EmptyState title="No price changes found" detail={hasFilters ? 'Try changing or resetting filters.' : 'No price changes recorded for this product yet.'} />}</>}
        </section>
      </>
    }

    return <>
      <div className="page-heading-row"><div><span className="page-kicker">CATALOGUE & PRICE CONTROL</span><h1>Product catalogue</h1><p>Search products, review availability, update prices, restock purchases, and inspect product history.</p></div><div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('store-products', () => exportTableToExcel('learnme-store-products.xlsx',
        ['Reference', 'Product', 'Block', 'Sub-block', 'On hand', 'Cost price (DZD)', 'Selling price (DZD)', 'Stock retail value (DZD)'],
        products.map((product) => [product.reference, localized(product, 'name', lang), localized(product, 'block_name', lang) || '', localized(product, 'subblock_name', lang) || '', product.quantity, Number(product.purchase_price || 0), Number(product.price || 0), Number(product.price || 0) * product.quantity])))}>{exportLabel('store-products')}</button><a className="button button-secondary" href="/stock/">Manage stock & add products <span>↗</span></a></div></div>
      <label className="search-box wide-search"><span>⌕</span><input value={shopQuery} onChange={(event) => setShopQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void refreshProducts() }} placeholder="Find a product by name or reference..." /><button type="button" onClick={() => void refreshProducts()}>Search</button></label>
      <section className="panel-card table-panel"><div className="panel-title-row"><div><span className="panel-kicker">LIVE INVENTORY</span><h2>{products.length} products in this view</h2></div><span className="mini-pill">PRICE & HISTORY</span></div>{products.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Product</th><th>Reference</th><th>Location</th><th>On hand</th><th>Cost price</th><th>Selling price</th><th>Actions</th></tr></thead><tbody>{products.map((product) => <tr key={product.id}><td><div className="product-table-name"><ProductVisual product={product} /><strong>{localized(product, 'name', lang)}</strong></div></td><td>{product.reference}</td><td>{localized(product, 'block_name', lang) || '—'}{localized(product, 'subblock_name', lang) ? ` / ${localized(product, 'subblock_name', lang)}` : ''}</td><td><span className={product.quantity <= 5 ? 'quantity-low' : ''}>{product.quantity}</span></td><td>{money(product.purchase_price)}</td><td className="amount-cell">{money(product.price)}</td><td><div className="table-actions"><button type="button" className="primary" onClick={() => openRestock(product)}>+ Stock in</button><button type="button" onClick={() => setProductEditor(product)}>Edit price</button><button type="button" onClick={() => void openProductHistory(product)}>History</button></div></td></tr>)}</tbody></table></div> : <EmptyState title="No products match" detail="Try another search or add products from the Stock workspace." action={<a className="text-link" href="/stock/">Open stock management ↗</a>} />}</section>
      <div className="info-callout"><span>i</span><p>Use <strong>+ Stock in</strong> when you buy/receive products to increase quantity and record it in product history. Product creation and storage locations remain in the Stock app.</p></div>
    </>
  }

  function StaffPOS() {
    const basketQty = posLines.reduce((sum, line) => sum + line.quantity, 0)
    const basketSubtotal = posLines.reduce((sum, line) => sum + Number(line.finalPrice || 0) * line.quantity, 0)
    const cash = Number(posCash || 0)
    const change = cash - staffPosTotal

    return (
      <>
        <div className="page-heading-row pos-heading">
          <div><span className="page-kicker">POINT OF SALE</span><h1>Create a sale</h1><p>Build the basket, confirm the customer, and record the cash collected. Stock is deducted when you confirm.</p></div>
          <span className="mini-pill">CASH PAYMENTS ONLY</span>
        </div>
        <div className="pos-layout">
          <section className="panel-card pos-products">
            <div className="panel-title-row"><div><span className="panel-kicker">SELECT ITEMS</span><h2>Product catalogue</h2></div><span className="mini-pill">{staffProducts.length} FOUND</span></div>
            <div className="pos-filters">
              <label className="search-box pos-search"><span>⌕</span><input value={posSearch} onChange={(event) => setPosSearch(event.target.value)} placeholder="Search by name, reference, block..." /></label>
              <label className="field-label pos-filter-field"><span>Category</span><select value={posCategory} onChange={(event) => { setPosCategory(event.target.value); setPosSubcategory('') }}><option value="">All categories</option>{posCategoryOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label className="field-label pos-filter-field"><span>Subcategory</span><select value={posSubcategory} onChange={(event) => setPosSubcategory(event.target.value)} disabled={!posCategory}><option value="">All subcategories</option>{posSubcategoryOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            </div>
            <div className="pos-product-list">
              {staffProducts.slice(0, 60).map((product) => {
                const inBasket = posLines.find((line) => line.product.id === product.id)
                return (
                  <div className={`pos-product-row${inBasket ? ' in-basket' : ''}${product.quantity < 1 ? ' is-disabled' : ''}`} key={product.id}>
                    <button className="pos-product-main" type="button" disabled={product.quantity < 1} onClick={() => addPosLine(product)}>
                      <span className="pos-product-thumb"><ProductVisual product={product} /></span>
                      <span className="pos-product-info">
                        <strong>{localized(product, 'name', lang)}</strong>
                        <small className="pos-product-ref">{product.reference}</small>
                        <span className="pos-product-meta">
                          <LocationChip product={product} lang={lang} />
                          {product.category_name && <span className="pos-cat-pill">{localized(product, 'category_name', lang)}{product.subcategory_name ? ` / ${localized(product, 'subcategory_name', lang)}` : ''}</span>}
                        </span>
                      </span>
                      <span className="pos-product-side">
                        <b>{money(product.price)}</b>
                        <small className={product.quantity <= 5 ? 'pos-stock-low' : 'pos-stock-ok'}>{product.quantity < 1 ? 'Out of stock' : `${product.quantity} in stock`}</small>
                      </span>
                      <i aria-hidden="true">{inBasket ? `×${inBasket.quantity}` : '＋'}</i>
                    </button>
                    <a className="pos-product-view" href={`/store/product/${product.id}/`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>View details ↗</a>
                  </div>
                )
              })}
            </div>
            {!staffProducts.length && <div className="pos-empty">No products match these filters. Try another search or category.</div>}
          </section>

          <form className="panel-card pos-summary" onSubmit={(event) => void createSale(event)}>
            <div className="panel-title-row"><div><span className="panel-kicker">SALE DETAILS</span><h2>Order summary</h2></div><span className="cart-count">{basketQty} item{basketQty === 1 ? '' : 's'}</span></div>
            <div className="field-label pos-customer-picker">
              <span>Customer account</span>
              <div className="pos-customer-select">
                <button ref={posCustomerPopup.triggerRef} type="button" className="pos-customer-trigger" aria-expanded={posCustomerOpen} aria-haspopup="listbox" onClick={() => setPosCustomerOpen((v) => !v)}>
                  <span>{selectedPosCustomer ? `${normalName(selectedPosCustomer)} · ${selectedPosCustomer.phone || selectedPosCustomer.email || selectedPosCustomer.username}` : 'Walk-in customer'}</span>
                  <small>{posCustomerOpen ? '▲' : '▼'}</small>
                </button>
                {posCustomerOpen && createPortal(<div ref={posCustomerPopup.panelRef} className="pos-customer-menu" role="listbox" aria-label="Customer account" style={posCustomerPopup.panelStyle}>
                  <input autoFocus className="pos-customer-search" style={{ flexShrink: 0 }} value={posCustomerQuery} onChange={(event) => setPosCustomerQuery(event.target.value)} placeholder="Search customer name, phone, email..." />
                  <div className="pos-customer-options" style={posCustomerPopup.listStyle}>
                    <button type="button" className={`pos-customer-option${!posCustomerId ? ' selected' : ''}`} onClick={() => { setPosCustomerId(''); setPosCustomerQuery(''); setPosCustomerOpen(false) }}>Walk-in customer</button>
                    {filteredPosCustomers.map((customer) => <button type="button" key={customer.id} className={`pos-customer-option${String(posCustomerId) === String(customer.user) ? ' selected' : ''}`} onClick={() => { setPosCustomerId(String(customer.user)); setPosCustomerQuery(''); setPosCustomerOpen(false) }}>
                      <strong>{normalName(customer)}</strong>
                      <small>{customer.phone || customer.email || `@${customer.username}`}</small>
                    </button>)}
                    {!filteredPosCustomers.length && <div className="pos-customer-empty">No customers match “{posCustomerQuery}”.</div>}
                  </div>
                </div>, document.body)}
              </div>
              {posCustomerId && <button type="button" className="text-button pos-customer-clear" onClick={() => { setPosCustomerId(''); setPosCustomerQuery('') }}>Clear customer</button>}
            </div>
            <label className="field-label">Fulfilment<select value={posFulfillment} onChange={(event) => { const v = event.target.value as 'IN_STORE' | 'DELIVERY'; setPosFulfillment(v); if (v === 'IN_STORE') { setPosShipping('0'); setPosCash(''); } }}><option value="IN_STORE">Customer collects in store</option><option value="DELIVERY">Delivery</option></select></label>
            {posFulfillment === 'DELIVERY' && <div className="delivery-form-fields"><div className="form-two-col"><label className="field-label">Recipient<input required value={posDelivery.recipient_name} onChange={(event) => setPosDelivery({ ...posDelivery, recipient_name: event.target.value })} /></label><label className="field-label">Phone<input required value={posDelivery.phone} onChange={(event) => setPosDelivery({ ...posDelivery, phone: event.target.value })} /></label></div><label className="field-label">Address<input required value={posDelivery.address_line} onChange={(event) => setPosDelivery({ ...posDelivery, address_line: event.target.value })} /></label><div className="form-two-col"><label className="field-label">City<input required value={posDelivery.city} onChange={(event) => setPosDelivery({ ...posDelivery, city: event.target.value })} /></label><label className="field-label">Wilaya<input required value={posDelivery.wilaya} onChange={(event) => setPosDelivery({ ...posDelivery, wilaya: event.target.value })} /></label></div><div className="form-two-col"><label className="field-label">Carrier<select value={posDelivery.provider} onChange={(event) => setPosDelivery({ ...posDelivery, provider: event.target.value })}><option value="YALIDINE">Yalidine</option></select></label><label className="field-label">Tracking number<input value={posDelivery.tracking_number} onChange={(event) => setPosDelivery({ ...posDelivery, tracking_number: event.target.value })} /></label></div></div>}
            <div className="pos-basket-head"><span>Basket</span>{posLines.length > 0 && <button className="pos-clear" type="button" onClick={() => setPosLines([])}>Clear all</button>}</div>
            <div className="pos-line-list">
              {posLines.map((line, index) => (
                <div className="pos-line" key={line.product.id}>
                  <span className="pos-line-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="pos-line-body">
                    <div className="pos-line-top">
                      <div className="pos-line-name"><strong>{localized(line.product, 'name', lang)}</strong><small>{line.product.reference} · {money(line.product.price)} list price</small></div>
                      <strong className="pos-line-subtotal">{money(Number(line.finalPrice || 0) * line.quantity)}</strong>
                    </div>
                    <LocationChip product={line.product} lang={lang} />
                    <div className="pos-line-controls">
                      <label>Qty<input type="number" min="1" max={line.product.quantity} value={line.quantity} onChange={(event) => updatePosLine(line.product.id, { quantity: Math.max(1, Math.min(line.product.quantity, Number(event.target.value))) })} /></label>
                      <label>Unit price<input type="number" min="0" max={line.product.price} step="0.01" value={line.finalPrice} onChange={(event) => updatePosLine(line.product.id, { finalPrice: event.target.value })} /></label>
                      <button className="pos-line-remove" type="button" aria-label="Remove item" onClick={() => setPosLines((current) => current.filter((item) => item.product.id !== line.product.id))}>Remove</button>
                    </div>
                    {Number(line.finalPrice) < Number(line.product.price) && <input className="discount-reason-input" required={Number(line.finalPrice) < Number(line.product.price)} value={line.discountReason} onChange={(event) => updatePosLine(line.product.id, { discountReason: event.target.value })} placeholder="Discount reason (required)" />}
                  </div>
                </div>
              ))}
            </div>
            {!posLines.length && <div className="pos-empty">Choose products from the catalogue to start the basket.</div>}
            <div className="pos-totals">
              <div><span>Subtotal</span><strong>{money(basketSubtotal)}</strong></div>
              {posFulfillment === 'DELIVERY' && <div><span>Delivery fee</span><strong>{money(posShipping)}</strong></div>}
              <div className="pos-grand-total"><span>Total due</span><strong>{money(staffPosTotal)}</strong></div>
            </div>
            {posFulfillment === 'DELIVERY' ? <div className="pos-payment-fields">
              <label className="field-label">Delivery fee (DA)<input type="number" min="0" step="0.01" value={posShipping} onChange={(event) => setPosShipping(event.target.value)} /></label>
              <label className="field-label">Cash received now (DA)<input type="number" min="0" step="0.01" value={posCash} onChange={(event) => setPosCash(event.target.value)} placeholder="0.00" /></label>
            </div> : <p className="form-hint pos-direct-pay-note">Customer pays directly in store. No delivery fee or cash received entry is needed.</p>}
            {posFulfillment === 'DELIVERY' && cash > 0 && change >= 0 && <div className="pos-change-note"><span>Change to give</span><strong>{money(change)}</strong></div>}
            <button className="button button-primary full-button pos-confirm" type="submit" disabled={!posLines.length}>Confirm sale <span>→</span></button>
            <p className="form-hint">Stock is deducted when the sale is confirmed. {posFulfillment === 'DELIVERY' ? 'Any unpaid balance remains on the customer account.' : 'Collect payment directly from the customer in store.'}</p>
          </form>
        </div>
      </>
    )
  }

  async function runExport(key: string, action: () => Promise<unknown>) {
    if (exportingKey) return
    setExportingKey(key)
    setError('')
    try {
      await action()
      setNotice('Excel file downloaded.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not export Excel file.')
    } finally {
      setExportingKey('')
    }
  }
  const exportLabel = (key: string, label = 'Export Excel') => exportingKey === key ? 'Exporting…' : label

  function StaffSales() {
    const customerOptions = Array.from(new Set(sales.map((s) => (s.customer_name || 'Walk-in').trim()).filter(Boolean))).sort((a,b)=>a.localeCompare(b))
    const hasFilters = !!(saleSearch || saleProductRef || saleCustomer || saleStatus || saleFulfillment || salePayment || saleDatePreset !== 'ALL' || saleDateFrom || saleDateTo)
    const totals = filteredSales.reduce((acc, sale) => {
      acc.count += 1
      acc.total += Number(sale.total || 0)
      acc.paid += Number(sale.amount_paid || 0)
      acc.due += Number(sale.balance_due || 0)
      return acc
    }, { count: 0, total: 0, paid: 0, due: 0 })
    const resetFilters = () => { setSaleSearch(''); setSaleProductRef(''); setSaleCustomer(''); setSaleStatus(''); setSaleFulfillment(''); setSalePayment(''); setSaleDatePreset('ALL'); setSaleDateFrom(''); setSaleDateTo('') }
    return <>
      <div className="page-heading-row"><div><span className="page-kicker">SALES & CASH JOURNAL</span><h1>Sales journal</h1><p>Review every sale, download invoices, collect remaining balances, and register returns.</p></div><div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('sales-journal', () => exportTableToExcel('learnme-sales-journal.xlsx', [
        {
          name: 'Sales journal',
          headers: ['ID', 'Sale reference', 'Date', 'Customer', 'Phone', 'Fulfilment', 'Status', 'Payment status', 'Subtotal (DZD)', 'Discount (DZD)', 'Shipping (DZD)', 'Total (DZD)', 'Amount paid (DZD)', 'Balance due (DZD)'],
          rows: filteredSales.map((sale) => [sale.id, sale.reference, dateTimeLabel(sale.created_at), sale.customer_name || 'Walk-in', sale.customer_phone || '', sale.fulfillment_method === 'DELIVERY' ? 'Delivery' : 'In store', sale.status_display || sale.status, sale.payment_status_display || sale.payment_status, Number(sale.subtotal || 0), Number(sale.discount_total || 0), Number(sale.shipping_fee || 0), Number(sale.total || 0), Number(sale.amount_paid || 0), Number(sale.balance_due || 0)]),
        },
        {
          name: 'Sale items',
          headers: ['Sale reference', 'Date', 'Customer', 'Product reference', 'Product', 'Quantity', 'Unit price (DZD)', 'Final unit price (DZD)', 'Line total (DZD)', 'Discount reason'],
          rows: filteredSales.flatMap((sale) => sale.items.map((item) => [sale.reference, dateTimeLabel(sale.created_at), sale.customer_name || 'Walk-in', item.product_reference || '', item.product_name || '', item.quantity, Number(item.selling_price || 0), Number(item.final_unit_price || 0), Number(item.line_total || 0), item.discount_reason || ''])),
        },
        {
          name: 'Payments',
          headers: ['Sale reference', 'Customer', 'Received at', 'Amount (DZD)', 'Received by', 'Note'],
          rows: filteredSales.flatMap((sale) => (sale.payments || []).map((pm) => [sale.reference, sale.customer_name || 'Walk-in', dateTimeLabel(pm.received_at), Number(pm.amount || 0), pm.received_by_name || '', pm.note || ''])),
        },
      ]))}>{exportLabel('sales-journal')}</button><button className="button button-secondary" type="button" onClick={() => void refreshSales()}>Refresh</button></div></div>

      <section className="panel-card journal-filters">
        <div className="panel-title-row"><div><span className="panel-kicker">FILTERS</span><h2>Filter journal</h2></div>{hasFilters && <button className="text-button" type="button" onClick={resetFilters}>Reset filters</button>}</div>
        <div className="journal-filter-grid">
          <label className="field-label">Search<input value={saleSearch} onChange={(event) => setSaleSearch(event.target.value)} placeholder="Reference, customer, product..." /></label>
          <label className="field-label">Product reference<input value={saleProductRef} onChange={(event) => setSaleProductRef(event.target.value)} placeholder="e.g. SKU / reference" /></label>
          <label className="field-label">Customer<select value={saleCustomer} onChange={(event) => setSaleCustomer(event.target.value)}><option value="">All customers</option>{customerOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
          <label className="field-label">Date range<select value={saleDatePreset} onChange={(event) => setSaleDatePreset(event.target.value as 'ALL' | 'TODAY' | 'LAST_7' | 'LAST_30' | 'CUSTOM')}>
            <option value="ALL">All time</option>
            <option value="TODAY">Today</option>
            <option value="LAST_7">Last 7 days</option>
            <option value="LAST_30">Last 30 days</option>
            <option value="CUSTOM">Custom range</option>
          </select></label>
          {saleDatePreset === 'CUSTOM' && <label className="field-label">From<input type="date" value={saleDateFrom} onChange={(event) => setSaleDateFrom(event.target.value)} /></label>}
          {saleDatePreset === 'CUSTOM' && <label className="field-label">To<input type="date" value={saleDateTo} onChange={(event) => setSaleDateTo(event.target.value)} /></label>}
          <label className="field-label">Status<select value={saleStatus} onChange={(event) => setSaleStatus(event.target.value)}><option value="">All statuses</option><option value="CONFIRMED">Confirmed</option><option value="COMPLETED">Completed</option><option value="PARTIALLY_PAID">Partially paid</option><option value="PENDING_PAYMENT">Pending payment</option><option value="CANCELLED">Cancelled</option><option value="RETURNED">Returned</option></select></label>
          <label className="field-label">Fulfilment<select value={saleFulfillment} onChange={(event) => setSaleFulfillment(event.target.value)}><option value="">All</option><option value="IN_STORE">In store</option><option value="DELIVERY">Delivery</option></select></label>
          <label className="field-label">Payment<select value={salePayment} onChange={(event) => setSalePayment(event.target.value)}><option value="">All</option><option value="PAID">Paid</option><option value="PARTIAL">Partial</option><option value="UNPAID">Unpaid / balance due</option></select></label>
        </div>
      </section>

      <section className="journal-summary-grid" aria-label="Journal totals">
        <div className="journal-summary-card"><span className="journal-summary-label">Matching sales</span><strong>{totals.count}</strong><small>{hasFilters ? 'Current filter result' : 'All recorded sales'}</small></div>
        <div className="journal-summary-card"><span className="journal-summary-label">Sales total</span><strong>{money(totals.total)}</strong><small>Total value of matching sales</small></div>
        <div className="journal-summary-card is-earned"><span className="journal-summary-label">Collected / earned</span><strong>{money(totals.paid)}</strong><small>Cash collected for matching sales</small></div>
        <div className="journal-summary-card"><span className="journal-summary-label">Balance due</span><strong className={totals.due > 0 ? 'quantity-low' : ''}>{money(totals.due)}</strong><small>Remaining unpaid amount</small></div>
      </section>

      <section className="panel-card table-panel"><div className="panel-title-row"><div><span className="panel-kicker">ALL TRANSACTIONS</span><h2>{filteredSales.length} sale{filteredSales.length === 1 ? '' : 's'}</h2></div><span className="mini-pill">{hasFilters ? 'FILTERED' : 'CASH & OFFLINE'}</span></div>{filteredSales.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Sale reference</th><th>Customer</th><th>Date</th><th>Fulfilment</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filteredSales.map((sale) => <tr key={sale.id}><td className="reference-cell">{sale.reference}</td><td>{sale.customer_name || 'Walk-in'}</td><td>{dateLabel(sale.created_at)}</td><td>{sale.fulfillment_method === 'DELIVERY' ? 'Delivery' : 'In store'}</td><td className="amount-cell">{money(sale.total)}</td><td className={Number(sale.balance_due) > 0 ? 'quantity-low' : ''}>{money(sale.balance_due)}</td><td><StatusPill value={sale.status} /></td><td><div className="table-actions"><button type="button" onClick={() => setSaleFocus(sale)}>Details</button><button type="button" onClick={() => void downloadInvoice(sale)}>PDF</button></div></td></tr>)}</tbody></table></div> : <EmptyState title="No sales found" detail={hasFilters ? "Try changing or resetting the filters." : "No sales recorded yet."} />}</section>
    </>
  }

  function StaffDeliveries() {
    const deliveryStatuses = DELIVERY_STATUS_OPTIONS
    const statusLabel = (value: string | undefined | null) => deliveryStatusLabel(value)
    const focused = deliveryFocus
      ? (deliveryTracking.find((d) => d.id === deliveryFocus.id) ?? deliveries.find((d) => d.id === deliveryFocus.id) ?? deliveryFocus)
      : null
    const q = deliveryQuery.trim().toLowerCase()
    const filtered = deliveryTracking.filter((sale) => {
      const d = sale.delivery
      if (deliveryStatusFilter && deliveryBucket(d?.status) !== deliveryStatusFilter) return false
      if (deliveryProvider && (d?.provider || 'YALIDINE') !== deliveryProvider) return false
      if (q) {
        const hay = `${sale.reference} ${sale.customer_name || ''} ${d?.recipient_name || ''} ${d?.phone || ''} ${d?.address_line || ''} ${d?.city || ''} ${d?.wilaya || ''} ${d?.tracking_number || ''} ${sale.items.map((i:any)=>`${i.product_name||''} ${i.product_reference||''}`).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const hasFilters = !!(q || deliveryStatusFilter || deliveryProvider)

    if (focused) {
      const d = focused.delivery
      const currentBucket = deliveryBucket(d?.status)
      const statusOptions = deliveryStatuses
      return <>
        <div className="page-heading-row">
          <div><span className="page-kicker">DELIVERY DETAILS</span><h1>{focused.reference}</h1><p>{d?.recipient_name || focused.customer_name || 'Customer'} · {d?.phone || 'No phone'}</p></div>
          <div className="page-heading-actions"><button className="button button-secondary" type="button" onClick={() => setDeliveryFocus(null)}>← Back to deliveries</button></div>
        </div>

        <section className="journal-summary-grid" aria-label="Delivery summary">
          <div className="journal-summary-card"><span className="journal-summary-label">Status</span><strong style={{fontSize:'18px'}}>{statusLabel(currentBucket)}</strong><small>Current delivery status</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Order total</span><strong>{money(focused.total)}</strong><small>{focused.items.length} item(s)</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Carrier</span><strong style={{fontSize:'18px'}}>Yalidine</strong><small>Delivery provider</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Tracking</span><strong style={{fontSize:'16px'}}>{d?.tracking_number || 'Not assigned'}</strong><small>Tracking number</small></div>
        </section>

        <div className="delivery-detail-layout">
          <section className="panel-card">
            <div className="panel-title-row"><div><span className="panel-kicker">RECIPIENT & ADDRESS</span><h2>Delivery information</h2></div><DeliveryStatusPill status={d?.status} /></div>
            <div className="delivery-detail-grid">
              <div><small>Recipient</small><strong>{d?.recipient_name || '—'}</strong></div>
              <div><small>Phone</small><strong>{d?.phone || '—'}</strong></div>
              <div><small>Address</small><strong>{d?.address_line || '—'}</strong></div>
              <div><small>City / Wilaya</small><strong>{[d?.city, d?.wilaya].filter(Boolean).join(', ') || '—'}</strong></div>
              <div><small>Carrier</small><strong>Yalidine</strong></div>
              <div><small>Tracking number</small><strong>{d?.tracking_number || 'Not assigned'}</strong></div>
            </div>
          </section>

          <section className="panel-card">
            <div className="panel-title-row"><div><span className="panel-kicker">ACTIONS</span><h2>Update delivery</h2></div></div>
            <label className="field-label">Status<select value={currentBucket} onChange={(event) => void updateDelivery(focused, event.target.value)}>{statusOptions.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}</select></label>
            <div className="delivery-detail-actions">
              <button className="button button-secondary" type="button" onClick={() => void updateDelivery(focused, 'DELIVERED')}>Mark completed</button>
              <button className="return-button" type="button" onClick={() => void updateDelivery(focused, 'RETURNED')}>Mark as returned ↶</button>
            </div>
            <p className="form-hint">Mark <b>Completed</b> when the customer received the parcel. Mark <b>Returned</b> only when products are back in store (stock is restored automatically).</p>
          </section>
        </div>

        <section className="panel-card table-panel">
          <div className="panel-title-row"><div><span className="panel-kicker">ORDER ITEMS</span><h2>Items in this delivery</h2></div></div>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Product</th><th>Reference</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>{focused.items.map((item) => <tr key={item.id}><td><strong>{localized(item, 'product_name', lang) || item.product_name}</strong></td><td>{item.product_reference || '—'}</td><td>{item.quantity}</td><td>{money(item.final_unit_price)}</td><td className="amount-cell">{money(item.line_total)}</td></tr>)}</tbody></table></div>
        </section>
      </>
    }

    return <>
      <div className="page-heading-row"><div><span className="page-kicker">FULFILMENT CONTROL</span><h1>Delivery tracking</h1><p>Follow every parcel until it is delivered or returned. Returned parcels are added back to stock automatically.</p></div><div className="page-heading-actions"><span className="delivery-counter"><b>{deliveries.length}</b> awaiting closure</span><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('deliveries', () => exportTableToExcel('learnme-deliveries.xlsx',
        ['Sale reference', 'Recipient', 'Phone', 'Address', 'City', 'Wilaya', 'Carrier', 'Tracking', 'Estimated delivery', 'Order total (DZD)', 'Balance due (DZD)', 'Status'],
        filtered.map((sale) => {
          const d = sale.delivery
          return [sale.reference, d?.recipient_name || sale.customer_name || '', d?.phone || '', d?.address_line || '', d?.city || '', d?.wilaya || '', 'Yalidine', d?.tracking_number || '', d?.estimated_delivery_date || '', Number(sale.total || 0), Number(sale.balance_due || 0), statusLabel(d?.status)]
        }), 'Deliveries'))}>{exportLabel('deliveries')}</button></div></div>

      <section className="panel-card journal-filters">
        <div className="panel-title-row"><div><span className="panel-kicker">FILTERS</span><h2>Filter deliveries</h2></div>{hasFilters && <button className="text-button" type="button" onClick={() => { setDeliveryQuery(''); setDeliveryStatusFilter(''); setDeliveryProvider('') }}>Reset filters</button>}</div>
        <div className="journal-filter-grid">
          <label className="field-label">Search<input value={deliveryQuery} onChange={(e) => setDeliveryQuery(e.target.value)} placeholder="Reference, customer, recipient, address, tracking..." /></label>
          <label className="field-label">Status<select value={deliveryStatusFilter} onChange={(e) => setDeliveryStatusFilter(e.target.value)}><option value="">All statuses</option>{deliveryStatuses.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}</select></label>
          <label className="field-label">Carrier<select value={deliveryProvider} onChange={(e) => setDeliveryProvider(e.target.value)}><option value="">All carriers</option><option value="YALIDINE">Yalidine</option></select></label>
        </div>
      </section>

      <section className="panel-card table-panel">
        <div className="panel-title-row"><div><span className="panel-kicker">DELIVERIES</span><h2>{filtered.length} deliver{filtered.length === 1 ? 'y' : 'ies'}</h2></div><span className="mini-pill">{hasFilters ? 'FILTERED' : 'ALL DELIVERIES'}</span></div>
        {filtered.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Reference</th><th>Recipient</th><th>Phone</th><th>Address</th><th>Carrier</th><th>Tracking</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filtered.map((sale) => { const d = sale.delivery; return <tr key={sale.id} className="clickable-row" onClick={() => setDeliveryFocus(sale)}><td className="reference-cell">{sale.reference}</td><td><strong>{d?.recipient_name || sale.customer_name || '—'}</strong></td><td>{d?.phone || '—'}</td><td>{[d?.address_line, d?.city, d?.wilaya].filter(Boolean).join(', ') || '—'}</td><td>Yalidine</td><td>{d?.tracking_number || '—'}</td><td className="amount-cell">{money(sale.total)}</td><td><DeliveryStatusPill status={d?.status} /></td><td><div className="table-actions"><button type="button" onClick={(e) => { e.stopPropagation(); setDeliveryFocus(sale) }}>Open</button></div></td></tr> })}</tbody></table></div> : <EmptyState title={hasFilters ? "No deliveries match" : "No deliveries to track"} detail={hasFilters ? "Try changing or resetting filters." : "Delivery sales appear here and stay visible after completion or return."} />}
      </section>
    </>
  }

  function StaffCustomers() {
    if (customerHistory) {
      const c = customerHistory.customer
      const h = customerHistory.history
      const inDateRange = (value: string) => {
        if (customerHistoryDatePreset === 'ALL') return true
        const d = new Date(value)
        if (Number.isNaN(d.getTime())) return false
        const now = new Date()
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        if (customerHistoryDatePreset === 'TODAY') return d >= start
        if (customerHistoryDatePreset === 'LAST_7') { const f = new Date(start); f.setDate(f.getDate() - 6); return d >= f }
        if (customerHistoryDatePreset === 'LAST_30') { const f = new Date(start); f.setDate(f.getDate() - 29); return d >= f }
        if (customerHistoryDatePreset === 'CUSTOM') {
          if (customerHistoryDateFrom && d < new Date(`${customerHistoryDateFrom}T00:00:00`)) return false
          if (customerHistoryDateTo && d > new Date(`${customerHistoryDateTo}T23:59:59.999`)) return false
          return true
        }
        return true
      }
      const q = customerHistoryQuery.trim().toLowerCase()
      const salesRows = h.sales.filter((sale) => {
        if (customerHistoryStatus) {
          if (customerHistoryStatus === 'PARTIALLY_PAID') { if (!(Number(sale.amount_paid) > 0 && Number(sale.balance_due) > 0)) return false }
          else if (customerHistoryStatus === 'PENDING_PAYMENT') { if (!(Number(sale.balance_due) > 0)) return false }
          else if (sale.status !== customerHistoryStatus) return false
        }
        if (!inDateRange(sale.created_at)) return false
        if (q) {
          const hay = `${sale.reference} ${sale.status} ${sale.items.map((i:any)=>`${i.product_name||''} ${i.product_reference||''}`).join(' ')}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      const hasFilters = !!(q || customerHistoryStatus || customerHistoryDatePreset !== 'ALL' || customerHistoryDateFrom || customerHistoryDateTo)
      const reset = () => { setCustomerHistoryQuery(''); setCustomerHistoryStatus(''); setCustomerHistoryDatePreset('ALL'); setCustomerHistoryDateFrom(''); setCustomerHistoryDateTo('') }
      return <>
        <div className="page-heading-row">
          <div><span className="page-kicker">CUSTOMER HISTORY</span><h1>{normalName(c)}</h1><p>{c.email || 'No email'} · {c.phone || 'No phone'} · @{c.username}</p></div>
          <div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => {
            const totalsByProduct = new Map<string, { name: string; reference: string; units: number; spend: number }>()
            for (const sale of salesRows) {
              if (sale.status === 'CANCELLED') continue
              for (const item of sale.items) {
                const key = item.product_reference || item.product_name
                const entry = totalsByProduct.get(key) || { name: item.product_name, reference: item.product_reference || '', units: 0, spend: 0 }
                entry.units += Number(item.quantity || 0)
                entry.spend += Number(item.line_total || 0)
                totalsByProduct.set(key, entry)
              }
            }
            const topRows = [...totalsByProduct.values()].sort((a, b) => b.spend - a.spend).map((row) => [row.name, row.reference, row.units, row.spend])
            return void runExport('customer-history', () => exportTableToExcel(`learnme-customer-${c.username}-history.xlsx`, [
              {
                name: 'Purchase history',
                headers: ['Date', 'Reference', 'Status', 'Payment status', 'Total (DZD)', 'Paid (DZD)', 'Balance due (DZD)', 'Products'],
                rows: salesRows.map((sale) => [dateTimeLabel(sale.created_at), sale.reference, sale.status_display || sale.status, sale.payment_status_display || sale.payment_status, Number(sale.total || 0), Number(sale.amount_paid || 0), Number(sale.balance_due || 0), sale.items.map((i) => `${i.quantity}× ${i.product_name}`).join(', ')]),
              },
              { name: 'Top products', headers: ['Product', 'Reference', 'Units bought', 'Total spend (DZD)'], rows: topRows },
            ]))
          }}>{exportLabel('customer-history')}</button><button className="button button-secondary" type="button" onClick={() => setCustomerHistory(null)}>← Back to customers</button></div>
        </div>

        <section className="journal-summary-grid" aria-label="Customer summary">
          <div className="journal-summary-card"><span className="journal-summary-label">Purchases</span><strong>{h.summary.sale_count}</strong><small>{h.summary.active_count} active / {h.summary.returned_count} returned</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Total value</span><strong>{money(h.summary.total_value)}</strong><small>Total purchased value</small></div>
          <div className="journal-summary-card is-earned"><span className="journal-summary-label">Total paid</span><strong>{money(h.summary.total_paid)}</strong><small>Collected from customer</small></div>
          <div className="journal-summary-card"><span className="journal-summary-label">Outstanding</span><strong className={Number(h.summary.outstanding) > 0 ? 'quantity-low' : ''}>{money(h.summary.outstanding)}</strong><small>Balance due</small></div>
        </section>

        <section className="panel-card journal-filters">
          <div className="panel-title-row"><div><span className="panel-kicker">HISTORY FILTERS</span><h2>Filter purchases</h2></div>{hasFilters && <button className="text-button" type="button" onClick={reset}>Reset filters</button>}</div>
          <div className="journal-filter-grid">
            <label className="field-label">Search<input value={customerHistoryQuery} onChange={(e) => setCustomerHistoryQuery(e.target.value)} placeholder="Reference, product..." /></label>
            <label className="field-label">Status<select value={customerHistoryStatus} onChange={(e) => setCustomerHistoryStatus(e.target.value)}><option value="">All statuses</option><option value="COMPLETED">Completed</option><option value="PARTIALLY_PAID">Partially paid</option><option value="PENDING_PAYMENT">Pending payment</option><option value="CANCELLED">Cancelled</option><option value="RETURNED">Returned</option></select></label>
            <label className="field-label">Date range<select value={customerHistoryDatePreset} onChange={(e) => setCustomerHistoryDatePreset(e.target.value as any)}><option value="ALL">All time</option><option value="TODAY">Today</option><option value="LAST_7">Last 7 days</option><option value="LAST_30">Last 30 days</option><option value="CUSTOM">Custom range</option></select></label>
            {customerHistoryDatePreset === 'CUSTOM' && <label className="field-label">From<input type="date" value={customerHistoryDateFrom} onChange={(e) => setCustomerHistoryDateFrom(e.target.value)} /></label>}
            {customerHistoryDatePreset === 'CUSTOM' && <label className="field-label">To<input type="date" value={customerHistoryDateTo} onChange={(e) => setCustomerHistoryDateTo(e.target.value)} /></label>}
          </div>
        </section>

        <div className="history-tabs">
          <button type="button" className={`history-tab${customerHistoryTab === 'sales' ? ' active' : ''}`} onClick={() => setCustomerHistoryTab('sales')}>Purchase history <span>{salesRows.length}</span></button>
          <button type="button" className={`history-tab${customerHistoryTab === 'products' ? ' active' : ''}`} onClick={() => setCustomerHistoryTab('products')}>Top products <span>{h.top_products.length}</span></button>
        </div>

        <section className="panel-card table-panel">
          {customerHistoryTab === 'sales' && <>{salesRows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Date</th><th>Reference</th><th>Items</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>{salesRows.map((sale) => <tr key={sale.id}><td>{dateLabel(sale.created_at)}</td><td className="reference-cell">{sale.reference}</td><td>{sale.items.map((i:any)=>`${i.quantity}× ${localized(i,'product_name',lang) || i.product_name}`).join(', ')}</td><td className="amount-cell">{money(sale.total)}</td><td>{money(sale.amount_paid)}</td><td className={Number(sale.balance_due) > 0 ? 'quantity-low' : ''}>{money(sale.balance_due)}</td><td><StatusPill value={sale.status} /></td></tr>)}</tbody></table></div> : <EmptyState title="No purchases found" detail={hasFilters ? 'Try changing or resetting filters.' : 'No sales for this customer yet.'} />}</>}
          {customerHistoryTab === 'products' && <>{h.top_products.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Product</th><th>Reference</th><th>Units bought</th><th>Total spend</th></tr></thead><tbody>{h.top_products.map((p) => <tr key={p.product_reference}><td><strong>{localized(p as any, 'product_name', lang) || p.product_name}</strong></td><td>{p.product_reference}</td><td>{p.units}</td><td className="amount-cell">{money(p.spend)}</td></tr>)}</tbody></table></div> : <EmptyState title="No products" detail="No purchase product data yet." />}</>}
        </section>
      </>
    }

    return <>
      <div className="page-heading-row"><div><span className="page-kicker">CUSTOMER RELATIONSHIPS</span><h1>Customers</h1><p>Create customer accounts, review their purchase history, and understand what they buy.</p></div><div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('customers', () => exportTableToExcel('learnme-customers.xlsx',
        ['ID', 'Name', 'Type', 'Company', 'Email', 'Phone', 'Username', 'Created'],
        filteredCustomers.map((customer) => [customer.id, normalName(customer), customer.customer_type === 'COMPANY' ? 'Company' : 'Individual', customer.company_name || '', customer.email || '', customer.phone || '', customer.username, dateLabel(customer.created_at)])))}>{exportLabel('customers')}</button><button className="button button-primary" type="button" onClick={() => setCustomerCreateOpen(true)}>Add customer <span>＋</span></button></div></div>
      <label className="search-box wide-search"><span>⌕</span><input value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void refreshCustomers() }} placeholder="Search name, email, phone, or company..." /><button type="button" onClick={() => void refreshCustomers()}>Search</button></label>
      <section className="panel-card table-panel">
        <div className="panel-title-row"><div><span className="panel-kicker">CUSTOMER LIST</span><h2>{filteredCustomers.length} customer{filteredCustomers.length === 1 ? '' : 's'}</h2></div></div>
        {filteredCustomers.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Customer</th><th>Type</th><th>Email</th><th>Phone</th><th>Username</th><th>Actions</th></tr></thead><tbody>{filteredCustomers.map((customer) => <tr key={customer.id}><td><div className="customer-table-name"><span className="customer-avatar small">{initials(normalName(customer))}</span><strong>{normalName(customer)}</strong></div></td><td>{customer.customer_type === 'COMPANY' ? 'Company' : 'Individual'}</td><td>{customer.email || '—'}</td><td>{customer.phone || '—'}</td><td>@{customer.username}</td><td><div className="table-actions"><button type="button" onClick={() => void openCustomerHistory(customer)}>View history</button></div></td></tr>)}</tbody></table></div> : <EmptyState title="No customers found" detail="Create a customer account or change your search." />}
      </section>
    </>
  }

  function StaffProformas() {
    const inDateRange = (value: string) => {
      if (proformaDatePreset === 'ALL') return true
      const d = new Date(value)
      if (Number.isNaN(d.getTime())) return false
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      if (proformaDatePreset === 'TODAY') return d >= start
      if (proformaDatePreset === 'LAST_7') { const f = new Date(start); f.setDate(f.getDate() - 6); return d >= f }
      if (proformaDatePreset === 'LAST_30') { const f = new Date(start); f.setDate(f.getDate() - 29); return d >= f }
      if (proformaDatePreset === 'CUSTOM') {
        if (proformaDateFrom && d < new Date(`${proformaDateFrom}T00:00:00`)) return false
        if (proformaDateTo && d > new Date(`${proformaDateTo}T23:59:59.999`)) return false
        return true
      }
      return true
    }
    const q = proformaQuery.trim().toLowerCase()
    const rows = proformas.filter((quote) => {
      if (proformaValidity && quote.status !== proformaValidity) return false
      if (!inDateRange(quote.created_at)) return false
      if (q) {
        const hay = `${quote.reference} ${quote.customer_name || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const hasFilters = !!(q || proformaValidity || proformaDatePreset !== 'ALL' || proformaDateFrom || proformaDateTo)
    const total = rows.reduce((sum, quote) => sum + Number(quote.total || 0), 0)
    const reset = () => { setProformaQuery(''); setProformaValidity(''); setProformaDatePreset('ALL'); setProformaDateFrom(''); setProformaDateTo('') }

    return <>
      <div className="page-heading-row"><div><span className="page-kicker">QUOTATIONS & PROFORMA</span><h1>Proforma documents</h1><p>Prepare a quotation for a customer, agree the product prices, and download it as a PDF.</p></div><div className="page-heading-actions"><button className="button button-secondary" type="button" disabled={!!exportingKey} onClick={() => void runExport('proformas', () => exportTableToExcel('learnme-proformas.xlsx', [
        {
          name: 'Proformas',
          headers: ['Reference', 'Customer', 'Created', 'Amount (DZD)', 'Validity', 'Line items'],
          rows: rows.map((quote) => [quote.reference, quote.customer_name || '', dateTimeLabel(quote.created_at), Number(quote.total || 0), quote.status === 'VALID' ? 'Valid' : 'Invalid', quote.items.length]),
        },
        {
          name: 'Proforma items',
          headers: ['Proforma reference', 'Customer', 'Product reference', 'Product', 'Quantity', 'Quoted unit price (DZD)', 'Current unit price (DZD)', 'Line total (DZD)', 'Price changed'],
          rows: rows.flatMap((quote) => quote.items.map((item) => [quote.reference, quote.customer_name || '', item.product_reference || '', item.product_name || '', item.quantity, Number(item.final_unit_price || 0), Number(item.current_unit_price || 0), Number(item.line_total || 0), item.price_changed ? 'Yes' : 'No'])),
        },
      ]))}>{exportLabel('proformas')}</button><button className="button button-primary" type="button" onClick={() => { setProformaLines([]); setProformaCreateOpen(true) }}>Create proforma <span>＋</span></button></div></div>

      <section className="journal-summary-grid" aria-label="Proforma summary">
        <div className="journal-summary-card"><span className="journal-summary-label">Quotations</span><strong>{rows.length}</strong><small>{hasFilters ? `Filtered from ${proformas.length}` : 'All proforma documents'}</small></div>
        <div className="journal-summary-card"><span className="journal-summary-label">Total value</span><strong>{money(total)}</strong><small>Value of listed quotations</small></div>
        <div className="journal-summary-card is-earned"><span className="journal-summary-label">Valid</span><strong>{rows.filter((r) => r.status === 'VALID').length}</strong><small>Prices still match</small></div>
        <div className="journal-summary-card"><span className="journal-summary-label">Invalid</span><strong className={rows.some((r) => r.status === 'INVALID') ? 'quantity-low' : ''}>{rows.filter((r) => r.status === 'INVALID').length}</strong><small>Need price review</small></div>
      </section>

      <section className="panel-card journal-filters">
        <div className="panel-title-row"><div><span className="panel-kicker">FILTERS</span><h2>Filter proformas</h2></div>{hasFilters && <button className="text-button" type="button" onClick={reset}>Reset filters</button>}</div>
        <div className="journal-filter-grid">
          <label className="field-label">Search<input value={proformaQuery} onChange={(e) => setProformaQuery(e.target.value)} placeholder="Reference, customer..." /></label>
          <label className="field-label">Validity<select value={proformaValidity} onChange={(e) => setProformaValidity(e.target.value)}><option value="">All</option><option value="VALID">Valid</option><option value="INVALID">Invalid (price changed)</option></select></label>
          <label className="field-label">Date range<select value={proformaDatePreset} onChange={(e) => setProformaDatePreset(e.target.value as any)}><option value="ALL">All time</option><option value="TODAY">Today</option><option value="LAST_7">Last 7 days</option><option value="LAST_30">Last 30 days</option><option value="CUSTOM">Custom range</option></select></label>
          {proformaDatePreset === 'CUSTOM' && <label className="field-label">From<input type="date" value={proformaDateFrom} onChange={(e) => setProformaDateFrom(e.target.value)} /></label>}
          {proformaDatePreset === 'CUSTOM' && <label className="field-label">To<input type="date" value={proformaDateTo} onChange={(e) => setProformaDateTo(e.target.value)} /></label>}
        </div>
      </section>

      <section className="panel-card table-panel">
        <div className="panel-title-row"><div><span className="panel-kicker">DOCUMENT REGISTER</span><h2>{rows.length} quotation{rows.length === 1 ? '' : 's'}</h2></div><span className="mini-pill">{hasFilters ? 'FILTERED' : 'PDF READY'}</span></div>
        <p className="quotation-help">Valid while all product prices match the prices saved in the quotation.</p>
        {rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Reference</th><th>Customer</th><th>Created</th><th>Amount</th><th>Validity</th><th>Document</th></tr></thead><tbody>{rows.map(quote => <tr key={quote.id}><td className="reference-cell">{quote.reference}</td><td>{quote.customer_name || '—'}</td><td>{dateLabel(quote.created_at)}</td><td className="amount-cell">{money(quote.total)}</td><td><StatusPill value={quote.status} /></td><td><div className="invoice-actions"><a className="table-text-action" href={quote.document_url} target="_blank" rel="noopener noreferrer">View ↗</a><button className="table-text-action" type="button" onClick={() => void downloadProforma(quote)}>Download ↓</button></div></td></tr>)}</tbody></table></div> : <EmptyState title={hasFilters ? "No proformas match" : "No proforma documents"} detail={hasFilters ? "Try changing or resetting the filters." : "Create a quotation for a customer. It will be saved here for future reference."} />}
      </section>
    </>
  }

  function StaffKits() {
    const selected = formationList.find((formation) => formation.slug === selectedFormation)
    return <><div className="page-heading-row"><div><span className="page-kicker">SCHOOL × STORE CONNECTION</span><h1>Course kits</h1><p>Link store products to practical courses and check the material availability for each season.</p></div><a className="button button-secondary" href="/courses/">Open courses workspace ↗</a></div><div className="kits-layout"><section className="panel-card kit-editor"><div className="panel-title-row"><div><span className="panel-kicker">PRODUCT REQUIREMENTS</span><h2>Products for a formation</h2></div><span className="mini-pill">SHARED CATALOGUE</span></div><label className="field-label">Choose a course<select value={selectedFormation} onChange={(event) => setSelectedFormation(event.target.value)}><option value="">Select course</option>{formationList.map((formation) => <option key={formation.id} value={formation.slug}>{localized(formation, 'title', lang)}</option>)}</select></label>{selected ? <><div className="formation-selection-summary"><strong>{localized(selected, 'title', lang)}</strong><small>{selected.is_published ? 'Published course' : 'Draft course'} · {formationProducts.length} linked products</small></div><div className="kit-product-list">{products.map((product) => <label className="kit-product-row" key={product.id}><input type="checkbox" checked={formationProducts.includes(product.id)} onChange={(event) => setFormationProducts((current) => event.target.checked ? [...current, product.id] : current.filter((id) => id !== product.id))} /><ProductVisual product={product} /><span><strong>{localized(product, 'name', lang)}</strong><small>{product.reference} · {product.quantity} in stock</small></span><b>{money(product.price)}</b></label>)}</div><button className="button button-primary full-button" type="button" onClick={() => void saveFormationKit()}>Save course products <span>✓</span></button></> : <EmptyState title="Choose a course" detail="Select a course above to link its required products." />}</section><section className="panel-card season-kit-panel"><div className="panel-title-row"><div><span className="panel-kicker">SEASON PREPARATION</span><h2>Material availability</h2></div><span className="mini-pill">LIVE STOCK CHECK</span></div><label className="field-label">Choose a season<select value={selectedSeason} onChange={(event) => setSelectedSeason(event.target.value)}><option value="">Select season</option>{seasons.map((season) => <option key={season.id} value={season.id}>{localized(season, 'name', lang)} · {localized(season, 'target_title', lang)}</option>)}</select></label>{seasonKit ? <><div className="season-kit-summary"><strong>{localized(seasonKit, 'season_name', lang)}</strong><small>{seasonKit.confirmed_students} confirmed learners · {localized(seasonKit, 'target_title', lang)}</small></div>{seasonKit.components.length ? <div className="season-components">{seasonKit.components.map((component) => <div className="season-component" key={component.product_id}><span className={`availability-dot ${component.is_available ? 'available' : 'missing'}`} /><div><strong>{localized(component, 'product_name', lang)}</strong><small>{component.quantity_per_student} per learner · need {component.required_total}</small></div><b>{component.available_quantity} available</b></div>)}</div> : <EmptyState title="No component list configured" detail="The selected season has no saved component rows yet." />}</> : <EmptyState title="Select a season" detail="The material check compares required quantities with current stock." />}</section></div><div className="info-callout"><span>i</span><p>Product links are saved through the backend’s existing <code>required_product_ids</code> field. Season preparation reads the separate component list returned by the existing season API; the current backend does not expose write operations for per-student quantities or optional-item notes in this workflow.</p></div></>
  }

  function CustomerShop() {
    return <>{ShopGrid()}</>
  }

  function CustomerCart() {
    return <>
      <div className="page-heading-row"><div><span className="page-kicker">YOUR SELECTION</span><h1>Shopping cart</h1><p>Review quantities and submit your order request. Payment is arranged offline with our team.</p></div><button className="button button-secondary" type="button" onClick={() => setActiveCustomerView('shop')}>Continue shopping <span>↗</span></button></div>
      <div className="cart-layout">
        <section className="panel-card cart-items-panel">
          <div className="panel-title-row"><div><span className="panel-kicker">CART ITEMS</span><h2>{cart?.item_count ?? 0} products</h2></div></div>
          {cart?.items?.length ? cart.items.map(item => <div className="cart-item-row" key={item.id}>
            <ProductVisual product={item.product} />
            <div className="cart-item-info"><strong>{localized(item.product, 'name', lang)}</strong><small>{item.product.reference} · {money(item.product.price)} each</small><button className="table-text-action" type="button" disabled={checkingOut} onClick={() => void removeCartItem(item.id)}>Remove</button></div>
            <div className="quantity-control"><button type="button" disabled={checkingOut} onClick={() => void setCartQuantity(item.id, item.quantity - 1)} aria-label="Decrease quantity">−</button><span>{item.quantity}</span><button type="button" disabled={checkingOut} onClick={() => void setCartQuantity(item.id, item.quantity + 1)} aria-label="Increase quantity">＋</button></div><strong className="cart-line-total">{money(item.line_total)}</strong>
          </div>) : <EmptyState title="Your cart is empty" detail="Browse the catalogue and add products that you need." action={<button className="text-button" type="button" onClick={() => setActiveCustomerView('shop')}>Explore products →</button>} />}
        </section>
        <form className="panel-card checkout-panel" onSubmit={event => void checkout(event)}>
          <span className="panel-kicker">ORDER REQUEST</span><h2>Checkout details</h2>
          <div className="order-total"><span>Subtotal</span><strong>{money(cartSubtotal)}</strong></div>
          <fieldset className="checkout-fields" disabled={checkingOut}>
            <label className="field-label">How would you like to receive it?<select name="fulfillment_method" value={checkoutFulfillment} onChange={event => setCheckoutFulfillment(event.target.value as 'IN_STORE' | 'DELIVERY')}><option value="IN_STORE">Collect from the store</option><option value="DELIVERY">Delivery</option></select></label>
            {checkoutFulfillment === 'DELIVERY' ? <div className="checkout-delivery-fields">
              <label className="field-label">Recipient name<input name="recipient_name" placeholder="Full name" required /></label>
              <label className="field-label">Phone number<input name="phone" placeholder="05 xx xx xx xx" required /></label>
              <label className="field-label">Address<input name="address_line" placeholder="Street, building, details" required /></label>
              <div className="form-two-col"><label className="field-label">City<input name="city" placeholder="City" required /></label><label className="field-label">Wilaya<input name="wilaya" placeholder="Wilaya" required /></label></div>
              <label className="field-label">Delivery service<select name="provider" defaultValue="YALIDINE"><option value="YALIDINE">Yalidine</option></select></label>
            </div> : <p className="pickup-note">Collect your order from the store. No delivery address or shipping fee is needed.</p>}
            <label className="field-label">Order note<textarea name="customer_note" rows={3} placeholder="Any details our team should know?" /></label>
            <button className="button button-primary full-button" type="submit" disabled={!cart?.items.length}>{checkingOut ? 'Submitting…' : 'Submit order request'} <span>→</span></button>
            <button className="button button-secondary full-button" type="button" disabled={!cart?.items.length} onClick={() => void createCustomerProforma()}>Download proforma PDF <span>↓</span></button>
          </fieldset>
          <p className="form-hint">No online payment is collected. Our team will contact you to confirm the order, payment, and collection or delivery.</p>
        </form>
      </div>
    </>
  }

  function CustomerWishlist() {
    const list = activeWishlist
    const items = activeWishlistItems
    const publicLink = list ? (list.share_url || shareUrl(`/store/wishlist/${list.share_token}/`)) : ''
    const selectedItems = items.filter((item) => wishlistSelectedIds.includes(item.id))
    const allPicked = wishlistAvailableItems.length > 0 && wishlistAvailableItems.every((item) => wishlistSelectedIds.includes(item.id))

    return (
      <>
        <div className="page-heading-row">
          <div><span className="page-kicker">SAVED FOR LATER</span><h1>Your wishlists</h1><p>Create as many lists as you like, set quantities, and share a public link with anyone.</p></div>
          <button className="button button-secondary" type="button" onClick={() => setActiveCustomerView('shop')}>Explore products <span>↗</span></button>
        </div>
        <div className="wishlist-workspace">
          <aside className="panel-card wishlist-sidebar">
            <div className="panel-title-row"><div><span className="panel-kicker">YOUR LISTS</span><h2>{wishlists.length} list{wishlists.length === 1 ? '' : 's'}</h2></div></div>
            <form className="wishlist-create-form" onSubmit={(event) => void createWishlist(event)}>
              <input value={newWishlistName} onChange={(event) => setNewWishlistName(event.target.value)} placeholder="New wishlist name" aria-label="New wishlist name" maxLength={80} />
              <button className="button button-primary button-small" type="submit" disabled={wishlistBusy || !newWishlistName.trim()}>+ Create</button>
            </form>
            <div className="wishlist-list">
              {wishlists.map((wishlist) => (
                <div key={wishlist.id} className={`wishlist-list-row ${wishlist.id === list?.id ? 'active' : ''}`}>
                  <button type="button" className="wishlist-select" onClick={() => setActiveWishlistId(wishlist.id)}>
                    <strong>{wishlist.name}</strong>
                    <small>{wishlist.item_count} item{wishlist.item_count === 1 ? '' : 's'} · {money(wishlist.subtotal)}</small>
                  </button>
                  <div className="wishlist-list-actions">
                    <button type="button" onClick={() => void renameWishlist(wishlist)} title="Rename list" aria-label={`Rename ${wishlist.name}`}>✎</button>
                    {wishlists.length > 1 && <button type="button" onClick={() => void deleteWishlist(wishlist)} title="Delete list" aria-label={`Delete ${wishlist.name}`}>🗑</button>}
                  </div>
                </div>
              ))}
              {!wishlists.length && <p className="muted-copy">Loading your wishlists…</p>}
            </div>
          </aside>

          <section className="panel-card wishlist-detail">
            {!list ? <EmptyState title="Create your first wishlist" detail="Use the form on the left to start a list of products you love." /> : (
              <>
                <div className="wishlist-detail-head">
                  <div className="wishlist-detail-title">
                    <span className="panel-kicker">PUBLIC WISHLIST</span>
                    <h2>{list.name}</h2>
                    <p>{items.length} product{items.length === 1 ? '' : 's'} saved · {money(list.subtotal)}</p>
                  </div>
                  <div className="wishlist-detail-actions">
                    <button className="button button-secondary button-small" type="button" onClick={() => void shareWishlist(list)} disabled={wishlistBusy}>Share & copy link</button>
                    <a className="button button-secondary button-small" href={publicLink} target="_blank" rel="noreferrer">Open public page ↗</a>
                  </div>
                </div>
                <div className="wishlist-share-note"><span>Anyone with this link can view the list</span><code>{publicLink}</code></div>

                {role === 'staff' && items.length > 0 && (
                  <div className="wishlist-staff-bar">
                    <div className="wishlist-staff-copy">
                      <span className="wishlist-staff-badge">STAFF TOOL</span>
                      <strong>{selectedItems.length} of {wishlistAvailableItems.length} available product{wishlistAvailableItems.length === 1 ? '' : 's'} selected</strong>
                      <small>Start a sale with these products already loaded in the store workspace.</small>
                    </div>
                    <div className="wishlist-staff-actions">
                      <button className="button button-secondary button-small" type="button" onClick={() => toggleAllWishlistPicks('customer')} disabled={!wishlistAvailableItems.length}>{allPicked ? 'Clear selection' : 'Select all'}</button>
                      <button className="button button-primary button-small" type="button" disabled={!selectedItems.length} onClick={() => startSaleFromWishlist(selectedItems)}>Create sale <span>→</span></button>
                    </div>
                  </div>
                )}

                {items.length ? (
                  <>
                    <div className="wishlist-item-list">
                      {items.map((item) => {
                        const picked = wishlistSelectedIds.includes(item.id)
                        const outOfStock = item.product.quantity < 1
                        return (
                          <div className={`wishlist-item-row${role === 'staff' ? ' staff-selectable' : ''}${role === 'staff' && picked ? ' is-picked' : ''}${outOfStock ? ' is-unavailable' : ''}`} key={item.id}>
                            {role === 'staff' && (
                              <label className="wishlist-pick" title={outOfStock ? 'Out of stock' : `Select ${localized(item.product, 'name', lang)}`}>
                                <input type="checkbox" checked={picked} disabled={outOfStock} onChange={() => toggleWishlistPick('customer', item.id)} />
                                <span aria-hidden="true" />
                              </label>
                            )}
                            <div className="wishlist-item-product">
                              <span className="wishlist-item-thumb"><ProductVisual product={item.product} /></span>
                              <div className="wishlist-item-copy">
                                <a className="wishlist-product-link" href={`/store/product/${item.product.id}/`} onClick={(event) => { event.preventDefault(); openProduct(item.product) }}>{localized(item.product, 'name', lang)}</a>
                                <small>{item.product.reference} · {money(item.product.price)} each</small>
                                {role === 'staff' && <LocationChip product={item.product} lang={lang} />}
                              </div>
                            </div>
                            {role === 'staff' ? (
                              <span className={`wishlist-stock-badge ${outOfStock ? 'out' : 'in'}`}>{outOfStock ? 'Out of stock' : `${item.product.quantity} in stock`}</span>
                            ) : (
                              <div className="quantity-control">
                                <button type="button" onClick={() => void updateWishlistItem(list.id, item.id, item.quantity - 1)} disabled={wishlistBusy || item.quantity <= 1} aria-label="Decrease quantity">−</button>
                                <span>{item.quantity}</span>
                                <button type="button" onClick={() => void updateWishlistItem(list.id, item.id, item.quantity + 1)} disabled={wishlistBusy || item.quantity >= item.product.quantity} aria-label="Increase quantity">＋</button>
                              </div>
                            )}
                            <strong className="wishlist-line-total">{money(item.line_total)}</strong>
                            {role !== 'staff' && <button type="button" className="wishlist-remove" onClick={() => void removeWishlistItem(list.id, item.id)} disabled={wishlistBusy}>Remove</button>}
                          </div>
                        )
                      })}
                    </div>
                    <div className="order-total"><span>Total for {list.item_count} item{list.item_count === 1 ? '' : 's'}</span><strong>{money(list.subtotal)}</strong></div>
                  </>
                ) : (
                  <EmptyState title="This wishlist is empty" detail="Tap the heart on any product to add it to this list, then set the quantity." action={<button className="text-button" type="button" onClick={() => setActiveCustomerView('shop')}>Browse the store →</button>} />
                )}
              </>
            )}
          </section>
        </div>
      </>
    )
  }

  function CustomerOrders() {
    const selectTab = (tab: 'orders' | 'quotations') => {
      setCustomerDocumentTab(tab)
      const url = new URL(window.location.href)
      url.searchParams.set('documents', tab)
      window.history.replaceState(window.history.state, '', url)
    }
    const updateFilter = (key: keyof typeof emptyOrderFilters, value: string) => setOrderFilters(filters => ({ ...filters, [key]: value }))
    const itemCount = (sale: Sale) => sale.items.reduce((sum, item) => sum + item.quantity, 0)
    const query = orderFilters.search.trim().toLocaleLowerCase()
    const visibleOrders = customerSales.filter(sale => {
      const created = new Date(sale.created_at).getTime()
      return (!query || [sale.reference, ...sale.items.flatMap(item => [item.product_name, item.product_reference, localized(item, 'product_name', lang)])].some(value => value.toLocaleLowerCase().includes(query)))
        && (!orderFilters.status || sale.status === orderFilters.status)
        && (!orderFilters.payment || sale.payment_status === orderFilters.payment)
        && (!orderFilters.fulfillment || sale.fulfillment_method === orderFilters.fulfillment)
        && (!orderFilters.from || created >= new Date(`${orderFilters.from}T00:00:00`).getTime())
        && (!orderFilters.to || created <= new Date(`${orderFilters.to}T23:59:59.999`).getTime())
    }).sort((a, b) => {
      const descending = orderFilters.sort.startsWith('-')
      const field = orderFilters.sort.replace(/^-/, '')
      const value = (sale: Sale) => field === 'items' ? itemCount(sale) : field === 'total' ? Number(sale.total) : new Date(sale.created_at).getTime()
      return (value(a) - value(b)) * (descending ? -1 : 1) || b.id - a.id
    })
    return <>
      <div className="page-heading-row"><div><span className="page-kicker">YOUR ACTIVITY</span><h1>Orders & quotations</h1><p>Track your orders and download previously created proforma documents.</p></div><button className="button button-secondary" type="button" disabled={loadingOrders} onClick={() => setDocumentRefresh(value => value + 1)}>Refresh documents</button></div>
      <div className="customer-document-tabs" role="tablist" aria-label={translate('Orders & quotations')} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const tab = event.key === 'Home' ? 'orders' : event.key === 'End' ? 'quotations' : customerDocumentTab === 'orders' ? 'quotations' : 'orders'
        selectTab(tab)
        document.getElementById(`customer-${tab}-tab`)?.focus()
      }}>
        <button type="button" role="tab" id="customer-orders-tab" aria-controls="customer-orders-panel" aria-selected={customerDocumentTab === 'orders'} tabIndex={customerDocumentTab === 'orders' ? 0 : -1} onClick={() => selectTab('orders')}>Orders <span>{customerSales.length}</span></button>
        <button type="button" role="tab" id="customer-quotations-tab" aria-controls="customer-quotations-panel" aria-selected={customerDocumentTab === 'quotations'} tabIndex={customerDocumentTab === 'quotations' ? 0 : -1} onClick={() => selectTab('quotations')}>Proforma quotations <span>{customerQuotes.length}</span></button>
      </div>
      {customerDocumentTab === 'orders' ? <section className="panel-card table-panel customer-orders-panel" id="customer-orders-panel" role="tabpanel" aria-labelledby="customer-orders-tab">
        <div className="panel-title-row"><div><span className="panel-kicker">ORDER HISTORY</span><h2>Your orders</h2></div></div>
        <div className="order-filters">
          <label className="field-label order-search">Search orders<input type="search" value={orderFilters.search} onChange={event => updateFilter('search', event.target.value)} placeholder="Order reference or product" /></label>
          <label className="field-label">Order status<select value={orderFilters.status} onChange={event => updateFilter('status', event.target.value)}><option value="">All statuses</option><option value="CONFIRMED">Confirmed</option><option value="COMPLETED">Completed</option><option value="RETURNED">Returned</option><option value="CANCELLED">Cancelled</option></select></label>
          <label className="field-label">Payment<select value={orderFilters.payment} onChange={event => updateFilter('payment', event.target.value)}><option value="">All payments</option><option value="UNPAID">Unpaid</option><option value="PARTIAL">Partially paid</option><option value="PAID">Paid</option><option value="REFUNDED">Refunded</option></select></label>
          <label className="field-label">Fulfilment<select value={orderFilters.fulfillment} onChange={event => updateFilter('fulfillment', event.target.value)}><option value="">All fulfilment methods</option><option value="IN_STORE">Collect from the store</option><option value="DELIVERY">Delivery</option></select></label>
          <label className="field-label">From date<input type="date" value={orderFilters.from} max={orderFilters.to || undefined} onChange={event => updateFilter('from', event.target.value)} /></label>
          <label className="field-label">To date<input type="date" value={orderFilters.to} min={orderFilters.from || undefined} onChange={event => updateFilter('to', event.target.value)} /></label>
          <label className="field-label">Sort orders<select value={orderFilters.sort} onChange={event => updateFilter('sort', event.target.value)}><option value="-created_at">Newest first</option><option value="created_at">Oldest first</option><option value="-items">Items: most first</option><option value="items">Items: fewest first</option><option value="-total">Total: highest first</option><option value="total">Total: lowest first</option></select></label>
          <button className="button button-secondary" type="button" onClick={() => setOrderFilters(emptyOrderFilters)}>Clear filters</button>
        </div>
        <p className="order-results" role="status">{visibleOrders.length} / {customerSales.length} <span>orders shown</span></p>
        {loadingOrders ? <div className="loading-state">Loading your orders…</div> : visibleOrders.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Reference</th><th>Created</th><th>Items</th><th>Total</th><th>Fulfilment</th><th>Payment</th><th>Order status</th><th>Invoice</th></tr></thead><tbody>{visibleOrders.map(sale => <tr key={sale.id}>
          <td className="reference-cell">{sale.reference}</td><td>{dateLabel(sale.created_at)}</td><td>{itemCount(sale)}</td><td>{money(sale.total)}</td><td>{sale.fulfillment_method === 'DELIVERY' ? 'Delivery' : 'Collect from the store'}</td><td><StatusPill value={sale.payment_status} /></td><td><StatusPill value={sale.status} /></td>
          <td><div className="invoice-actions"><a className="table-text-action" href={sale.invoice_url} target="_blank" rel="noopener noreferrer">View ↗</a><button className="table-text-action" type="button" onClick={() => void downloadInvoice(sale)}>Download ↓</button></div></td>
        </tr>)}</tbody></table></div> : customerSales.length ? <EmptyState title="No matching orders" detail="Try changing or clearing your filters." /> : <EmptyState title="No orders yet" detail="When you submit an order request, it will appear here." />}
      </section> : <section className="panel-card table-panel customer-quotes-panel" id="customer-quotations-panel" role="tabpanel" aria-labelledby="customer-quotations-tab">
        <div className="panel-title-row"><div><span className="panel-kicker">DOCUMENTS</span><h2>Proforma quotations</h2></div></div>
        <p className="quotation-help">Valid while all product prices match the prices saved in the quotation.</p>
        {loadingOrders ? <div className="loading-state">Loading quotations…</div> : customerQuotes.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Reference</th><th>Created</th><th>Items</th><th>Total</th><th>Validity</th><th>Document</th></tr></thead><tbody>{customerQuotes.map(quote => <tr key={quote.id}>
          <td className="reference-cell">{quote.reference}</td><td>{dateLabel(quote.created_at)}</td><td>{quote.items.reduce((sum, item) => sum + item.quantity, 0)}</td><td>{money(quote.total)}</td>
          <td><StatusPill value={quote.status} />{quote.status === 'INVALID' && <small className="quotation-price-change">Product prices changed</small>}</td>
          <td><div className="invoice-actions"><a className="table-text-action" href={quote.document_url} target="_blank" rel="noopener noreferrer">View ↗</a><button className="table-text-action" type="button" onClick={() => void downloadProforma(quote)}>Download ↓</button></div></td>
        </tr>)}</tbody></table></div> : <div className="soft-empty">No proforma quotations have been created yet.</div>}
      </section>}
    </>
  }

  function CustomerAccount() {
    return <><div className="page-heading-row"><div><span className="page-kicker">YOUR LEARN ME ACCOUNT</span><h1>Account details</h1><p>Your contact details are used to confirm orders and arrange delivery.</p></div></div><section className="panel-card account-card"><div className="customer-avatar account-avatar">{initials(customerProfile ? normalName(customerProfile) : 'Learn Me')}</div><div><span className="panel-kicker">{customerProfile?.customer_type === 'COMPANY' ? 'BUSINESS ACCOUNT' : 'CUSTOMER ACCOUNT'}</span><h2>{customerProfile ? normalName(customerProfile) : 'Customer'}</h2><p>{customerProfile?.email}</p><p>{customerProfile?.phone}</p><small>@{customerProfile?.username}</small></div><div className="account-actions"><button className="button button-secondary" type="button" onClick={() => void handleLogout()}>Sign out</button></div></section><PasswordChangeForm /><div className="info-callout"><span>i</span><p>For changes to your contact information, saved addresses, or business details, contact our team at <a href={`mailto:${contacts.email}`}>{contacts.email}</a> or call {contacts.phone}.</p></div></>
  }

  function CustomerArea() {
    const items: Array<{ id: CustomerView; title: string; icon: string }> = role === 'customer'
      ? [
          { id: 'shop', title: 'Shop', icon: '⌕' }, { id: 'cart', title: 'Cart', icon: '▱' },
          { id: 'wishlist', title: 'Wishlists', icon: '♡' }, { id: 'orders', title: 'Orders', icon: '▤' },
          { id: 'account', title: 'Account', icon: '◎' },
        ]
      : [
          { id: 'shop', title: 'Shop', icon: '⌕' },
          { id: 'wishlist', title: 'Wishlists', icon: '♡' },
        ]
    return <div className="customer-workspace"><aside className="customer-subnav"><span className="customer-subnav-title">MY STORE</span>{items.map((item) => <button className={activeCustomerView === item.id ? 'customer-nav-active' : ''} key={item.id} type="button" onClick={() => setActiveCustomerView(item.id)}><span>{item.icon}</span>{item.title}{item.id === 'cart' && cart?.item_count ? <b>{cart.item_count}</b> : null}{item.id === 'wishlist' && totalWishlistItems ? <b>{totalWishlistItems}</b> : null}</button>)}</aside><section className="customer-main-content">{activeCustomerView === 'shop' && CustomerShop()}{activeCustomerView === 'cart' && CustomerCart()}{activeCustomerView === 'wishlist' && CustomerWishlist()}{activeCustomerView === 'orders' && CustomerOrders()}{activeCustomerView === 'account' && CustomerAccount()}</section></div>
  }

  function AuthDialog() {
    return <Modal title={authMode === 'login' ? 'Welcome back' : 'Create your account'} subtitle={authMode === 'login' ? 'Sign in to manage your learning, orders and saved products.' : 'Create one account as a client, student, or both.'} onClose={() => setAuthOpen(false)}>
      {authMode === 'login' ? <form className="stack-form" onSubmit={(event) => void handleLogin(event)}><label className="field-label">Username<input name="username" autoComplete="username" required /></label><label className="field-label">Password<input name="password" type="password" autoComplete="current-password" required /></label><button className="button button-primary full-button" type="submit" disabled={loading}>Sign in <span>→</span></button><p className="switch-auth">New to Learn Me? <button type="button" onClick={() => setAuthMode('register')}>Create an account</button></p></form> : <form className="stack-form" onSubmit={(event) => void handleRegister(event)}><div className="form-two-col"><label className="field-label">First name<input name="first_name" required /></label><label className="field-label">Last name<input name="last_name" required /></label></div><label className="field-label">Username<input name="username" autoComplete="username" required /></label><label className="field-label">Email<input name="email" type="email" required /></label><label className="field-label">Phone number<input name="phone" type="tel" required /></label><label className="field-label">Parent / guardian phone <span className="field-optional">optional unless minor</span><input name="guardian_phone" type="tel" placeholder="Father or guardian phone" /></label><label className="checkbox-field"><input type="checkbox" name="is_minor" value="true" /> <span>I am a minor (under 18)</span></label><label className="field-label">Address<input name="address_line" required placeholder="Street, building, details" /></label><div className="form-two-col"><label className="field-label">City<input name="city" required /></label><label className="field-label">Wilaya<input name="wilaya" required /></label></div><label className="field-label">Postal code <span className="field-optional">optional</span><input name="postal_code" /></label><label className="field-label">Account role<select name="account_type"><option value="BOTH">Client + student</option><option value="CLIENT">Client only</option><option value="STUDENT">Student only</option></select></label><label className="field-label">Customer type<select name="customer_type"><option value="INDIVIDUAL">Individual</option><option value="COMPANY">Company</option></select></label><label className="field-label">Company name (for business accounts)<input name="company_name" /></label><label className="field-label">Password<input name="password" type="password" minLength={8} autoComplete="new-password" required /></label><button className="button button-primary full-button" type="submit" disabled={loading}>Create account <span>→</span></button><p className="switch-auth">Already have an account? <button type="button" onClick={() => setAuthMode('login')}>Sign in</button></p></form>}
    </Modal>
  }

  function PublicProductPage(product: Product) {
    return (
      <div className="store-app-shell" data-lang={lang} id="top">
        <SiteHeader current="store" lang={lang} onLanguage={setLanguage} staff={role === 'staff'} onLogin={() => { setAuthMode('login'); setAuthOpen(true) }} actions={role === 'customer' && <a className="lm-header-action" href="/store/?account=cart">{translate('Cart', lang)} ({cart?.item_count ?? 0})</a>} />
        <main className="public-store-main product-detail-page" id="main-content">
          <nav className="product-detail-breadcrumb" aria-label="Breadcrumb">
            <a href="/store/">{translate('Store', lang)}</a>
            <span>/</span>
            <strong>{localized(product, 'name', lang)}</strong>
          </nav>
          <Alert text={error} onClose={() => setError('')} />
          {notice && <Alert text={notice} onClose={() => setNotice('')} />}
          <section className="product-detail-card">
            <div className="product-detail-media"><ProductVisual product={product} /></div>
            <div className="product-detail-copy">
              <div className="product-focus-badges">
                {localized(product, 'category_name', lang) && <span>{localized(product, 'category_name', lang)}</span>}
                {localized(product, 'subcategory_name', lang) && <span>{localized(product, 'subcategory_name', lang)}</span>}
                <span className={product.quantity > 0 ? 'stock-available' : 'stock-empty'}>{product.quantity > 0 ? `${product.quantity} in stock` : 'Out of stock'}</span>
              </div>
              <span className="page-kicker">{product.reference}</span>
              <h1>{localized(product, 'name', lang)}</h1>
              <strong className="product-detail-price">{money(product.price)}</strong>
              <div className="product-detail-description">
                <h2>About this product</h2>
                {localized(product, 'summary', lang) && <p className="product-detail-summary">{localized(product, 'summary', lang)}</p>}
                {productDetailLoading ? <p role="status">Loading product details…</p> : productDetailError ? (
                  <div role="alert"><p>{productDetailError}</p><button className="button button-secondary" type="button" onClick={() => setProductDetailAttempt(attempt => attempt + 1)}>Retry</button></div>
                ) : <p className="product-full-description">{localized(product, 'description', lang) || (!localized(product, 'summary', lang) ? 'Contact the Learn Me team for more details about this product.' : '')}</p>}
              </div>
              <dl className="product-focus-facts">
                <div><dt>Reference</dt><dd>{product.reference}</dd></div>
                <div><dt>Storage</dt><dd>{[localized(product, 'block_name', lang), localized(product, 'subblock_name', lang)].filter(Boolean).join(' / ') || '—'}</dd></div>
                <div><dt>Availability</dt><dd>{product.quantity > 0 ? `${product.quantity} in stock` : 'Out of stock'}</dd></div>
                <div><dt>Price</dt><dd>{money(product.price)}</dd></div>
              </dl>
              <div className="product-focus-actions">
                <button className="button button-primary" type="button" disabled={product.quantity < 1} onClick={() => void addToCart(product)}>Add to cart <span>＋</span></button>
                {role !== 'staff' && <button className="button button-secondary" type="button" onClick={() => void toggleWishlist(product)}>{savedProductIds.has(product.id) ? 'Saved ♥' : 'Save to wishlist ♡'}</button>}
                <button className="button button-secondary" type="button" onClick={() => copyProductLink(product)}>Copy share link 🔗</button>
                <button className="button button-secondary" type="button" onClick={closeProduct}>← Back to store</button>
              </div>
            </div>
          </section>
        </main>
        <SiteFooter lang={lang} />
        {authOpen && AuthDialog()}
      </div>
    )
  }

  function PublicWishlistPage() {
    const items = publicWishlistItems
    const selectedItems = items.filter((item) => publicSelectedIds.includes(item.id))
    const allPicked = publicAvailableItems.length > 0 && publicAvailableItems.every((item) => publicSelectedIds.includes(item.id))

    return (
      <div className="store-app-shell" data-lang={lang} id="top">
        <SiteHeader current="store" lang={lang} onLanguage={setLanguage} staff={role === 'staff'} onLogin={() => { setAuthMode('login'); setAuthOpen(true) }} actions={role === 'customer' && <a className="lm-header-action" href="/store/?account=cart">{translate('Cart', lang)} ({cart?.item_count ?? 0})</a>} />
        <main className="public-store-main public-wishlist-page" id="main-content">
          <div className="public-wishlist-card">
            <div className="public-wishlist-hero">
              <div className="public-wishlist-hero-copy">
                <span className="page-kicker">SHARED WISHLIST</span>
                <h1>{publicWishlist?.name || 'Shared wishlist'}</h1>
                {publicWishlist && <p>Curated by <strong>{publicWishlist.owner_name}</strong> · {publicWishlist.item_count} item{publicWishlist.item_count === 1 ? '' : 's'}</p>}
                {publicWishlist && (
                  <div className="wishlist-hero-stats">
                    <span><b>{items.length}</b> product{items.length === 1 ? '' : 's'}</span>
                    <span><b>{money(publicWishlist.subtotal)}</b> estimated total</span>
                    <span><b>{dateLabel(publicWishlist.updated_at)}</b> updated</span>
                  </div>
                )}
              </div>
              <a className="button button-secondary" href="/store/">Browse the store <span>↗</span></a>
            </div>
            {publicWishlistLoading ? (
              <div className="loading-state">Loading the shared wishlist…</div>
            ) : publicWishlistError ? (
              <EmptyState title="Wishlist unavailable" detail={publicWishlistError} action={<a className="text-button" href="/store/">Go to the store →</a>} />
            ) : publicWishlist ? (
              <>
                {role === 'staff' && items.length > 0 && (
                  <div className="wishlist-staff-bar">
                    <div className="wishlist-staff-copy">
                      <span className="wishlist-staff-badge">STAFF TOOL</span>
                      <strong>{selectedItems.length} of {publicAvailableItems.length} available product{publicAvailableItems.length === 1 ? '' : 's'} selected</strong>
                      <small>Start a store sale with these products already loaded. Storage locations are shown below.</small>
                    </div>
                    <div className="wishlist-staff-actions">
                      <button className="button button-secondary button-small" type="button" onClick={() => toggleAllWishlistPicks('public')} disabled={!publicAvailableItems.length}>{allPicked ? 'Clear selection' : 'Select all'}</button>
                      <button className="button button-primary button-small" type="button" disabled={!selectedItems.length} onClick={() => startSaleFromWishlist(selectedItems)}>Create sale <span>→</span></button>
                    </div>
                  </div>
                )}
                {items.length ? (
                  <div className="wishlist-item-list public-wishlist-list">
                    {items.map((item) => {
                      const picked = publicSelectedIds.includes(item.id)
                      const outOfStock = item.product.quantity < 1
                      return (
                        <div className={`wishlist-item-row${role === 'staff' ? ' staff-selectable' : ''}${role === 'staff' && picked ? ' is-picked' : ''}${outOfStock ? ' is-unavailable' : ''}`} key={item.id}>
                          {role === 'staff' && (
                            <label className="wishlist-pick" title={outOfStock ? 'Out of stock' : `Select ${localized(item.product, 'name', lang)}`}>
                              <input type="checkbox" checked={picked} disabled={outOfStock} onChange={() => toggleWishlistPick('public', item.id)} />
                              <span aria-hidden="true" />
                            </label>
                          )}
                          <div className="wishlist-item-product">
                            <span className="wishlist-item-thumb"><ProductVisual product={item.product} /></span>
                            <div className="wishlist-item-copy">
                              <a className="wishlist-product-link" href={`/store/product/${item.product.id}/`} onClick={(event) => { event.preventDefault(); openProduct(item.product) }}>{localized(item.product, 'name', lang)}</a>
                              <small>{item.product.reference} · {money(item.product.price)} each{localized(item.product, 'category_name', lang) ? ` · ${localized(item.product, 'category_name', lang)}` : ''}</small>
                              {role === 'staff' && <LocationChip product={item.product} lang={lang} />}
                            </div>
                          </div>
                          <span className="wishlist-qty-label">× {item.quantity}</span>
                          <strong className="wishlist-line-total">{money(item.line_total)}</strong>
                        </div>
                      )
                    })}
                  </div>
                ) : <EmptyState title="This wishlist is empty" detail="The owner has not added any products yet." />}
                <div className="order-total"><span>Total for {publicWishlist.item_count} item{publicWishlist.item_count === 1 ? '' : 's'}</span><strong>{money(publicWishlist.subtotal)}</strong></div>
                <p className="muted-copy">Prices and availability are shown for reference. Contact the Learn Me team to place an order.</p>
              </>
            ) : null}
          </div>
        </main>
        <SiteFooter lang={lang} />
        {authOpen && AuthDialog()}
      </div>
    )
  }

  if (productFocus && productIdFromPath()) return PublicProductPage(productFocus)
  if (productDetailId && productIdFromPath()) return (
    <div className="store-app-shell" data-lang={lang}>
      <SiteHeader current="store" lang={lang} onLanguage={setLanguage} staff={role === 'staff'} onLogin={() => { setAuthMode('login'); setAuthOpen(true) }} actions={role === 'customer' && <a className="lm-header-action" href="/store/?account=cart">{translate('Cart', lang)} ({cart?.item_count ?? 0})</a>} />
      <main className="public-store-main product-detail-page" id="main-content">
        {productDetailError ? <div role="alert"><p>{productDetailError}</p><button className="button button-secondary" type="button" onClick={() => setProductDetailAttempt(attempt => attempt + 1)}>Retry</button></div> : <p role="status">Loading product details…</p>}
        <button className="button button-secondary" type="button" onClick={closeProduct}>← Back to store</button>
      </main>
      <SiteFooter lang={lang} />
      {authOpen && AuthDialog()}
    </div>
  )

  if (wishlistToken) return PublicWishlistPage()

  return (
    <div className="store-app-shell" data-lang={lang} id="top">
      <SiteHeader current="store" lang={lang} onLanguage={setLanguage} staff={role === 'staff'} onLogin={() => { setAuthMode('login'); setAuthOpen(true) }} actions={role === 'customer' && <button className="lm-header-action" type="button" onClick={() => setActiveCustomerView('cart')}>{translate('Cart', lang)} ({cart?.item_count ?? 0})</button>} />
      {role === 'staff' && <nav className="lm-subnav" aria-label="Store navigation"><button className={!workspace ? 'active' : ''} onClick={() => setWorkspace(false)}>Catalogue</button><button className={workspace ? 'active' : ''} onClick={() => setWorkspace(true)}>Manage store</button></nav>}
      <div id="main-content">
      {role === 'staff' && workspace ? <div className="staff-layout">
        <aside className="staff-sidebar"><div className="sidebar-label">STORE WORKSPACE</div>
          {['WORKSPACE', 'SALES', 'RELATIONSHIPS', 'CATALOGUE'].map((group) => <div className="sidebar-group" key={group}><div className="sidebar-group-label">{group}</div>{staffNavigation.filter((item) => item.group === group).map((item) => <button className={activeStaffView === item.id ? 'staff-nav-active' : ''} type="button" key={item.id} onClick={() => goToStaffView(item.id)}>{item.label}{item.id === 'deliveries' && deliveries.length > 0 ? <b>{deliveries.length}</b> : null}</button>)}</div>)}
          <div className="sidebar-footer"><a href="/exports/">Export Center ↗</a><br /><a href="/admin/">All workspaces →</a></div>
        </aside>
        <main className="staff-main"><div className="staff-main-top"><div className="breadcrumbs"><a href={homeHref}>Learn Me</a><span>/</span><strong>{staffNavigation.find((item) => item.id === activeStaffView)?.label}</strong></div><div className="staff-top-actions"><button type="button" onClick={() => void refreshStaffWorkspace()} disabled={refreshing}>{refreshing ? 'Refreshing…' : '↻ Refresh'}</button></div></div>
          <Alert text={error} onClose={() => setError('')} />{notice && <Alert text={notice} onClose={() => setNotice('')} />}
          {activeStaffView === 'overview' && StaffOverview()}{activeStaffView === 'products' && StaffProducts()}{activeStaffView === 'pos' && StaffPOS()}{activeStaffView === 'sales' && StaffSales()}{activeStaffView === 'deliveries' && StaffDeliveries()}{activeStaffView === 'customers' && StaffCustomers()}{activeStaffView === 'proformas' && StaffProformas()}{activeStaffView === 'kits' && StaffKits()}
        </main>
      </div> : <main className="public-store-main"><Alert text={error} onClose={() => setError('')} />{notice && <Alert text={notice} onClose={() => setNotice('')} />}{role === 'staff' ? CustomerShop() : CustomerArea()}</main>}
      </div>
      <SiteFooter lang={lang} />
      {authOpen && AuthDialog()}
      {productEditor && <Modal title="Update product pricing" subtitle={`${localized(productEditor, 'name', lang)} · ${productEditor.reference}`} onClose={() => setProductEditor(null)}><form className="stack-form" onSubmit={(event) => void saveProductPrice(event)}><label className="field-label">Purchase price (DA)<input type="number" min="0" step="0.01" name="purchase_price" defaultValue={productEditor.purchase_price ?? 0} required /></label><label className="field-label">Selling price (DA)<input type="number" min="0" step="0.01" name="price" defaultValue={productEditor.price} required /></label><label className="field-label">Reason for price change<input name="price_change_reason" placeholder="Supplier update, promotion, correction..." /></label><button className="button button-primary full-button" type="submit">Save price changes <span>✓</span></button></form></Modal>}
      {restockProduct && <Modal title="Stock in / purchase received" subtitle={`${localized(restockProduct, 'name', lang)} · ${restockProduct.reference}`} onClose={() => { if (!restockSaving) setRestockProduct(null) }}>
        <form className="modal-form" onSubmit={(event) => void submitRestock(event)}>
          <div className="restock-summary">
            <div><small>Current stock</small><strong>{restockProduct.quantity} units</strong></div>
            <div><small>After restock</small><strong>{restockProduct.quantity + (Number.isFinite(Number(restockQty)) && Number(restockQty) > 0 ? Math.floor(Number(restockQty)) : 0)} units</strong></div>
          </div>
          {restockError && <p className="form-error">{restockError}</p>}
          <label className="field-label">Quantity bought / received<input type="number" min="1" step="1" required value={restockQty} onChange={(event) => setRestockQty(event.target.value)} placeholder="e.g. 10" /></label>
          <label className="field-label">Note (optional)<textarea rows={3} value={restockNote} onChange={(event) => setRestockNote(event.target.value)} placeholder="Supplier, invoice, or note..." /></label>
          <div className="modal-actions">
            <button className="button button-secondary" type="button" onClick={() => setRestockProduct(null)} disabled={restockSaving}>Cancel</button>
            <button className="button button-primary" type="submit" disabled={restockSaving}>{restockSaving ? 'Saving...' : 'Add to stock'}</button>
          </div>
          <p className="form-hint">This creates a Stock In record and updates product history.</p>
        </form>
      </Modal>}


      {saleFocus && <Modal title={`Sale ${saleFocus.reference}`} subtitle={`${saleFocus.customer_name || 'Walk-in customer'} · ${dateTimeLabel(saleFocus.created_at)}`} onClose={() => setSaleFocus(null)} wide><div className="sale-detail-summary"><div><small>Sale total</small><strong>{money(saleFocus.total)}</strong></div><div><small>Paid</small><strong>{money(saleFocus.amount_paid)}</strong></div><div><small>Balance due</small><strong>{money(saleFocus.balance_due)}</strong></div><div><small>Status</small><StatusPill value={saleFocus.status} /></div></div><h3 className="modal-section-title">Items</h3>{saleFocus.items.map((item) => <div className="history-row" key={item.id}><span><strong>{localized(item, 'product_name', lang)}</strong><small>{item.product_reference} · {item.quantity} × {money(item.final_unit_price)}</small></span><b>{money(item.line_total)}</b></div>)}{saleFocus.delivery && <><h3 className="modal-section-title">Delivery</h3><div className="delivery-detail-card"><span>{saleFocus.delivery.recipient_name} · {saleFocus.delivery.phone}</span><span>{saleFocus.delivery.address_line}, {saleFocus.delivery.city}, {saleFocus.delivery.wilaya}</span><span>Carrier: Yalidine</span><DeliveryStatusPill status={saleFocus.delivery.status} /></div></>}<h3 className="modal-section-title">Cash payments</h3>{saleFocus.payments.map((payment) => <div className="history-row" key={payment.id}><span><strong>{money(payment.amount)}</strong><small>{payment.note || 'Cash received'} · {dateTimeLabel(payment.received_at)}</small></span></div>)}{Number(saleFocus.balance_due) > 0 && saleFocus.status !== 'RETURNED' && saleFocus.status !== 'CANCELLED' && <form className="payment-capture-form" onSubmit={(event) => void recordPayment(event)}><h3>Record cash received</h3><label className="field-label">Amount (DA)<input name="amount" type="number" min="0.01" max={saleFocus.balance_due} step="0.01" required /></label><label className="field-label">Note<input name="note" placeholder="Cash payment / instalment..." /></label><button className="button button-primary" type="submit">Save payment <span>✓</span></button></form>}<div className="modal-action-row"><button className="button button-secondary" type="button" onClick={() => void downloadInvoice(saleFocus)}>Download invoice PDF ↓</button>{role === 'staff' && saleFocus.status !== 'RETURNED' && saleFocus.status !== 'CANCELLED' && <button className="return-button" type="button" onClick={() => void returnSale(saleFocus)}>Register return ↶</button>}</div></Modal>}
      {customerCreateOpen && <Modal title="Create customer account" subtitle="The customer can use these details to sign in to the store." onClose={() => setCustomerCreateOpen(false)}><form className="stack-form" onSubmit={(event) => void createCustomer(event)}><div className="form-two-col"><label className="field-label">First name<input name="first_name" required /></label><label className="field-label">Last name<input name="last_name" required /></label></div><label className="field-label">Username<input name="username" required /></label><label className="field-label">Email<input name="email" type="email" required /></label><label className="field-label">Phone number<input name="phone" required /></label><label className="field-label">Customer type<select name="customer_type"><option value="INDIVIDUAL">Individual</option><option value="COMPANY">Company</option></select></label><label className="field-label">Company name<input name="company_name" /></label><label className="field-label">Temporary password<input name="password" type="password" minLength={8} required /></label><button className="button button-primary full-button" type="submit">Create customer <span>✓</span></button></form></Modal>}
      {proformaCreateOpen && <Modal title="Create proforma" subtitle="Select the customer and the products to include in the quotation." onClose={() => setProformaCreateOpen(false)} wide><div className="proforma-builder"><label className="field-label">Customer<select value={proformaCustomer} onChange={(event) => setProformaCustomer(event.target.value)}><option value="">Choose customer</option>{customers.map((customer) => <option key={customer.id} value={customer.user}>{normalName(customer)}</option>)}</select></label><label className="field-label">Add products<select defaultValue="" onChange={(event) => { const product = products.find((item) => String(item.id) === event.target.value); if (product && !proformaLines.some((line) => line.product.id === product.id)) setProformaLines((current) => [...current, { product, quantity: 1, finalPrice: String(product.price), discountReason: '' }]); event.currentTarget.value = '' }}><option value="">Choose a product to add</option>{products.map((product) => <option value={product.id} key={product.id}>{localized(product, 'name', lang)} · {product.reference}</option>)}</select></label><div className="pos-line-list">{proformaLines.map((line) => <div className="pos-line" key={line.product.id}><div><strong>{localized(line.product, 'name', lang)}</strong><small>{line.product.reference}</small></div><div className="pos-line-controls"><label>Qty<input type="number" min="1" max={line.product.quantity} value={line.quantity} onChange={(event) => setProformaLines((current) => current.map((item) => item.product.id === line.product.id ? { ...item, quantity: Math.max(1, Number(event.target.value)) } : item))} /></label><label>Agreed price<input type="number" min="0" step="0.01" value={line.finalPrice} onChange={(event) => setProformaLines((current) => current.map((item) => item.product.id === line.product.id ? { ...item, finalPrice: event.target.value } : item))} /></label><button type="button" onClick={() => setProformaLines((current) => current.filter((item) => item.product.id !== line.product.id))}>×</button></div></div>)}</div><form className="stack-form" onSubmit={(event) => void createProforma(event)}>
        <p className="quotation-help">Valid while all product prices match the prices saved in the quotation.</p>
        <label className="field-label">Quotation total<strong className="builder-total">{money(proformaLines.reduce((sum, line) => sum + Number(line.finalPrice || 0) * line.quantity, 0))}</strong></label>
        <label className="field-label">Notes<textarea name="note" rows={2} placeholder="Quotation notes..." /></label><button className="button button-primary full-button" type="submit" disabled={!proformaLines.length || !proformaCustomer}>Create and download PDF <span>↓</span></button></form></div></Modal>}
      <button className="floating-help" type="button" onClick={() => window.location.href = `mailto:${contacts.email}`} aria-label="Contact Learn Me">?</button>
    </div>
  )
}

export default App
