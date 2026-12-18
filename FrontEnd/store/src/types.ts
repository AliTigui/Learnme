export type Role = 'guest' | 'customer' | 'staff'

export interface Product {
  id: number
  name: string
  name_ar?: string
  [key: string]: unknown
  reference: string
  image?: string | null
  summary?: string
  summary_ar?: string
  description?: string
  description_ar?: string
  quantity: number
  coordinate?: number
  price: string | number
  purchase_price?: string | number
  in_stock?: boolean
  units_sold?: number | null
  revenue?: string | number
  block_name?: string
  block_name_ar?: string
  subblock_name?: string
  subblock_name_ar?: string
  subblock?: number
  category?: number | null
  category_name?: string | null
  category_name_ar?: string | null
  subcategory?: number | null
  subcategory_name?: string | null
  subcategory_name_ar?: string | null
}

export interface Customer {
  id: number
  user: number
  username: string
  email: string
  first_name: string
  last_name: string
  customer_type: 'INDIVIDUAL' | 'COMPANY'
  company_name: string
  phone: string
  created_at: string
  contacts?: CustomerContact[]
  addresses?: CustomerAddress[]
}

export interface CustomerContact {
  id: number
  contact_type: string
  label: string
  value: string
  is_primary: boolean
}

export interface CustomerAddress {
  id: number
  label: string
  recipient_name: string
  phone: string
  address_line: string
  city: string
  wilaya: string
  postal_code: string
  delivery_notes: string
  is_default: boolean
}

export interface CartItem {
  id: number
  product: Product
  quantity: number
  line_total: string | number
}

export interface Cart {
  id: number
  status: string
  item_count: number
  subtotal: string | number
  items: CartItem[]
}

export interface SaleItem {
  id: number
  product: number
  product_name: string
  [key: string]: unknown
  product_reference: string
  quantity: number
  selling_price: string | number
  final_unit_price: string | number
  line_total: string | number
  discount_reason?: string
}

export interface Delivery {
  id: number
  sale: number
  provider: string
  provider_display: string
  status: string
  status_display: string
  recipient_name: string
  phone: string
  address_line: string
  city: string
  wilaya: string
  postal_code: string
  tracking_number: string
  estimated_delivery_date: string | null
  returned_at?: string | null
}

export interface Payment {
  id: number
  amount: string | number
  note: string
  received_at: string
  received_by_name?: string
}

export interface Sale {
  invoice_url: string
  id: number
  reference: string
  customer: number | null
  customer_name: string
  customer_email: string
  customer_phone: string
  customer_company_name: string
  fulfillment_method: 'IN_STORE' | 'DELIVERY'
  fulfillment_method_display: string
  status: string
  status_display: string
  payment_status: string
  payment_status_display: string
  subtotal: string | number
  discount_total: string | number
  shipping_fee: string | number
  total: string | number
  amount_paid: string | number
  balance_due: string | number
  created_at: string
  items: SaleItem[]
  payments: Payment[]
  delivery?: Delivery | null
}

export interface Proforma {
  id: number
  reference: string
  customer: number
  customer_name: string
  status: 'VALID' | 'INVALID'
  document_url: string
  total: string | number
  created_at: string
  items: Array<{ id: number; product_name: string; product_reference: string; quantity: number; final_unit_price: string | number; line_total: string | number; price_changed: boolean; current_unit_price: string | number }>
}

export interface ApiPage<T> {
  items: T[]
  count: number
  next: string | null
}

export interface FacetBlock {
  id: number
  name: string
  name_ar?: string
  product_count: number
  [key: string]: unknown
  subblocks: Array<{ id: number; name: string; name_ar?: string; product_count: number; [key: string]: unknown }>
}

export interface FacetCategory {
  id: number
  name: string
  name_ar?: string
  [key: string]: unknown
  subcategories: Array<{ id: number; name: string; name_ar?: string; [key: string]: unknown }>
}

export interface WishlistItem {
  id: number
  wishlist: number
  product: Product
  quantity: number
  line_total: string | number
  created_at: string
}

export interface Wishlist {
  id: number
  name: string
  share_token: string
  share_url: string
  is_public: boolean
  items: WishlistItem[]
  item_count: number
  subtotal: string | number
  owner_name?: string
  created_at: string
  updated_at: string
}

export interface PublicWishlist {
  id: number
  name: string
  share_token: string
  share_url: string
  items: WishlistItem[]
  item_count: number
  subtotal: string | number
  owner_name: string
  updated_at: string
}

export interface Formation {
  id: number
  title: string
  title_ar?: string
  slug: string
  is_published: boolean
  [key: string]: unknown
  required_products: Array<{ id: number; name: string; name_ar?: string; reference: string; price: string | number; quantity: number; [key: string]: unknown }>
}

export interface Season {
  id: number
  name: string
  name_ar?: string
  [key: string]: unknown
  target_title: string
  target_title_ar?: string
  formation: number | null
  program: number | null
  starts_on: string
  ends_on: string
  status: string
  confirmed_count: number
}

export interface SeasonKit {
  season: number
  season_name: string
  season_name_ar?: string
  [key: string]: unknown
  target_title: string
  target_title_ar?: string
  confirmed_students: number
  components: Array<{
    product_id: number
    product_name: string
    product_name_ar?: string
    product_reference: string
    product_price: string | number
    quantity_per_student: number
    confirmed_students: number
    required_total: number
    available_quantity: number
    is_available: boolean
    is_optional: boolean
    note: string
    note_ar?: string
  }>
}

export interface CustomerHistory {
  summary: {
    sale_count: number
    active_count: number
    returned_count: number
    cancelled_count: number
    proforma_count: number
    total_value: string | number
    total_paid: string | number
    outstanding: string | number
  }
  sales: Sale[]
  proformas: Proforma[]
  top_products: Array<{ product_name: string; product_reference: string; units: number; spend: string | number }>
}

export interface ProductHistory {
  product: Product
  summary: { units_sold: number; revenue: string | number; sale_count: number; stock_on_hand: number; last_sold_at: string | null }
  sales: Array<{ sale_id: number; reference: string; created_at: string; status: string; customer_name: string; quantity: number; final_unit_price: string | number; line_total: string | number }>
  price_history: Array<{ old_selling_price: string | number; new_selling_price: string | number; reason: string; changed_by_name: string; changed_at: string }>
  stock_movements: Array<{ id: number; action_type: string; quantity: number; note: string; user: string; update_date: string }>
}
