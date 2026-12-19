import type { LearningProgress } from '../../formations/src/types/formations'

export interface ProfileCourse {
  id: number
  title: string
  title_ar: string
  url: string | null
}
export interface ProfileApplication {
  id: number
  course: ProfileCourse
  courses: ProfileCourse[]
  season_name: string
  season_name_ar: string
  season_status: string
  starts_on: string
  ends_on: string
  group_name: string
  group_name_ar: string
  status: string
  status_label: string
  applied_at: string
  progress: LearningProgress
}
export interface ProfileOrder {
  id: number
  reference: string
  created_at: string
  status: string
  status_label: string
  payment_status: string
  fulfillment: string
  currency: string
  total: string
  invoice_url: string
  download_url: string
  items: Array<{ id: number; name: string; reference: string; quantity: number; unit_price: string }>
}
export interface AccountProfile {
  user: { name: string; username: string; email: string; phone: string; joined_at: string; is_student: boolean; is_customer: boolean }
  applications: ProfileApplication[]
  interests: Array<{ id: number; course: ProfileCourse; saved_at: string }>
  orders: ProfileOrder[]
  wishlists: Array<{ id: number; name: string; items: Array<{ id: number; name: string; name_ar: string; quantity: number; unit_price: string; url: string; in_stock: boolean }> }>
}
