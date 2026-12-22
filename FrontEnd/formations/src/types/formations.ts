export type UserRole = "guest" | "student" | "worker";

export interface Category {
  id: number;
  name: string;
  name_ar?: string;
  slug: string;
  description?: string;
  description_ar?: string;
  [key: string]: unknown;
}

export interface Tag {
  id: number;
  name: string;
  name_ar?: string;
  slug: string;
  [key: string]: unknown;
}

export interface ProgramSummary {
  id: number;
  title: string;
  title_ar?: string;
  slug: string;
  [key: string]: unknown;
}

export interface Formation {
  teacher: number | null;
  teacher_name: string;
  id: number;
  title: string;
  title_ar?: string;
  slug: string;
  short_description: string;
  short_description_ar?: string;
  description: string;
  description_ar?: string;
  image: string | null;
  video_url: string;
  categories: Category[];
  tags: Tag[];
  programs: ProgramSummary[];
  level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "ALL_LEVELS";
  delivery_mode: "ONSITE" | "ONLINE" | "HYBRID";
  duration_hours: number;
  duration_weeks: number | null;
  price: string;
  entrance_fee: string;
  is_published: boolean;
  components: FormationComponent[];
  created_at: string;
  updated_at: string;
  seasons?: Season[];
  [key: string]: unknown;
}

export interface StoreProduct {
  id: number;
  name: string;
  name_ar?: string;
  reference: string;
  image: string | null;
  description?: string;
  description_ar?: string;
  quantity: number;
  price: string;
  block_name?: string;
  subblock_name?: string;
  in_stock?: boolean;
  [key: string]: unknown;
}

export interface FormationComponent {
  id: number;
  product: number;
  product_name: string;
  product_name_ar?: string;
  product_reference: string;
  product_image: string | null;
  product_price: string;
  available_quantity: number;
  quantity: number;
  is_optional: boolean;
  note: string;
  note_ar?: string;
  [key: string]: unknown;
}

export interface SeasonComponentRow {
  product_id: number;
  product_name: string;
  product_reference: string;
  product_image: string | null;
  product_price: string;
  quantity_per_student: number;
  is_optional: boolean;
  note: string;
  available_quantity: number;
  confirmed_students: number;
  required_total: number;
  is_available: boolean;
  [key: string]: unknown;
}

export interface SeasonComponents {
  season: number;
  season_name: string;
  target_title: string;
  confirmed_students: number;
  components: SeasonComponentRow[];
  [key: string]: unknown;
}

export interface Program {
  id: number;
  title: string;
  title_ar?: string;
  slug: string;
  summary: string;
  summary_ar?: string;
  categories: Category[];
  description: string;
  description_ar?: string;
  image: string | null;
  price: string;
  entrance_fee: string;
  is_published: boolean;
  formations: Array<{
    id: number;
    title: string;
    title_ar?: string;
    slug: string;
    duration_hours: number;
    position: number;
    [key: string]: unknown;
  }>;
  created_at: string;
  updated_at: string;
  seasons?: Season[];
  [key: string]: unknown;
}

export interface Season {
  groups: SeasonGroup[];
  id: number;
  name: string;
  name_ar?: string;
  formation: number | null;
  program: number | null;
  target_title: string;
  target_title_ar?: string;
  starts_on: string;
  ends_on: string;
  capacity: number;
  planned_hours?: string | number;
  price_override: string | null;
  effective_price: string;
  effective_entrance_fee: string;
  status: "DRAFT" | "OPEN" | "STARTED" | "COMPLETED" | "CANCELLED";
  confirmed_count: number;
  remaining_places: number;
  is_under_capacity: boolean;
  force_started: boolean;
  started_at: string | null;
  started_by_name: string | null;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

export interface StudentProfile {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone_number: string;
  created_at: string;
  interests?: WishlistEntry[];
}

export interface WishlistEntry {
  id: number;
  formation: number | null;
  program: number | null;
  program_title?: string;
  program_title_ar?: string;
  program_slug?: string;
  formation_title: string;
  formation_title_ar?: string;
  formation_slug: string;
  created_at: string;
  [key: string]: unknown;
}

export type EnrollmentStatus =
  | "APPLIED"
  | "CONTACTED"
  | "SELECTED"
  | "PAYMENT_PENDING"
  | "ENTRANCE_PAID"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "REJECTED"
  | "WITHDRAWN"
  | "LEFT";

export interface Enrollment {
  group: number | null;
  group_name: string;
  season_starts_on: string;
  season_ends_on: string;
  certificate: CertificateLink | null;
  courses?: ProgramSummary[];
  id: number;
  student_id?: number;
  student_name: string;
  season: number;
  season_name: string;
  season_name_ar?: string;
  season_status?: Season["status"];
  formation_id?: number | null;
  program_id?: number | null;
  target_title: string;
  target_title_ar?: string;
  status: EnrollmentStatus;
  price_at_enrollment: string;
  entrance_fee_at_enrollment: string;
  entrance_fee_due: string;
  payment_status: "UNPAID" | "PARTIAL" | "ENTRANCE_PAID" | "PAID_IN_FULL";
  amount_paid: string;
  balance_due: string;
  is_fully_paid: boolean;
  applied_at: string;
  updated_at: string;
  internal_notes?: string;
  [key: string]: unknown;
}

export interface Payment {
  id: number;
  enrollment_id?: number;
  enrollment_summary: {
    id: number;
    student: string;
    season: string;
    season_ar?: string;
    target?: string;
    target_ar?: string;
    kind?: string;
  };
  amount: string;
  kind: "ENTRANCE_FEE" | "FULL" | "BALANCE" | "PAYMENT";
  method: "CASH" | "BANK_TRANSFER" | "CARD" | "OTHER";
  reference: string;
  note: string;
  received_at: string;
  received_by_name: string;
  proforma_url?: string;
  proforma_pdf_url?: string;
}

export interface ClassSession {
  group: number | null;
  group_name: string;
  teacher: number | null;
  teacher_name: string;
  substitute_teacher?: number | null;
  substitute_teacher_name?: string;
  hours: string | null;
  is_completed: boolean;
  target_title: string;
  id: number;
  season: number;
  season_name: string;
  season_name_ar?: string;
  session_number: number;
  date: string;
  starts_at: string | null;
  ends_at: string | null;
  topic: string;
  notes: string;
  created_at: string;
  updated_at?: string;
}

export interface Attendance {
  id: number;
  session: number;
  session_number: number;
  enrollment: number;
  enrollment_id?: number;
  student_name: string;
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
  note: string;
  marked_at: string;
  amount_paid?: string;
  balance_due?: string;
  payment_status?: "UNPAID" | "PARTIAL" | "ENTRANCE_PAID" | "PAID_IN_FULL";
  price_at_enrollment?: string;
  entrance_fee_at_enrollment?: string;
  enrollment_status?: EnrollmentStatus;
}

export interface ApiPage<T> {
  items: T[];
  count: number;
  next: string | null;
  previous: string | null;
}

export interface ApiUser {
  role: UserRole;
  profile: StudentProfile | null;
}

export interface SeasonGroup {
  [key: string]: unknown;
  id: number;
  season: number;
  name: string;
  name_ar?: string;
  capacity: number;
  status: "OPEN" | "ACTIVE" | "COMPLETED" | "CANCELLED";
  teacher: number | null;
  teacher_name: string;
  study_weekday: number | null;
  study_starts_at: string | null;
  study_ends_at: string | null;
  enrolled_count: number;
  remaining_places: number;
}

export interface CertificateLink {
  url: string;
  download_url: string;
  issued_at: string;
}

export interface LearningSession {
  id: number;
  session_number: number;
  date: string;
  starts_at: string | null;
  ends_at: string | null;
  topic: string;
  teacher_name: string;
  substitute_teacher_name?: string;
  updated_at?: string;
  group_name: string;
  is_completed: boolean;
  attendance: Attendance["status"] | null;
}

export interface LearningProgress {
  total_sessions: number;
  completed_sessions: number;
  progress_percent: number;
  attended_sessions: number;
  completed_hours: string;
  next_class: LearningSession | null;
  sessions: LearningSession[];
  certificate: CertificateLink | null;
}
