import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ModalFrame } from "./components/ModalFrame";
import {
  ArrowRight, ArrowUpRight, Award, Bell, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, CircleHelp, Clock3, Cpu, Download, Filter, GraduationCap,
  Layers3, LayoutDashboard, Mail, Menu, Phone, Play, Plus, Search,
  Users, X, ClipboardCheck, BookMarked, CalendarCheck,
  ChartNoAxesCombined, Edit3, Share2, Shield,
} from "lucide-react";
import { useI18n } from "./lib/i18n";
import { SiteHeader, SiteFooter } from "../../shared/SiteChrome";
import { exportTableToExcel } from "../../shared/exportExcel";
import { useAnchoredPopup } from "../../shared/useAnchoredPopup";
import { getAccount } from "../../shared/account";
import { PasswordChangeForm } from "../../shared/PasswordChange";
import Teachers, { SessionTeachingForm } from "./components/Teachers";
import { useTeachers } from "./lib/useTeachers";
import TaxonomyManager from "./components/TaxonomyManager";
import StudentProgress from "./components/StudentProgress";
import "./learning.css";
import { currentLanguage, localized, translate } from "../../shared/localizer";
import { api, errorMessage, mediaUrl } from "./lib/api";
import type {
  Attendance, Category, ClassSession, Enrollment, EnrollmentStatus, Formation,
  Payment, Program, Season, SeasonComponents, SeasonGroup, StoreProduct,
  StudentProfile, Tag, UserRole, WishlistEntry,
} from "./types/formations";

type View = "discover" | "programs" | "detail" | "program-detail" | "student" | "staff";
type DetailTarget = { kind: "formation" | "program"; slug: string };

function detailFromLocation(): DetailTarget | null {
  const match = window.location.pathname.match(/\/(?:courses|formations)\/(formation|program)\/([^/]+)\/?$/);
  if (match) return { kind: match[1] as DetailTarget["kind"], slug: decodeURIComponent(match[2]) };
  const query = new URLSearchParams(window.location.search);
  if (query.get("formation")) return { kind: "formation", slug: query.get("formation")! };
  if (query.get("program")) return { kind: "program", slug: query.get("program")! };
  return null;
}

function viewFromLocation(): View {
  const detail = detailFromLocation();
  if (detail) return detail.kind === "program" ? "program-detail" : "detail";
  const view = new URLSearchParams(window.location.search).get("view");
  return view === "programs" || view === "student" || view === "staff" ? view : "discover";
}

function downloadProformaPdf(payment: Payment) {
  if (!payment.proforma_pdf_url) return;
  const link = document.createElement("a");
  link.href = payment.proforma_pdf_url;
  link.download = `Learn-Me-receipt-${payment.id}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
type StaffPage = "overview" | "applications" | "seasons" | "students" | "attendance" | "catalogue" | "programs" | "teachers" | "workers";
type Toast = { kind: "success" | "error" | "info"; text: string };
type Editor =
  | { kind: "formation"; item?: Formation }
  | { kind: "program"; item?: Program }
  | { kind: "season"; item?: Season }
  | { kind: "student"; item?: StudentProfile }
  | { kind: "session" }
  | { kind: "payment"; item: Enrollment }
  | { kind: "enrollment" }
  | null;

const LEVELS = [
  { value: "", label: "All levels" },
  { value: "BEGINNER", label: "Beginner" },
  { value: "INTERMEDIATE", label: "Intermediate" },
  { value: "ADVANCED", label: "Advanced" },
  { value: "ALL_LEVELS", label: "All levels" },
] as const;

const DELIVERY_MODES = [
  { value: "ONSITE", label: "On-site" },
  { value: "ONLINE", label: "Online" },
  { value: "HYBRID", label: "Hybrid" },
] as const;

const ENROLLMENT_STATUSES: EnrollmentStatus[] = [
  "APPLIED", "CONTACTED", "SELECTED", "PAYMENT_PENDING", "ENTRANCE_PAID", "CONFIRMED",
  "IN_PROGRESS", "COMPLETED", "REJECTED", "WITHDRAWN", "LEFT",
];

const STATUS_LABELS: Record<string, string> = {
  APPLIED: "Pending review", CONTACTED: "Contacted", SELECTED: "Selected",
  PAYMENT_PENDING: "Payment pending", ENTRANCE_PAID: "Entrance fee paid", CONFIRMED: "Confirmed", IN_PROGRESS: "In progress",
  UNPAID: "Not paid", PARTIAL: "Part paid", PAID_IN_FULL: "Paid in full",
  ENTRANCE_FEE: "Entrance fee", FULL: "Total payment", BALANCE: "Balance", PAYMENT: "Payment",
  COMPLETED: "Completed", REJECTED: "Rejected", WITHDRAWN: "Withdrawn", LEFT: "Left",
  DRAFT: "Draft", OPEN: "Open", PUBLISHED: "Published", STARTED: "In progress",
  CANCELLED: "Cancelled", PRESENT: "Present", ABSENT: "Absent", LATE: "Late", EXCUSED: "Excused",
};

const CANCELLED_ENROLLMENTS = new Set(["REJECTED", "WITHDRAWN", "LEFT"]);

function seasonIncludesFormation(season: Season, formationId: string, programs: Program[]) {
  if (!formationId || formationId === "all") return true;
  if (season.formation && String(season.formation) === formationId) return true;
  if (!season.program) return false;
  const program = programs.find((item) => item.id === season.program);
  return Boolean(program?.formations.some((item) => String(item.id) === formationId));
}

function enrollmentMatchesFormation(item: Enrollment, formationId: string, seasons: Season[], programs: Program[]) {
  if (!formationId || formationId === "all") return true;
  if (item.courses?.length) return item.courses.some(course => String(course.id) === formationId);
  if (item.formation_id && String(item.formation_id) === formationId) return true;
  if (item.program_id) {
    const program = programs.find((entry) => entry.id === item.program_id);
    if (program?.formations.some((formation) => String(formation.id) === formationId)) return true;
  }
  const season = seasons.find((entry) => entry.id === item.season);
  return season ? seasonIncludesFormation(season, formationId, programs) : false;
}

function enrollmentMatchesProgram(item: Enrollment, programId: string) {
  if (!programId || programId === "all") return true;
  return String(item.program_id || "") === programId;
}

function isCancelledEnrollment(item: Enrollment) {
  return CANCELLED_ENROLLMENTS.has(item.status) || item.season_status === "CANCELLED";
}

function ExportExcelButton({ filename, headers, rows, sheetName = "Export", label = "Export Excel", className = "outline-btn", disabled = false }: {
  filename: string;
  headers: Array<string | number>;
  rows: unknown[][];
  sheetName?: string;
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  return <span className="excel-export-control" style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
    <button
      type="button"
      className={className}
      disabled={busy || disabled}
      onClick={async () => {
        if (busy) return;
        setBusy(true);
        setDone(false);
        setError("");
        try {
          await exportTableToExcel(filename, headers, rows, sheetName);
          setDone(true);
          window.setTimeout(() => setDone(false), 2500);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not export Excel file.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Download size={15} /> {busy ? "Exporting…" : done ? "Downloaded ✓" : label}
    </button>
    {error && <small role="alert" style={{ color: "#c0564f", fontSize: 11, maxWidth: 280 }}>{error}</small>}
  </span>;
}

async function fetchStoreProducts(): Promise<StoreProduct[]> {
  const token = localStorage.getItem("access") || localStorage.getItem("access_token");
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const products: StoreProduct[] = [];
  let url: string | null = "/store/api/products/?in_stock=true";
  let guard = 0;
  while (url && guard < 30) {
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error("Could not load store products.");
    const data = await response.json();
    if (Array.isArray(data)) {
      products.push(...data);
      url = null;
    } else {
      products.push(...(data.results || []));
      url = data.next;
    }
    guard += 1;
  }
  return products.sort((a, b) => a.name.localeCompare(b.name));
}

function SelectMenu({ value, onChange, options, placeholder = "Choose", label, compact, disabled }: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  label: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { triggerRef, panelRef, panelStyle, listStyle } = useAnchoredPopup({
    open,
    onClose: () => setOpen(false),
    minWidth: 240,
    preferredMaxHeight: 300,
  });
  const current = options.find((option) => option.value === value);
  const visible = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));

  return <div className={`select-menu ${compact ? "compact" : ""} ${disabled ? "disabled" : ""}`}>
    <button
      ref={triggerRef}
      type="button"
      className="select-menu-trigger"
      aria-label={label}
      aria-haspopup="listbox"
      aria-expanded={open}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        if (open) setOpen(false);
        else { setQuery(""); setOpen(true); }
      }}
    >
      <span>{current?.label || placeholder}</span>
      <ChevronDown size={15} />
    </button>
    {open && createPortal(
      <div ref={panelRef} className="select-menu-panel" role="listbox" aria-label={label} style={panelStyle}>
        {options.length > 5 && <input autoFocus style={{ flexShrink: 0 }} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search this list..." />}
        <div className="select-menu-options" style={listStyle}>
          {visible.map((option) => <button type="button" key={`${option.value}-${option.label}`} role="option" aria-selected={option.value === value} className={option.value === value ? "selected" : ""} onClick={() => { onChange(option.value); setOpen(false); }}>{option.label}</button>)}
          {!visible.length && <p>No matches in this list.</p>}
        </div>
      </div>,
      document.body,
    )}
  </div>;
}

function MultiSelectMenu({ values, onChange, options, placeholder = "Choose", label }: {
  values: string[];
  onChange: (values: string[]) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { triggerRef, panelRef, panelStyle, listStyle } = useAnchoredPopup({
    open,
    onClose: () => setOpen(false),
    minWidth: 260,
    preferredMaxHeight: 300,
  });
  const chosen = options.filter((option) => values.includes(option.value));
  const visible = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  const summary = chosen.length === 0
    ? placeholder
    : chosen.length <= 2
      ? chosen.map((option) => option.label).join(", ")
      : `${chosen.length} selected`;

  return <div className="select-menu multi-select">
    <button
      ref={triggerRef}
      type="button"
      className="select-menu-trigger"
      aria-label={label}
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={() => {
        if (open) setOpen(false);
        else { setQuery(""); setOpen(true); }
      }}
    >
      <span>{summary}</span>
      <ChevronDown size={15} />
    </button>
    {open && createPortal(
      <div ref={panelRef} className="select-menu-panel" role="listbox" aria-label={label} aria-multiselectable="true" style={panelStyle}>
        <input autoFocus style={{ flexShrink: 0 }} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search this list..." />
        <div className="select-menu-options" style={listStyle}>
          {visible.map((option) => {
            const selected = values.includes(option.value);
            return <button type="button" key={option.value} role="option" aria-selected={selected} className={selected ? "selected multi-selected" : ""} onClick={() => onChange(selected ? values.filter((value) => value !== option.value) : [...values, option.value])}>
              <span>{option.label}</span>
              {selected && <b aria-hidden="true">✓</b>}
            </button>;
          })}
          {!visible.length && <p>No matches in this list.</p>}
        </div>
        {values.length > 0 && <button type="button" className="multi-clear" onClick={() => onChange([])}>Clear all</button>}
      </div>,
      document.body,
    )}
  </div>;
}

const levelLabel = (value: string) => LEVELS.find((item) => item.value === value)?.label || value;
const deliveryModeLabel = (value: string) => DELIVERY_MODES.find((item) => item.value === value)?.label || value;
const statusClass = (value: string) => value.toLowerCase().replace(/_/g, "-");
const money = (value: string | number | null | undefined) => {
  const amount = Number(value || 0);
  return `${new Intl.NumberFormat("fr-DZ").format(Number.isFinite(amount) ? amount : 0)} DA`;
};
const dateLocale = () => (currentLanguage() === "ar" ? "ar-DZ" : currentLanguage() === "fr" ? "fr-FR" : "en-GB");
const dateLabel = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(value.includes("T") ? value : `${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });
};
const dateTimeLabel = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" });
};
const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function shareLink(path: string): string {
  return new URL(path, window.location.origin).href;
}
async function copyToClipboard(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}
const formationShareHref = (slug: string) => `/courses/formation/${slug}/`;
const programShareHref = (slug: string) => `/courses/program/${slug}/`;

function videoEmbedUrl(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.hostname.includes("youtu.be")) return `https://www.youtube-nocookie.com/embed/${url.pathname.slice(1)}`;
    if (url.hostname.includes("youtube.com")) {
      const parts = url.pathname.split("/").filter(Boolean);
      const id = url.searchParams.get("v") || parts[parts.length - 1];
      return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (url.hostname.includes("vimeo.com")) {
      const id = url.pathname.split("/").filter(Boolean).pop();
      return id && /^\d+$/.test(id) ? `https://player.vimeo.com/video/${id}` : null;
    }
  } catch {
    return null;
  }
  return null;
}

function allowedEnrollmentTransitions(status: EnrollmentStatus, isPaid: boolean, entranceCovered = false): EnrollmentStatus[] {
  const transitions: Record<EnrollmentStatus, EnrollmentStatus[]> = {
    APPLIED: ["CONTACTED", "SELECTED", "REJECTED", "WITHDRAWN"],
    CONTACTED: ["SELECTED", "REJECTED", "WITHDRAWN"],
    SELECTED: ["PAYMENT_PENDING", "REJECTED", "WITHDRAWN"],
    PAYMENT_PENDING: [...(entranceCovered && !isPaid ? (["ENTRANCE_PAID"] as EnrollmentStatus[]) : []), "REJECTED", "WITHDRAWN", ...(isPaid ? (["CONFIRMED"] as EnrollmentStatus[]) : [])],
    ENTRANCE_PAID: ["WITHDRAWN", "LEFT", ...(isPaid ? (["CONFIRMED"] as EnrollmentStatus[]) : [])],
    CONFIRMED: ["IN_PROGRESS", "LEFT", "COMPLETED"],
    IN_PROGRESS: ["LEFT", "COMPLETED"],
    COMPLETED: [], REJECTED: [], WITHDRAWN: [],
    LEFT: ["IN_PROGRESS"],
  };
  return transitions[status];
}

function canRecordPayment(item: Enrollment) {
  return Number(item.balance_due) > 0 && ["SELECTED", "PAYMENT_PENDING", "ENTRANCE_PAID", "CONFIRMED", "IN_PROGRESS"].includes(item.status);
}

function App() {
  const { lang, setLanguage } = useI18n();
  const [view, setView] = useState<View>(viewFromLocation);
  const [staffPage, setStaffPage] = useState<StaffPage>("overview");
  const [role, setRole] = useState<UserRole>("guest");
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [editor, setEditor] = useState<Editor>(null);
  const [taxonomy, setTaxonomy] = useState<"categories" | "tags" | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register" | null>(() => new URLSearchParams(window.location.search).has("signin") ? "login" : null);
  const [applyFormation, setApplyFormation] = useState<Formation | null>(null);
  const [applyProgram, setApplyProgram] = useState<Program | null>(null);

  const [formations, setFormations] = useState<Formation[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilters, setCategoryFilters] = useState<string[]>([]);
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [levelFilter, setLevelFilter] = useState("");
  const [sort, setSort] = useState("title");
  const [selected, setSelected] = useState<Formation | null>(null);
  const [selectedProgram, setSelectedProgram] = useState<Program | null>(null);
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(detailFromLocation);
  const [detailLoading, setDetailLoading] = useState(Boolean(detailTarget));
  const [detailError, setDetailError] = useState("");
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [programCategoryFilters, setProgramCategoryFilters] = useState<string[]>([]);
  const [programSearch, setProgramSearch] = useState("");
  const [interestBusy, setInterestBusy] = useState(false);
  const [activeTab, setActiveTab] = useState("Overview");

  const [wishlist, setWishlist] = useState<WishlistEntry[]>([]);
  const [myEnrollments, setMyEnrollments] = useState<Enrollment[]>([]);
  const [myPayments, setMyPayments] = useState<Payment[]>([]);
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [sessions, setSessions] = useState<ClassSession[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [applicationFilter, setApplicationFilter] = useState("ALL");
  const [attendanceSeasonId, setAttendanceSeasonId] = useState("");
  const [attendanceSessionId, setAttendanceSessionId] = useState("");

  const notify = useCallback((kind: Toast["kind"], text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast((current) => (current?.text === text ? null : current)), 4200);
  }, []);

  const loadPublicData = useCallback(async () => {
    setError("");
    const results = await Promise.allSettled([
      api.list<Formation>("/catalog/"),
      api.list<Program>("/programs/"),
      api.list<Category>("/categories/"),
      api.list<Tag>("/tags/"),
      api.list<Season>("/seasons/"),
    ]);
    if (results[0].status === "fulfilled") setFormations(results[0].value);
    else setError(errorMessage(results[0].reason));
    if (results[1].status === "fulfilled") setPrograms(results[1].value);
    if (results[2].status === "fulfilled") setCategories(results[2].value);
    if (results[3].status === "fulfilled") setTags(results[3].value);
    if (results[4].status === "fulfilled") setSeasons(results[4].value);
    setLoading(false);
  }, []);

  const detectRole = useCallback(async (): Promise<{ role: UserRole; profile: StudentProfile | null }> => {
    const account = await getAccount().catch(() => null);
    if (account?.is_staff) return { role: "worker", profile: null };
    if (!account?.authenticated) return { role: "guest", profile: null };
    try {
      return { role: "student", profile: await api.get<StudentProfile>("/students/me/") };
    } catch { /* workers and guests do not have a student profile */ }
    return { role: "guest", profile: null };
  }, []);

  const loadStudentData = useCallback(async () => {
    const [wish, applications, paymentRecords] = await Promise.allSettled([
      api.list<WishlistEntry>("/wishlist/"),
      api.list<Enrollment>("/enrollments/"),
      api.list<Payment>("/payments/"),
    ]);
    if (wish.status === "fulfilled") setWishlist(wish.value);
    if (applications.status === "fulfilled") setMyEnrollments(applications.value);
    if (paymentRecords.status === "fulfilled") setMyPayments(paymentRecords.value);
  }, []);

  const loadWorkerData = useCallback(async () => {
    const results = await Promise.allSettled([
      api.list<StudentProfile>("/students/"),
      api.list<Enrollment>("/enrollments/"),
      api.list<Payment>("/payments/"),
      api.list<ClassSession>("/sessions/"),
      api.list<Attendance>("/attendance/"),
      api.list<Season>("/seasons/"),
      api.list<Formation>("/catalog/"),
      api.list<Program>("/programs/"),
      api.list<Category>("/categories/"),
      api.list<Tag>("/tags/"),
    ]);
    const assign = <T,>(index: number, setter: (data: T[]) => void) => {
      const result = results[index];
      if (result.status === "fulfilled") setter(result.value as T[]);
    };
    assign<StudentProfile>(0, setStudents);
    assign<Enrollment>(1, setEnrollments);
    assign<Payment>(2, setPayments);
    assign<ClassSession>(3, setSessions);
    assign<Attendance>(4, setAttendance);
    assign<Season>(5, setSeasons);
    assign<Formation>(6, setFormations);
    assign<Program>(7, setPrograms);
    assign<Category>(8, setCategories);
    assign<Tag>(9, setTags);
  }, []);

  const refreshRole = useCallback(async (land = false) => {
    const account = await detectRole();
    setRole(account.role);
    setProfile(account.profile);
    const query = new URLSearchParams(window.location.search);
    if (land && account.role === "student" && (query.has("account") || query.has("signin"))) setView("student");
    if (land && account.role === "worker" && (query.has("workspace") || query.has("signin"))) setView("staff");
    if (account.role !== "guest") setAuthMode(null);
  }, [detectRole]);

  useEffect(() => {
    void loadPublicData();
    void refreshRole(true);
  }, [loadPublicData, refreshRole]);

  useEffect(() => {
    if (role === "student") void loadStudentData();
    if (role === "worker") void loadWorkerData();
  }, [role, loadStudentData, loadWorkerData]);

  useEffect(() => {
    const handlePop = () => {
      const target = detailFromLocation();
      setDetailTarget(target);
      setSelected(null);
      setSelectedProgram(null);
      setDetailLoading(Boolean(target));
      setDetailError("");
      setActiveTab("Overview");
      setView(viewFromLocation());
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  useEffect(() => {
    if (!detailTarget) return;
    let active = true;
    setDetailLoading(true);
    setDetailError("");
    const path = `/${detailTarget.kind === "program" ? "programs" : "catalog"}/${encodeURIComponent(detailTarget.slug)}/`;
    api.get<Formation | Program>(path).then(item => {
      if (!active) return;
      if (detailTarget.kind === "program") setSelectedProgram(item as Program);
      else setSelected(item as Formation);
    }).catch(err => { if (active) setDetailError(errorMessage(err)); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [detailTarget, detailAttempt]);

  const visibleFormations = useMemo(() => {
    const term = search.trim().toLowerCase();
    return formations.filter((formation) => {
      const matchesTerm = !term || [formation.title, formation.title_ar, formation.short_description, formation.short_description_ar, formation.description, formation.description_ar, ...formation.categories.flatMap((item) => [item.name, item.name_ar]), ...formation.tags.flatMap((item) => [item.name, item.name_ar])].join(" ").toLowerCase().includes(term);
      const matchesCategory = !categoryFilters.length || formation.categories.some((item) => categoryFilters.includes(String(item.id)));
      const matchesTag = !tagFilters.length || formation.tags.some((item) => tagFilters.includes(String(item.id)));
      const matchesLevel = !levelFilter || formation.level === levelFilter;
      return formation.is_published && matchesTerm && matchesCategory && matchesTag && matchesLevel;
    }).sort((a, b) => sort === "price-low" ? Number(a.price) - Number(b.price) : sort === "price-high" ? Number(b.price) - Number(a.price) : sort === "hours" ? a.duration_hours - b.duration_hours : a.title.localeCompare(b.title));
  }, [formations, search, categoryFilters, tagFilters, levelFilter, sort]);

  const visiblePrograms = programs.filter(program => program.is_published
    && (!programCategoryFilters.length || program.categories.some(category => programCategoryFilters.includes(String(category.id))))
    && [program.title, program.title_ar, program.summary, program.summary_ar, ...program.formations.map(course => course.title)].join(" ").toLowerCase().includes(programSearch.trim().toLowerCase()));
  const displayName = profile?.full_name || profile?.first_name || (role === "worker" ? "School staff" : "Learner");

  const go = (next: View) => {
    setDetailTarget(null);
    setView(next);
    const path = next === "discover" ? "/courses/" : `/courses/?view=${next}`;
    if (window.location.pathname + window.location.search !== path) window.history.pushState(null, "", path);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openDetail = (kind: DetailTarget["kind"], slug: string) => {
    setSelected(null);
    setSelectedProgram(null);
    setDetailLoading(true);
    setDetailError("");
    setDetailTarget({ kind, slug });
    setActiveTab("Overview");
    setView(kind === "program" ? "program-detail" : "detail");
    const path = kind === "program" ? programShareHref(slug) : formationShareHref(slug);
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const openFormation = (formation: { slug: string }) => openDetail("formation", formation.slug);
  const openProgram = (program: { slug: string }) => openDetail("program", program.slug);
  const closeFormation = () => go("discover");

  const shareFormation = async (formation: Formation) => {
    const url = shareLink(formationShareHref(formation.slug));
    const copied = await copyToClipboard(url);
    notify(copied ? "success" : "info", copied ? "Course link copied to your clipboard." : `Course link: ${url}`);
  };

  const shareProgram = async (program: Program) => {
    const url = shareLink(programShareHref(program.slug));
    const copied = await copyToClipboard(url);
    notify(copied ? "success" : "info", copied ? "Program link copied to your clipboard." : `Program link: ${url}`);
  };

  const runMutation = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await work();
      notify("success", success);
      await loadPublicData();
      if (role === "worker") await loadWorkerData();
      if (role === "student") await loadStudentData();
      return true;
    } catch (err) {
      notify("error", errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (username: string, password: string) => {
    setBusy(true);
    try {
      await api.login(username, password);
      if (new URLSearchParams(window.location.search).get("next") === "/account/") {
        window.location.assign("/account/");
        return;
      }
      await refreshRole(true);
      setAuthMode(null);
      notify("success", "You are signed in.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (payload: Record<string, string>) => {
    setBusy(true);
    try {
      await api.postAbsolute("/api/register/", { ...payload, phone: payload.phone_number, is_minor: payload.is_minor === "true", account_type: payload.account_type || "BOTH", customer_type: "INDIVIDUAL" });
      await api.login(payload.username, payload.password);
      if (new URLSearchParams(window.location.search).get("next") === "/account/") {
        window.location.assign("/account/");
        return;
      }
      await refreshRole(true);
      setAuthMode(null);
      notify("success", "Your account is ready. You can now learn and shop.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleInterest = async (kind: "formation" | "program", id: number) => {
    if (interestBusy) return;
    const existing = wishlist.find((item) => item[kind] === id);
    if (role !== "student") {
      notify("info", "Sign in with a student account to register your interest.");
      setAuthMode("register");
      return;
    }
    setInterestBusy(true);
    try {
      if (existing) {
        await api.delete(`/wishlist/${existing.id}/`);
        setWishlist((current) => current.filter((item) => item.id !== existing.id));
        notify("success", "Interest removed.");
      } else {
        const entry = await api.post<WishlistEntry>("/wishlist/", { [kind]: id });
        setWishlist((current) => [entry, ...current.filter(item => item.id !== entry.id)]);
        notify("success", "Your interest has been saved.");
      }
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setInterestBusy(false);
    }
  };
  const toggleWishlist = (formation: { id: number }) => toggleInterest("formation", formation.id);

  const applyToSeason = async (seasonId: number, groupId?: number) => {
    if (role !== "student") {
      notify("info", "Sign in with your student account before applying.");
      setAuthMode("login");
      return;
    }
    const ok = await runMutation(() => api.post("/enrollments/", { season: seasonId, group: groupId || null }), "Application submitted. Our team will contact you.");
    if (ok) {
      setApplyFormation(null);
      setApplyProgram(null);
      go("student");
    }
  };

  const pendingCount = enrollments.filter((item) => ["APPLIED", "CONTACTED", "SELECTED", "PAYMENT_PENDING"].includes(item.status)).length;
  const totalCapacity = seasons.reduce((sum, season) => sum + season.capacity, 0);
  const totalEnrolled = seasons.reduce((sum, season) => sum + season.confirmed_count, 0);
  const selectedCategories = categories.filter((category) => categoryFilters.includes(String(category.id)));
  const selectedTags = tags.filter((tag) => tagFilters.includes(String(tag.id)));
  const activeFilterCount = categoryFilters.length + tagFilters.length + (levelFilter ? 1 : 0);

  return <div className="app-shell formations-product" data-lang={lang} id="top">
    <SiteHeader current="formations" lang={lang} onLanguage={setLanguage} staff={role === "worker"} onLogin={() => setAuthMode("login")} />
    <div id="main-content">
    {view === "staff" && role === "worker" ? <StaffShell
      page={staffPage} setPage={setStaffPage} onExit={() => go("discover")} name={displayName}
      formations={formations} programs={programs} categories={categories} tags={tags} seasons={seasons}
      students={students} enrollments={enrollments} payments={payments} sessions={sessions} attendance={attendance}
      applicationFilter={applicationFilter} setApplicationFilter={setApplicationFilter}
      attendanceSeasonId={attendanceSeasonId} setAttendanceSeasonId={setAttendanceSeasonId}
      attendanceSessionId={attendanceSessionId} setAttendanceSessionId={setAttendanceSessionId}
      pendingCount={pendingCount} totalCapacity={totalCapacity} totalEnrolled={totalEnrolled}
      busy={busy} onEdit={setEditor} runMutation={runMutation} onRefresh={() => void runMutation(async () => undefined, "Data refreshed.")}
      onNotify={notify}
    /> : <>
      <nav className="lm-subnav" aria-label="Courses navigation">
        <button className={view === "discover" ? "active" : ""} onClick={() => go("discover")}>Courses</button>
        <button className={view === "programs" || view === "program-detail" ? "active" : ""} onClick={() => go("programs")}>Programs</button>
        {role === "student" && <button className={view === "student" ? "active" : ""} onClick={() => go("student")}>My learning</button>}
        {role === "worker" && <button className="lm-subnav-end" onClick={() => go("staff")}>Manage courses</button>}
      </nav>

      {view === "discover" && <main>
        <section className="lm-page-intro" data-no-translate>
          <small>{lang === "ar" ? "Learn Me / الدورات" : translate("Learn Me / Courses", lang)}</small>
          <h1>{lang === "ar" ? "تعلّم بالممارسة" : translate("Practical learning, at your level", lang)}</h1>
          <p>{lang === "ar" ? "تصفح دورات الإلكترونيات والتكنولوجيا، قارن المواضيع والرسوم، واختر موعدك القادم." : translate("Browse electronics and technology courses, compare topics and fees, and find your next session.", lang)}</p>
        </section>

        <section className="catalogue-section section-wrap" id="catalogue">
          <div className="catalogue-toolbar">
            <div className="search-box"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search courses, skills or topics..." />{search && <button onClick={() => setSearch("")}><X size={15} /></button>}</div>
            <button className={`filter-toggle ${showFilters ? "selected" : ""}`} onClick={() => setShowFilters(!showFilters)}><Filter size={17} /> Filters <span>{activeFilterCount}</span></button>
            <div className="sort-select"><span>Sort by</span><SelectMenu label="Sort formations" value={sort} onChange={setSort} options={[{ value: "title", label: "Name" }, { value: "price-low", label: "Price: low to high" }, { value: "price-high", label: "Price: high to low" }, { value: "hours", label: "Duration" }]} /></div>
          </div>
          {showFilters && <div className="filter-panel">
            <div><label>Categories</label><MultiSelectMenu label="Filter by categories" values={categoryFilters} onChange={setCategoryFilters} options={categories.map((category) => ({ value: String(category.id), label: localized(category, "name") }))} placeholder="All categories" /></div>
            <div><label>Tags</label><MultiSelectMenu label="Filter by tags" values={tagFilters} onChange={setTagFilters} options={tags.map((tag) => ({ value: String(tag.id), label: `#${localized(tag, "name")}` }))} placeholder="All tags" /></div>
            <div><label>Experience level</label><div className="filter-chips">{LEVELS.map((level) => <button key={level.value || "all"} className={levelFilter === level.value ? "chosen" : ""} onClick={() => setLevelFilter(level.value)}>{level.label}</button>)}</div></div>
            <button className="clear-filters" onClick={() => { setCategoryFilters([]); setLevelFilter(""); setTagFilters([]); setSearch(""); }}>Clear all</button>
          </div>}
          {(selectedCategories.length > 0 || selectedTags.length > 0) && <div className="selected-filters">
            {selectedCategories.length > 0 && <div className="selected-filter-row">
              <span className="selected-filter-label">Categories</span>
              <div className="selected-filter-chips">{selectedCategories.map((category) => <span className="selected-filter-chip" key={category.id}>{localized(category, "name")}<button type="button" aria-label={`Remove ${localized(category, "name")} filter`} onClick={() => setCategoryFilters((current) => current.filter((id) => id !== String(category.id)))}><X size={13} /></button></span>)}</div>
            </div>}
            {selectedTags.length > 0 && <div className="selected-filter-row">
              <span className="selected-filter-label">Tags</span>
              <div className="selected-filter-chips">{selectedTags.map((tag) => <span className="selected-filter-chip" key={tag.id}>#{localized(tag, "name")}<button type="button" aria-label={`Remove #${localized(tag, "name")} filter`} onClick={() => setTagFilters((current) => current.filter((id) => id !== String(tag.id)))}><X size={13} /></button></span>)}</div>
            </div>}
          </div>}
          {error && <div className="inline-error">{error}</div>}
          <div className="results-meta"><span><b>{loading ? "…" : visibleFormations.length}</b> courses</span></div>
          {visibleFormations.length ? <div className="formation-grid">{visibleFormations.map((formation) => <FormationCard key={formation.id} formation={formation} canSave={role !== "worker"} interestBusy={interestBusy} saved={wishlist.some((item) => item.formation === formation.id)} onOpen={() => openFormation(formation)} onSave={() => void toggleWishlist(formation)} onShare={() => void shareFormation(formation)} />)}</div> : !loading && <EmptyState title="No courses found" body="Try a different search or clear your filters." action={() => { setSearch(""); setCategoryFilters([]); setLevelFilter(""); setTagFilters([]); }} />}
        </section>
        <section className="why-section section-wrap" id="why"><div className="section-heading"><div><div className="eyebrow">THE LEARN ME WAY</div><h2>Knowledge is good.<br /><span>Knowing how is better.</span></h2></div><p className="heading-side">We believe the best way to learn is to get your hands busy, ask better questions, and turn ideas into things that work.</p></div><div className="why-grid"><WhyCard icon={<Cpu />} number="01" title="Learn by doing" text="Work with real tools, components and technology—not just slides." /><WhyCard icon={<Users />} number="02" title="Learn together" text="Grow with supportive instructors and a community of curious minds." /><WhyCard icon={<Award />} number="03" title="Build confidence" text="Finish with practical projects that show what you can do." /></div></section>
      </main>}

      {view === "programs" && <main className="inner-page section-wrap">
        <div className="breadcrumb"><button onClick={() => go("discover")}>Home</button><ChevronRight size={14} /> Programs</div>
        <div className="page-intro"><div className="eyebrow">LEARNING JOURNEYS</div><h1>Go beyond a single <span>course.</span></h1><p>Programs connect courses into a clear path, so every new skill builds on the last.</p></div>
        <div className="catalogue-toolbar">
          <div className="search-box"><Search size={18} /><input aria-label="Search programs" value={programSearch} onChange={event => setProgramSearch(event.target.value)} placeholder="Search programs..." /></div>
          <MultiSelectMenu label="Filter programs by categories" values={programCategoryFilters} onChange={setProgramCategoryFilters} options={categories.map(category => ({ value: String(category.id), label: localized(category, "name") }))} placeholder="All categories" />
          {(programCategoryFilters.length > 0 || programSearch) && <button className="text-btn" onClick={() => { setProgramCategoryFilters([]); setProgramSearch(""); }}>Clear filters</button>}
        </div>
        <div className="results-meta"><span><b>{loading ? "…" : visiblePrograms.length}</b> programs</span></div>
        {visiblePrograms.length ? <div className="program-grid">{visiblePrograms.map(program => <ProgramCard key={program.id} program={program} onOpen={() => openProgram(program)} onOpenCourse={openFormation} onShare={() => void shareProgram(program)} canSave={role !== "worker"} saved={wishlist.some(item => item.program === program.id)} interestBusy={interestBusy} onSave={() => void toggleInterest("program", program.id)} />)}</div> : !loading && <EmptyState title="No programs found" body="Try another category or search. Published programs will appear here." action={() => { setProgramCategoryFilters([]); setProgramSearch(""); }} />}
      </main>}

      {(view === "detail" || view === "program-detail") && (detailLoading || detailError) && <main className="inner-page section-wrap">
        {detailLoading ? <p role="status">Loading details…</p> : <div role="alert"><p>{detailError}</p><button className="outline-btn" onClick={() => setDetailAttempt(attempt => attempt + 1)}>Retry</button></div>}
        <button className="text-btn" onClick={() => go(view === "program-detail" ? "programs" : "discover")}>Back to courses</button>
      </main>}

      {view === "program-detail" && selectedProgram && !detailLoading && !detailError && <ProgramDetail
        program={selectedProgram} onBack={() => go("programs")} onOpenCourse={openFormation}
        onApply={() => setApplyProgram(selectedProgram)} onShare={() => void shareProgram(selectedProgram)}
        saved={wishlist.some(item => item.program === selectedProgram.id)} canSave={role !== "worker"}
        interestBusy={interestBusy} onSave={() => void toggleInterest("program", selectedProgram.id)}
      />}

      {view === "detail" && selected && !detailLoading && !detailError && <FormationDetail
        formation={selected}
        seasons={selected.seasons || []}
        programs={programs}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        saved={wishlist.some((item) => item.formation === selected.id)}
        onBack={closeFormation}
        onApply={() => setApplyFormation(selected)}
        onSave={() => void toggleWishlist(selected)}
        onShare={() => void shareFormation(selected)}
        canSave={role !== "worker"}
        interestBusy={interestBusy}
        onOpenProgram={openProgram}
      />}

      {view === "student" && role === "student" && <StudentPortal
        profile={profile}
        enrollments={myEnrollments}
        payments={myPayments}
        wishlist={wishlist}
        formations={formations}
        programs={programs}
        onOpenProgram={openProgram}
        onOpen={openFormation}
        onBrowse={() => go("discover")}
        onRemove={(entry) => void toggleInterest(entry.program ? "program" : "formation", (entry.program || entry.formation)!)}
      />}

    </>}
    </div>
    <SiteFooter lang={lang} />

    {authMode && <AuthModal mode={authMode} busy={busy} onClose={() => setAuthMode(null)} onLogin={handleLogin} onRegister={handleRegister} onSwitch={() => setAuthMode(authMode === "login" ? "register" : "login")} />}
    {(applyFormation || applyProgram) && <ApplyModal target={(applyProgram || applyFormation)!} isProgram={Boolean(applyProgram)} seasons={((applyProgram || applyFormation)?.seasons || []).filter(season => season.status === "OPEN" && season.remaining_places > 0 && !myEnrollments.some(enrollment => enrollment.season === season.id))} busy={busy} needsAccount={role !== "student"} onClose={() => { setApplyFormation(null); setApplyProgram(null); }} onApply={applyToSeason} onLogin={() => { setApplyFormation(null); setApplyProgram(null); setAuthMode("login"); }} />}
    {editor?.kind === "formation" && <FormationEditor item={editor.item} categories={categories} tags={tags} busy={busy} onClose={() => setEditor(null)} onManageCategories={() => setTaxonomy("categories")} onManageTags={() => setTaxonomy("tags")} onSave={(payload) => runMutation(() => editor.item ? api.patch(`/catalog/${editor.item.slug}/`, payload) : api.post("/catalog/", payload), editor.item ? "Course updated." : "Course created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {editor?.kind === "program" && <ProgramEditor item={editor.item} formations={formations} categories={categories} busy={busy} onClose={() => setEditor(null)} onManageCategories={() => setTaxonomy("categories")} onSave={(payload) => runMutation(() => editor.item ? api.patch(`/programs/${editor.item.slug}/`, payload) : api.post("/programs/", payload), editor.item ? "Program updated." : "Program created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {taxonomy && <ModalFrame title={taxonomy === "categories" ? "Manage categories" : "Manage tags"} wide onClose={() => setTaxonomy(null)}><TaxonomyManager kind={taxonomy} items={taxonomy === "categories" ? categories : tags} runMutation={runMutation} /></ModalFrame>}
    {editor?.kind === "season" && <SeasonEditor item={editor.item} formations={formations} programs={programs} busy={busy} onClose={() => setEditor(null)} onSave={(payload) => runMutation(() => editor.item ? api.patch(`/seasons/${editor.item.id}/`, payload) : api.post("/seasons/", payload), editor.item ? "Season updated." : "Season created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {editor?.kind === "student" && <StudentEditor item={editor.item} busy={busy} onClose={() => setEditor(null)} onSave={(payload) => runMutation(() => editor.item ? api.patch(`/students/${editor.item.id}/`, payload) : api.post("/students/", payload), editor.item ? "Student updated." : "Student account created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {editor?.kind === "session" && <SessionEditor seasons={seasons.filter(season => ["DRAFT", "OPEN", "STARTED"].includes(season.status))} busy={busy} onClose={() => setEditor(null)} onSave={(payload) => runMutation(() => api.post("/sessions/", payload), "Class session created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {editor?.kind === "payment" && <PaymentEditor enrollment={editor.item} busy={busy} onClose={() => setEditor(null)} onSave={(payload) => runMutation(() => api.post("/payments/", payload), "Payment recorded.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {editor?.kind === "enrollment" && <EnrollmentEditor students={students} seasons={seasons.filter((season) => season.status === "OPEN")} busy={busy} onClose={() => setEditor(null)} onSave={(payload) => runMutation(() => api.post("/enrollments/", payload), "Application created.").then((ok) => { if (ok) setEditor(null); return ok; })} />}
    {toast && <div className="toast"><CheckCircle2 size={18} />{toast.text}<button onClick={() => setToast(null)}><X size={15} /></button></div>}
  </div>;
}

function InterestButton({ saved, busy, onClick }: { saved: boolean; busy: boolean; onClick: () => void }) {
  return <button className={`outline-btn interest-button ${saved ? "saved-outline" : ""}`} type="button" aria-pressed={saved} disabled={busy} onClick={onClick}><BookMarked size={16} />{saved ? "Interested" : "I'm interested"}</button>;
}

function FormationCard({ formation, saved, onOpen, onSave, onShare, canSave = false, interestBusy }: { formation: Formation; saved: boolean; onOpen: () => void; onSave: () => void; onShare: () => void; canSave?: boolean; interestBusy: boolean }) {
  const category = localized(formation.categories[0], "name") || "Formation";
  return <article className={`formation-card ${!formation.image ? "formation-text-card" : ""}`}>
    <div className={`card-image ${!formation.image ? "no-photo" : ""}`}>
      {formation.image && <button type="button" className="formation-image-link" onClick={onOpen} aria-label={`View ${localized(formation, "title")}`}><img src={mediaUrl(formation.image)} alt={localized(formation, "title")} loading="lazy" /></button>}
      <span className="image-category">{category}</span>
    </div>
    <div className="card-content">
      <div className="card-meta"><span className={`level-dot ${formation.level.toLowerCase()}`}></span>{levelLabel(formation.level)}<span className="meta-sep">·</span><Clock3 size={13} />{formation.duration_hours} hours<span className="meta-sep">·</span><span className="delivery-pill">{deliveryModeLabel(formation.delivery_mode || "ONSITE")}</span></div>
      <h3><button type="button" className="formation-title-link" onClick={onOpen}>{localized(formation, "title")}</button></h3>
      <p>{localized(formation, "short_description") || localized(formation, "description")}</p>
      {canSave && <InterestButton saved={saved} busy={interestBusy} onClick={onSave} />}
      <div className="tag-row">{formation.tags.slice(0, 3).map((tag) => <span key={tag.id}>#{localized(tag, "name")}</span>)}</div>
      {formation.teacher_name && <p><span>Teacher</span>: <span data-no-translate>{formation.teacher_name}</span></p>}
      <div className="card-footer"><div><small>COURSE PRICE</small><strong>{money(formation.price)}</strong>{Number(formation.entrance_fee) > 0 && <small>Entrance {money(formation.entrance_fee)}</small>}</div><div className="card-footer-actions"><button className="card-share" type="button" onClick={onShare} aria-label={`Share ${localized(formation, "title")}`} title="Copy shareable link"><Share2 size={16} /></button><button className="card-arrow" onClick={onOpen} aria-label={`View ${localized(formation, "title")}`}><ArrowUpRight size={19} /></button></div></div>
    </div>
  </article>;
}

function ProgramCard({ program, onOpen, onOpenCourse, onShare, saved, onSave, canSave, interestBusy }: { program: Program; onOpen: () => void; onOpenCourse: (course: { slug: string }) => void; onShare: () => void; saved: boolean; onSave: () => void; canSave: boolean; interestBusy: boolean }) {
  return <article id={`program-${program.id}`} className={`program-card ${!program.image ? "program-text-card" : ""}`}>
    {program.image && <button type="button" className="program-image program-image-link" onClick={onOpen} aria-label={`View ${localized(program, "title")}`}><img src={mediaUrl(program.image)} alt={localized(program, "title")} loading="lazy" /></button>}
    <div className="program-body">
      <div className="program-level">{program.formations.length} courses</div>
      <div className="tag-row">{program.categories.map(category => <span key={category.id}>{localized(category, "name")}</span>)}</div>
      <h2><button type="button" className="formation-title-link" onClick={onOpen}>{localized(program, "title")}</button></h2>
      <h4>{money(program.price)}</h4>
      <p>{localized(program, "summary") || "A structured path built from related courses."}</p>
      <div className="program-members">{program.formations.map((item, index) => <button key={item.id} onClick={() => onOpenCourse(item)}><span>{String(index + 1).padStart(2, "0")}</span>{localized(item, "title")}<ArrowUpRight size={14} /></button>)}</div>
      <div className="detail-cta"><button className="btn btn-primary" onClick={onOpen}>View program <ArrowRight size={16} /></button>{canSave && <InterestButton saved={saved} busy={interestBusy} onClick={onSave} />}</div>
      <div className="program-price"><div><small>PROGRAM PRICE</small><strong>{money(program.price)}</strong></div><button className="card-share" type="button" onClick={onShare} aria-label={`Share ${localized(program, "title")}`} title="Copy shareable link"><Share2 size={15} /> Share</button></div>
    </div>
  </article>;
}

function PublicSeasons({ seasons }: { seasons: Season[] }) {
  return seasons.length ? <div className="public-season-list">{seasons.map(season => <div className="season-mini" key={season.id}>
    <b>{localized(season, "name")}</b>
    <span className={`status-badge ${statusClass(season.status)}`}>{season.status === "STARTED" ? "Active · In progress" : "Upcoming · Applications open"}</span>
    <span>{dateLabel(season.starts_on)} – {dateLabel(season.ends_on)}</span>
    <small>{season.status === "OPEN" ? `${season.remaining_places} places left · ` : ""}{money(season.effective_price)}</small>
  </div>)}</div> : <p className="muted">No active or upcoming seasons yet. Mark your interest and check back for new dates.</p>;
}

function ProgramDetail({ program, onBack, onOpenCourse, onApply, onShare, saved, onSave, canSave, interestBusy }: {
  program: Program; onBack: () => void; onOpenCourse: (course: { slug: string }) => void;
  onApply: () => void; onShare: () => void; saved: boolean; onSave: () => void; canSave: boolean; interestBusy: boolean;
}) {
  const seasons = program.seasons || [];
  const canApply = seasons.some(season => season.status === "OPEN" && season.remaining_places > 0) && program.formations.length > 0;
  return <main className="detail-page program-detail-page"><div className="section-wrap">
    <div className="breadcrumb"><button onClick={onBack}>Programs</button><ChevronRight size={14} />{localized(program, "title")}</div>
    <div className="detail-hero">
      <div className="detail-copy">
        <div className="detail-label">{program.categories.map(category => <span key={category.id}>{localized(category, "name")}</span>)}</div>
        <h1>{localized(program, "title")}</h1>
        <p>{localized(program, "summary")}</p>
        <div className="detail-stats"><span><BookOpen />{program.formations.length} courses</span><span><Clock3 />{program.formations.reduce((total, course) => total + course.duration_hours, 0)} total hours</span></div>
        <div className="detail-cta">
          <button className="btn btn-primary" disabled={!canApply} onClick={onApply}>Apply for this program <ArrowRight size={17} /></button>
          {canSave && <InterestButton saved={saved} busy={interestBusy} onClick={onSave} />}
          <button className="outline-btn" onClick={onShare}><Share2 size={16} /> Share</button>
        </div>
        <p className="program-application-note">One program application includes all {program.formations.length} courses listed below.</p>
      </div>
      <div className={`detail-visual ${!program.image ? "detail-no-photo" : ""}`}>
        {program.image && <img src={mediaUrl(program.image)} alt={localized(program, "title")} />}
        <div className="detail-price"><small>PROGRAM FEE</small><strong>{money(program.price)}</strong><span>{Number(program.entrance_fee) > 0 ? `Entrance fee ${money(program.entrance_fee)} · the rest can be paid later` : "Includes all program courses"}</span></div>
      </div>
    </div>
    <div className="detail-layout">
      <div className="detail-main">
        <section className="detail-tab-content"><h2>About this program</h2><p className="full-description">{localized(program, "description") || localized(program, "summary")}</p></section>
        <section className="detail-tab-content"><h2>Courses in this program</h2>
          <div className="program-members">{program.formations.map((course, index) => <button key={course.id} onClick={() => onOpenCourse(course)}><span>{String(index + 1).padStart(2, "0")}</span><strong>{localized(course, "title")}</strong><small>{course.duration_hours} hours</small><ArrowUpRight size={16} /></button>)}</div>
          {!program.formations.length && <p>The course list will be announced soon.</p>}
        </section>
      </div>
      <aside className="detail-aside"><div className="aside-card"><div className="aside-heading"><CalendarCheck size={19} /><b>Active & upcoming seasons</b></div><PublicSeasons seasons={seasons} /><button className="btn btn-primary full-btn" disabled={!canApply} onClick={onApply}>Apply for this program</button></div></aside>
    </div>
  </div></main>;
}

function FormationDetail({ formation, seasons, programs, activeTab, setActiveTab, onBack, onApply, onSave, onShare, saved, canSave, interestBusy, onOpenProgram }: {
  formation: Formation; seasons: Season[]; programs: Program[]; activeTab: string; setActiveTab: (value: string) => void;
  onBack: () => void; onApply: () => void; onSave: () => void; onShare: () => void; saved: boolean; canSave: boolean;
  interestBusy: boolean; onOpenProgram: (program: { slug: string }) => void;
}) {
  const program = programs.find((item) => item.formations.some((link) => link.id === formation.id));
  const embed = videoEmbedUrl(formation.video_url);
  const canApply = seasons.some(season => season.status === "OPEN" && season.remaining_places > 0);
  return <main className="detail-page"><div className="section-wrap">
    <div className="breadcrumb"><button onClick={onBack}>Formations</button><ChevronRight size={14} />{localized(formation.categories[0], "name") || "Courses"}<ChevronRight size={14} />{localized(formation, "title")}</div>
    <div className="detail-hero">
      <div className="detail-copy">
        <div className="detail-label"><span>{localized(formation.categories[0], "name") || "Course"}</span><span>{levelLabel(formation.level)}</span><span>{deliveryModeLabel(formation.delivery_mode || "ONSITE")}</span></div>
        <h1>{localized(formation, "title")}</h1>
        <p>{localized(formation, "short_description")}</p>
        <div className="detail-stats"><span><Clock3 />{formation.duration_hours} total hours</span><span><CalendarDays />{formation.duration_weeks ? `${formation.duration_weeks} weeks` : "Flexible weeks"}</span><span><GraduationCap />Practical projects</span></div>
        <div className="detail-cta"><button className="btn btn-primary" disabled={!canApply} onClick={onApply}>Apply for this course <ArrowRight size={17} /></button>{canSave && <InterestButton saved={saved} busy={interestBusy} onClick={onSave} />}<button className="outline-btn" onClick={onShare}><Share2 size={16} /> Share</button></div>
      </div>
      <div className={`detail-visual ${!formation.image ? "detail-no-photo" : ""}`}>
        {formation.image && <img src={mediaUrl(formation.image)} alt={localized(formation, "title")} />}
        <div className="detail-price"><small>FORMATION FEE</small><strong>{money(formation.price)}</strong><span>{Number(formation.entrance_fee) > 0 ? `Entrance fee ${money(formation.entrance_fee)} · the rest can be paid later` : "Reviewed by the school team"}</span></div>
        {embed ? <a className="video-play" href={formation.video_url} target="_blank" rel="noreferrer"><Play size={20} fill="currentColor" /> Watch introduction</a> : formation.video_url ? <a className="video-play" href={formation.video_url} target="_blank" rel="noreferrer"><Play size={20} /> Watch introduction</a> : null}
      </div>
    </div>
    <div className="detail-layout">
      <div className="detail-main">
        <div className="detail-tabs">{["Overview", "Topics", "Kit", "Seasons"].map((tab) => <button key={tab} className={activeTab === tab ? "active" : ""} onClick={() => setActiveTab(tab)}>{tab}</button>)}</div>
        {activeTab === "Overview" && <div className="detail-tab-content"><h2>About this course</h2><p className="full-description">{localized(formation, "description")}</p>{program && <div className="belongs-program"><Layers3 size={21} /><div><small>PART OF A LEARNING PATH</small><button className="text-btn" onClick={() => onOpenProgram(program)}>{localized(program, "title")} <ArrowRight size={16} /></button><span>{program.formations.length} courses · {money(program.price)}</span></div></div>}</div>}
        {activeTab === "Topics" && <div className="detail-tab-content"><h2>Categories and tags</h2><div className="tag-row">{formation.categories.map((item) => <span key={item.id}>{localized(item, "name")}</span>)}{formation.tags.map((item) => <span key={item.id}>#{localized(item, "name")}</span>)}</div>{!formation.categories.length && !formation.tags.length && <p>Topics will appear here when the school adds them.</p>}</div>}
        {activeTab === "Kit" && <div className="detail-tab-content"><h2>Included component kit</h2>{formation.components?.length ? <><p>These store products are part of the learning kit for this course. You can buy them from the school store.</p><div className="kit-public-list">{formation.components.map((component) => <div className="kit-public-row" key={component.id}>{component.product_image ? <img src={mediaUrl(component.product_image)} alt="" /> : <div className="image-fallback"><Layers3 size={18} /></div>}<div><b>{localized(component, "product_name")}</b><span>{component.product_reference} · {component.quantity} unit{component.quantity > 1 ? "s" : ""} per student{component.is_optional ? " · optional" : ""}</span>{localized(component, "note") && <small>{localized(component, "note")}</small>}</div><strong>{money(component.product_price)}</strong><a className="text-btn" href="/store/" target="_blank" rel="noreferrer">Open store <ArrowUpRight size={14} /></a></div>)}</div></> : <p>No component kit has been linked to this course yet.</p>}</div>}
        {activeTab === "Seasons" && <div className="detail-tab-content"><h2>Active & upcoming seasons</h2><PublicSeasons seasons={seasons} /></div>}
      </div>
      <aside className="detail-aside"><div className="aside-card"><div className="aside-heading"><CalendarCheck size={19} /><b>Active & upcoming seasons</b></div><PublicSeasons seasons={seasons} /><button className="btn btn-primary full-btn" disabled={!canApply} onClick={onApply}>Apply now <ArrowRight size={16} /></button></div><div className="aside-help"><CircleHelp size={19} /><div><b>Need help choosing?</b><span>Our team can help you find the right level.</span></div></div></aside>
    </div>
  </div></main>;
}

function StudentPortal({ profile, enrollments, payments, wishlist, formations, programs, onOpen, onOpenProgram, onBrowse, onRemove }: {
  profile: StudentProfile | null; enrollments: Enrollment[]; payments: Payment[]; wishlist: WishlistEntry[]; formations: Formation[];
  onOpen: (formation: Formation) => void; onBrowse: () => void; onRemove: (entry: WishlistEntry) => void;
  programs: Program[]; onOpenProgram: (program: Program) => void;
}) {
  const [tab, setTab] = useState("My progress");
  const name = profile?.full_name || profile?.username || "learner";
  const balance = enrollments.reduce((sum, item) => sum + Number(item.balance_due || 0), 0);
  return <main className="portal-page section-wrap">
    <div className="portal-welcome"><div><div className="eyebrow">YOUR LEARNING SPACE</div><h1>Welcome back, <span>{name.split(" ")[0]}.</span></h1><p>Track applications, saved courses and payments.</p></div><div className="portal-quick"><span className="avatar large">{name.slice(0, 1)}</span><div><b>{name}</b><small>{profile?.email}</small></div></div></div>
    <div className="profile-strip"><span><Mail size={15} />{profile?.email || "—"}</span><span><Phone size={15} />{profile?.phone_number || "—"}</span><span><BookMarked size={15} />Student account</span></div>
    <div className="portal-stats four">
      <div><span className="stat-icon blue"><BookOpen /></span><small>APPLICATIONS</small><b>{enrollments.length}</b></div>
      <div><span className="stat-icon orange"><CalendarDays /></span><small>PAYMENTS</small><b>{payments.length}</b></div>
      <div><span className="stat-icon green"><BookMarked /></span><small>SAVED</small><b>{wishlist.length}</b></div>
      <div><span className="stat-icon orange"><ChartNoAxesCombined /></span><small>BALANCE</small><b>{money(balance)}</b></div>
    </div>
    <div className="portal-content">
      <div className="portal-tabs">{["My progress", "My applications", "My interests", "Payments", "Account"].map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div>
      {tab === "My progress" && <div className="learning-cards">{enrollments.length ? enrollments.map(item => <StudentProgress key={item.id} enrollment={item} />) : <EmptyState title="Your learning journey starts here" body="Explore our courses and apply for the one that interests you." action={onBrowse} />}</div>}
      {tab === "Account" && <PasswordChangeForm />}
      {tab === "My applications" && <div className="application-list">{enrollments.length ? enrollments.map((item) => {
        const formation = formations.find((entry) => entry.id === item.formation_id);
        const program = programs.find(entry => entry.id === item.program_id);
        return <div className="application-row" key={item.id}>{formation?.image ? <img src={mediaUrl(formation.image)} alt="" /> : <div className="image-fallback" style={{ width: 66, height: 55, borderRadius: 7 }}><BookOpen size={16} /></div>}<div className="application-info"><b>{localized(item, "target_title")}</b><span>{localized(item, "season_name")}</span><small>Applied {dateTimeLabel(item.applied_at)} · paid {money(item.amount_paid)}</small>{item.program_id && <div className="application-courses"><small>Included courses</small><ul>{item.courses?.map(course => <li key={course.id}><a href={formationShareHref(course.slug)}>{localized(course, "title")}</a></li>)}</ul></div>}</div><span className={`status-badge ${statusClass(item.status)}`}>{STATUS_LABELS[item.status]}</span>{formation && <button className="icon-btn" onClick={() => onOpen(formation)} aria-label="View course"><ArrowUpRight size={17} /></button>}{program && <button className="icon-btn" onClick={() => onOpenProgram(program)} aria-label="View program"><ArrowUpRight size={17} /></button>}</div>;
      }) : <EmptyState title="Your learning journey starts here" body="Explore our courses and apply for the one that interests you." action={onBrowse} />}</div>}
      {tab === "My interests" && <div className="saved-grid">{wishlist.length ? wishlist.map((item) => {
        const formation = formations.find((entry) => entry.id === item.formation);
        const program = programs.find(entry => entry.id === item.program);
        return <div className="saved-item" key={item.id}>{formation?.image || program?.image ? <img src={mediaUrl(formation?.image || program?.image)} alt="" /> : <div className="image-fallback" style={{ width: 65, height: 55 }}><BookOpen size={16} /></div>}<div><b>{localized(item, item.program ? "program_title" : "formation_title")}</b><small>{item.program ? "Program" : "Course"} · Interested since {dateTimeLabel(item.created_at)}</small>{formation && <button onClick={() => onOpen(formation)}>View course <ArrowRight size={14} /></button>}{program && <button onClick={() => onOpenProgram(program)}>View program <ArrowRight size={14} /></button>}</div><button className="icon-btn" onClick={() => onRemove(item)} aria-label="Remove interest"><X size={16} /></button></div>;
      }) : <EmptyState title="No interests yet" body="Mark the courses and programs you’re interested in and find them here." action={onBrowse} />}</div>}
      {tab === "Payments" && <div className="table-scroll">{payments.length ? <table><thead><tr><th>SEASON</th><th>AMOUNT</th><th>TYPE</th><th>METHOD</th><th>RECEIVED</th></tr></thead><tbody>{payments.map((payment) => <tr key={payment.id}><td><b>{localized(payment.enrollment_summary, "season") || "Payment"}</b></td><td>{money(payment.amount)}</td><td>{STATUS_LABELS[payment.kind] || payment.kind}</td><td>{payment.method.replace(/_/g, " ")}</td><td>{dateTimeLabel(payment.received_at)}</td></tr>)}</tbody></table> : <EmptyState title="No payments yet" body="Payments recorded by the school will appear here." action={onBrowse} />}</div>}
    </div>
  </main>;
}

function StaffShell(props: {
  page: StaffPage; setPage: (page: StaffPage) => void; onExit: () => void; name: string;
  formations: Formation[]; programs: Program[]; categories: Category[]; tags: Tag[]; seasons: Season[];
  students: StudentProfile[]; enrollments: Enrollment[]; payments: Payment[]; sessions: ClassSession[]; attendance: Attendance[];
  applicationFilter: string; setApplicationFilter: (value: string) => void;
  attendanceSeasonId: string; setAttendanceSeasonId: (value: string) => void;
  attendanceSessionId: string; setAttendanceSessionId: (value: string) => void;
  pendingCount: number; totalCapacity: number; totalEnrolled: number; busy: boolean;
  onEdit: (editor: Editor) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean>;
  onRefresh: () => void; onNotify: (kind: Toast["kind"], text: string) => void;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isSuperuser, setIsSuperuser] = useState(false);
  useEffect(() => { void fetch("/api/account/", { credentials: "same-origin", headers: { Accept: "application/json" } }).then(r => r.json()).then(d => setIsSuperuser(!!d?.is_superuser)).catch(() => undefined); }, []);
  const nav: Array<[StaffPage, string, typeof LayoutDashboard]> = [
    ["overview", "Overview", LayoutDashboard],
    ["catalogue", "Courses", BookOpen],
    ["programs", "Programs", Layers3],
    ["seasons", "Seasons", CalendarDays],
    ["students", "Students", Users],
    ["applications", "Applications", ClipboardCheck],
    ["attendance", "Classes", CalendarCheck],
    ["teachers", "Teachers & hours", Users],
    ...(isSuperuser ? [["workers", "Workers", Shield] as [StaffPage, string, typeof LayoutDashboard]] : []),
  ];
  const titles: Record<StaffPage, string> = { overview: "Overview", applications: "Applications", seasons: "Seasons", students: "Students", attendance: "Classes", catalogue: "Courses", programs: "Programs", teachers: "Teachers & hours", workers: "Workers" };
  const primary = () => {
    if (props.page === "catalogue") props.onEdit({ kind: "formation" });
    else if (props.page === "programs") props.onEdit({ kind: "program" });
    else if (props.page === "seasons") props.onEdit({ kind: "season" });
    else if (props.page === "students") props.onEdit({ kind: "student" });
    else if (props.page === "attendance") props.onEdit({ kind: "session" });
    else if (props.page === "applications") props.onEdit({ kind: "enrollment" });
    else if (props.page === "workers") { window.dispatchEvent(new CustomEvent("lm:add-worker")); }
    else props.onEdit({ kind: "season" });
  };
  const primaryLabel = props.page === "catalogue" ? "Add course" : props.page === "programs" ? "Add program" : props.page === "students" ? "Add student" : props.page === "attendance" ? "Add session" : props.page === "applications" ? "Add application" : props.page === "workers" ? "Add worker" : "Create season";
  return <div className="staff-layout">
    <aside className={`staff-sidebar ${sidebarOpen ? "show" : ""}`}>
      <button className="staff-brand" onClick={props.onExit}>← Back to courses</button>
      <div className="staff-workspace"><div><b>Courses</b><small>Staff workspace</small></div></div>
      <div className="sidebar-label">WORKSPACE</div>
      <nav>{nav.map(([key, label, Icon]) => <button key={key} className={props.page === key ? "active" : ""} onClick={() => { props.setPage(key); setSidebarOpen(false); }}><Icon size={18} />{label}{key === "applications" && props.pendingCount > 0 && <span className="nav-count">{props.pendingCount}</span>}</button>)}</nav>
      <div className="sidebar-bottom" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}><a className="text-btn" href="/exports/">Export Center ↗</a><a className="text-btn" href="/admin/">All workspaces →</a></div>
    </aside>
    <div className="staff-main">
      <header className="staff-topbar">
        <button className="mobile-toggle icon-btn" aria-label="Toggle workspace navigation" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}><Menu size={20} /></button>
        <div className="staff-breadcrumb">Learn Me <ChevronRight size={14} /><b>{titles[props.page]}</b></div>
        <div className="staff-top-actions"><button className="icon-btn notification-btn" aria-label="Applications needing follow-up" onClick={() => props.onNotify("info", `${props.pendingCount} applications need follow-up.`)}><Bell size={18} />{props.pendingCount > 0 && <i />}</button><button className="outline-btn" onClick={primary}><Plus size={15} /> {primaryLabel}</button></div>
      </header>
      <main className="staff-content">
        {props.page === "overview" && <StaffOverview {...props} />}
        {props.page === "applications" && <ApplicationsPage {...props} />}
        {props.page === "seasons" && <SeasonsPage {...props} />}
        {props.page === "students" && <StudentsPage {...props} payments={props.payments} />}
        {props.page === "attendance" && <AttendancePage {...props} payments={props.payments} busy={props.busy} />}
        {props.page === "catalogue" && <CataloguePage {...props} />}
        {props.page === "programs" && <ProgramsPage {...props} />}
        {props.page === "teachers" && <Teachers />}
        {props.page === "workers" && isSuperuser && <WorkersAdmin />}
        <div className="catalogue-bottom"><button className="text-btn" onClick={props.onRefresh}>Refresh workspace data</button></div>
      </main>
    </div>
  </div>;
}

function paymentDay(value: string) {
  return value.slice(0, 10);
}

function isoDay(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function StaffOverview(props: { formations: Formation[]; seasons: Season[]; students: StudentProfile[]; enrollments: Enrollment[]; payments: Payment[]; pendingCount: number; totalCapacity: number; totalEnrolled: number; setPage: (page: StaffPage) => void }) {
  const [preset, setPreset] = useState("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const today = new Date();
  const presetRange = preset === "month"
    ? [isoDay(new Date(today.getFullYear(), today.getMonth(), 1)), isoDay(today)]
    : preset === "30"
      ? [isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)), isoDay(today)]
      : preset === "year"
        ? [`${today.getFullYear()}-01-01`, isoDay(today)]
        : preset === "custom"
          ? [from, to]
          : ["", ""];
  const ranged = props.payments.filter((payment) => {
    const day = paymentDay(payment.received_at);
    const [start, end] = presetRange;
    return (!start || day >= start) && (!end || day <= end);
  });
  const received = ranged.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const entranceTotal = ranged.filter((item) => item.kind === "ENTRANCE_FEE").reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const fullTotal = ranged.filter((item) => item.kind === "FULL").reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const balanceTotal = ranged.filter((item) => item.kind === "BALANCE" || item.kind === "PAYMENT").reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const balanceDue = props.enrollments.filter((item) => Number(item.balance_due) > 0 && ["SELECTED", "PAYMENT_PENDING", "ENTRANCE_PAID", "CONFIRMED", "IN_PROGRESS"].includes(item.status)).length;
  const cancelled = props.enrollments.filter(isCancelledEnrollment).length;
  const started = props.seasons.filter((season) => season.status === "STARTED").length;
  return <>
    <div className="staff-page-heading"><div><div className="eyebrow">{new Date().toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" }).toUpperCase()}</div><h1>Training at a <span>glance.</span></h1><p>Applications, seasons and payments across the school.</p></div><div className="heading-actions"><button className="outline-btn" onClick={() => props.setPage("seasons")}><CalendarDays size={16} /> Manage seasons</button><button className="btn btn-primary" onClick={() => props.setPage("applications")}>Review applications <ArrowRight size={16} /></button></div></div>
    <div className="metric-grid">
      <Metric icon={<ClipboardCheck />} label="Applications to review" value={props.pendingCount} note="Needs follow-up" tone="orange" />
      <Metric icon={<Users />} label="Registered students" value={props.students.length} note="Student accounts" tone="blue" />
      <Metric icon={<CalendarDays />} label="Active seasons" value={props.seasons.filter((season) => season.status === "OPEN" || season.status === "STARTED").length} note={`${props.seasons.length} seasons total`} tone="green" />
      <Metric icon={<ChartNoAxesCombined />} label="Payments in this range" value={money(received)} note={`${ranged.length} payments · ${props.totalEnrolled} of ${props.totalCapacity} seats`} tone="purple" />
    </div>
    <section className="payment-range">
      <div className="payment-range-head">
        <div>
          <div className="eyebrow">PAYMENTS</div>
          <h3>Total received</h3>
        </div>
        <div className="range-presets">
          {[["month", "This month"], ["30", "Last 30 days"], ["year", "This year"], ["all", "All time"], ["custom", "Custom range"]].map(([value, label]) => <button key={value} type="button" className={preset === value ? "active" : ""} onClick={() => setPreset(value)}>{label}</button>)}
        </div>
      </div>
      {preset === "custom" && <div className="range-dates"><label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></div>}
      <div className="payment-range-total">{money(received)}</div>
      <div className="payment-split"><span>Entrance fees {money(entranceTotal)}</span><span>Total payments {money(fullTotal)}</span><span>Balances and earlier payments {money(balanceTotal)}</span></div>
    </section>
    <div className="insight-row">
      <button onClick={() => props.setPage("applications")}><b>{balanceDue}</b><span>Balances still due</span></button>
      <button onClick={() => props.setPage("applications")}><b>{cancelled}</b><span>Cancelled or withdrawn</span></button>
      <button onClick={() => props.setPage("attendance")}><b>{started}</b><span>Seasons ready for attendance</span></button>
      <button onClick={() => props.setPage("students")}><b>{props.students.length}</b><span>Open a student record</span></button>
    </div>
    <div className="staff-overview-grid">
      <section className="panel"><div className="panel-heading"><div><h3>Recent applications</h3><p>Keep every learner moving forward.</p></div><button className="text-btn" onClick={() => props.setPage("applications")}>View all <ArrowRight size={15} /></button></div>{props.enrollments.slice(0, 6).map((item) => <div className="compact-row" key={item.id}><span className="avatar small-avatar">{item.student_name.slice(0, 1)}</span><div className="compact-person"><b>{item.student_name}</b><small>{localized(item, "target_title")}</small></div><span className={`status-badge ${statusClass(item.status)}`}>{STATUS_LABELS[item.status]}</span></div>)}{!props.enrollments.length && <p className="muted">No applications yet.</p>}</section>
      <section className="panel"><div className="panel-heading"><div><h3>Season capacity</h3><p>Confirmed places across seasons.</p></div></div><div className="capacity-summary"><strong>{props.totalEnrolled}<small> / {props.totalCapacity}</small></strong><span>students confirmed</span></div>{props.seasons.slice(0, 4).map((season) => <div className="capacity-item" key={season.id}><div><b>{localized(season, "name")}</b><span>{season.confirmed_count}/{season.capacity}</span></div><div className="capacity-track"><span style={{ width: `${Math.min(100, season.capacity ? (season.confirmed_count / season.capacity) * 100 : 0)}%` }} /></div></div>)}</section>
    </div>
    <section className="panel formations-panel"><div className="panel-heading"><div><h3>Your courses</h3><p>Quick access to courses.</p></div><button className="text-btn" onClick={() => props.setPage("catalogue")}>Manage courses <ArrowRight size={15} /></button></div><div className="mini-formation-grid">{props.formations.slice(0, 3).map((formation) => <div key={formation.id}>{formation.image ? <img src={mediaUrl(formation.image)} alt="" /> : <div className="image-fallback" style={{ width: 48, height: 43 }}><BookOpen size={14} /></div>}<div><b>{localized(formation, "title")}</b><span>{localized(formation.categories[0], "name") || levelLabel(formation.level)} · {formation.duration_hours} hours</span></div></div>)}</div></section>
  </>;
}

function ApplicationGroup({ item, season, busy, runMutation }: { item: Enrollment; season?: Season; busy: boolean; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [saving, setSaving] = useState(false);
  const assign = async (value: string) => {
    if (!value || busy || saving) return;
    setSaving(true);
    try {
      await runMutation(() => api.post(`/enrollments/${item.id}/assign-group/`, { group: Number(value) }), "Student group updated.");
    } finally { setSaving(false); }
  };
  return <div className="application-group">
    <label><span>Study group</span><select aria-label={`Group for ${item.student_name}`} value={item.group || ""} disabled={busy || saving || item.status === "COMPLETED" || isCancelledEnrollment(item)} onChange={event => void assign(event.target.value)}>
      <option value="" disabled>Awaiting group assignment</option>
      {season?.groups.map(group => <option key={group.id} value={group.id} disabled={group.id !== item.group && (group.remaining_places <= 0 || !["OPEN", "ACTIVE"].includes(group.status))}>{localized(group, "name")} · {group.enrolled_count}/{group.capacity}</option>)}
    </select></label>
    <small>{saving ? "Saving…" : "Students / capacity"}</small>
  </div>;
}

function ApplicationsPage(props: { enrollments: Enrollment[]; seasons: Season[]; formations: Formation[]; programs: Program[]; busy: boolean; applicationFilter: string; setApplicationFilter: (value: string) => void; onEdit: (editor: Editor) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [query, setQuery] = useState("");
  const [formationId, setFormationId] = useState("all");
  const [programId, setProgramId] = useState("all");
  const [seasonId, setSeasonId] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [nextStatus, setNextStatus] = useState<Record<number, EnrollmentStatus>>({});
  const seasonChoices = props.seasons.filter((season) => seasonIncludesFormation(season, formationId, props.programs) && (programId === "all" || String(season.program || "") === programId));
  const rows = props.enrollments.filter((item) => {
    const haystack = `${item.student_name} ${item.target_title} ${item.target_title_ar ?? ""} ${item.season_name} ${item.season_name_ar ?? ""}`.toLowerCase();
    const matchesQuery = haystack.includes(query.toLowerCase());
    const matchesSeason = seasonId === "all" || String(item.season) === seasonId;
    const matchesStatus = props.applicationFilter === "ALL" || item.status === props.applicationFilter;
    const due = Number(item.balance_due) > 0;
    const matchesPayment = paymentFilter === "all" || (paymentFilter === "due" && due) || (paymentFilter === "paid" && item.payment_status === "PAID_IN_FULL") || (paymentFilter === "entrance" && item.payment_status === "ENTRANCE_PAID");
    return matchesQuery && matchesSeason && matchesStatus && matchesPayment && enrollmentMatchesFormation(item, formationId, props.seasons, props.programs) && enrollmentMatchesProgram(item, programId);
  });
  const saveStatus = async (item: Enrollment) => {
    const status = nextStatus[item.id] || item.status;
    if (status === item.status) return;
    const ok = await props.runMutation(() => api.post(`/enrollments/${item.id}/change-status/`, { status, note: notes[item.id] || "" }), "Application status updated.");
    if (ok) setNotes((current) => ({ ...current, [item.id]: "" }));
  };
  const exportHeaders = ["Student", "Course or program", "Kind", "Season", "Group", "Status", "Payment status", "Entrance fee (DZD)", "Cancelled", "Applied", "Paid (DZD)", "Balance (DZD)"];
  const exportData = rows.map((item) => [item.student_name, localized(item, "target_title"), item.program_id ? "Program" : "Formation", localized(item, "season_name"), item.group_name || "", STATUS_LABELS[item.status], STATUS_LABELS[item.payment_status] || item.payment_status, Number(item.entrance_fee_at_enrollment || 0), isCancelledEnrollment(item) ? "Yes" : "No", dateTimeLabel(item.applied_at), Number(item.amount_paid || 0), Number(item.balance_due || 0)]);
  return <>
    <StaffPageHeading eyebrow="STUDENT ENROLMENT" title="Applications" subtitle="Filter by course, program, season and payment, then update the next step." actions={<ExportExcelButton filename="learn-me-applications.xlsx" sheetName="Applications" label="Export Excel" headers={exportHeaders} rows={exportData} />} />
    <div className="staff-toolbar">
      <div className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or formation..." /></div>
      <SelectMenu label="Filter applications by course" value={formationId} onChange={(value) => { setFormationId(value); setSeasonId("all"); }} options={[{ value: "all", label: "All courses" }, ...props.formations.map((formation) => ({ value: String(formation.id), label: localized(formation, "title") }))]} />
      <SelectMenu label="Filter applications by program" value={programId} onChange={(value) => { setProgramId(value); setSeasonId("all"); }} options={[{ value: "all", label: "All programs" }, ...props.programs.map((program) => ({ value: String(program.id), label: localized(program, "title") }))]} />
      <SelectMenu label="Filter applications by season" value={seasonChoices.some((season) => String(season.id) === seasonId) ? seasonId : "all"} onChange={setSeasonId} options={[{ value: "all", label: "All seasons" }, ...seasonChoices.map((season) => ({ value: String(season.id), label: `${localized(season, "name")} · ${localized(season, "target_title")}` }))]} />
    </div>
    <div className="season-filter-tabs">{[["ALL", "All statuses"], ...ENROLLMENT_STATUSES.map((status) => [status, STATUS_LABELS[status]])].map(([value, label]) => <button key={value} className={props.applicationFilter === value ? "active" : ""} onClick={() => props.setApplicationFilter(value)}>{label}</button>)}</div>
    <div className="season-filter-tabs payment-tabs">{[["all", "Any payment"], ["entrance", "Entrance fee paid"], ["due", "Balance due"], ["paid", "Paid in full"]].map(([value, label]) => <button key={value} className={paymentFilter === value ? "active" : ""} onClick={() => setPaymentFilter(value)}>{label}</button>)}</div>
    <div className="panel table-panel">
      <div className="table-summary"><b>{rows.length} applications</b><span>Status changes follow the school workflow. Confirm only after full payment.</span><button className="text-btn" onClick={() => { setQuery(""); setFormationId("all"); setProgramId("all"); setSeasonId("all"); setPaymentFilter("all"); props.setApplicationFilter("ALL"); }}>Clear filters</button></div>
      <div className="table-scroll"><table><thead><tr><th>STUDENT</th><th>FORMATION / SEASON</th><th>Group</th><th>APPLIED</th><th>PAYMENT</th><th>UPDATE</th></tr></thead><tbody>{rows.map(item => <tr key={item.id}>
        <td><div className="table-person"><span className="avatar small-avatar">{item.student_name.slice(0, 1)}</span><div><b>{item.student_name}</b><span className={`status-badge ${statusClass(item.status)}`}>{STATUS_LABELS[item.status]}</span>{isCancelledEnrollment(item) && <span className="status-badge cancelled">Cancelled</span>}</div></div></td>
        <td><b>{localized(item, "target_title")}</b><small className="table-sub">{item.program_id ? "Program" : "Formation"} · {localized(item, "season_name")}</small></td>
        <td><ApplicationGroup item={item} season={props.seasons.find(season => season.id === item.season)} busy={props.busy} runMutation={props.runMutation} /></td>
        <td>{dateTimeLabel(item.applied_at)}</td>
        <td><b>{money(item.amount_paid)}</b><small>{money(item.balance_due)} due · fee {money(item.entrance_fee_at_enrollment)}</small><span className={`status-badge ${statusClass(item.payment_status)}`}>{STATUS_LABELS[item.payment_status]}</span>{canRecordPayment(item) && <button className="text-btn" onClick={() => props.onEdit({ kind: "payment", item })}>Record payment</button>}</td>
        <td><div className="status-editor"><SelectMenu compact label={`Next status for ${item.student_name}`} value={nextStatus[item.id] || item.status} onChange={value => setNextStatus(current => ({ ...current, [item.id]: value as EnrollmentStatus }))} options={[{ value: item.status, label: STATUS_LABELS[item.status] }, ...allowedEnrollmentTransitions(item.status, item.is_fully_paid, item.payment_status === "ENTRANCE_PAID").filter(status => status !== item.status).map(status => ({ value: status, label: STATUS_LABELS[status] }))]} /><input value={notes[item.id] || ""} onChange={event => setNotes(current => ({ ...current, [item.id]: event.target.value }))} placeholder="Optional note" /><button className="btn btn-primary btn-small" disabled={props.busy || !nextStatus[item.id] || nextStatus[item.id] === item.status} onClick={() => void saveStatus(item)}>Save</button></div></td>
      </tr>)}</tbody></table></div>
      {!rows.length && <EmptyState title="No matching applications" body="Try changing the search or filters." action={() => { setQuery(""); setFormationId("all"); setProgramId("all"); setSeasonId("all"); setPaymentFilter("all"); props.setApplicationFilter("ALL"); }} />}
    </div>
    <div className="workflow-hint"><Phone size={18} /><div><b>Suggested follow-up flow</b><span>Pending review → Contacted → Selected → Entrance fee paid, or total payment. The place is confirmed only after the full price is paid.</span></div></div>
  </>;
}

function SeasonDetail(props: {
  season: Season; students: StudentProfile[]; enrollments: Enrollment[]; sessions: ClassSession[]; attendance: Attendance[];
  onBack: () => void; onEditSeason: () => void;
  runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const { teachers } = useTeachers();
  const [editingGroup, setEditingGroup] = useState<SeasonGroup | "new" | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const season = props.season;
  const groups = season.groups || [];
  const seasonEnrollments = props.enrollments.filter((item) => item.season === season.id);
  const ungrouped = seasonEnrollments.filter((item) => !item.group);

  const applicationsFor = (student: StudentProfile) => props.enrollments.filter((item) => item.student_id === student.id || (!item.student_id && item.student_name === student.full_name));
  const interestNames = (student: StudentProfile) => (student.interests || []).map((entry) => localized(entry, "program_title") || localized(entry, "formation_title")).filter(Boolean);

  const assign = async (enrollment: Enrollment, group: string) => {
    if (!group || busy) return;
    setBusy(true);
    await props.runMutation(() => api.post(`/enrollments/${enrollment.id}/assign-group/`, { group: Number(group) }), "Student group updated.");
    setBusy(false);
  };

  const selectedStudent = props.students.find((s) => s.id === selectedStudentId) ?? null;
  const selectedApplications = selectedStudent ? applicationsFor(selectedStudent) : [];
  const selectedInterests = selectedStudent?.interests || [];
  const selectedRecords = selectedStudent ? props.attendance.filter((r) => new Set(selectedApplications.map((a) => a.id)).has(r.enrollment)) : [];

  return <>
    <StaffPageHeading eyebrow="SEASON DETAIL" title={localized(season, "name")} subtitle={`${localized(season, "target_title")} · ${dateLabel(season.starts_on)} – ${dateLabel(season.ends_on)}. Manage groups, schedules, responsible teachers and students.`} actions={<><button className="outline-btn" onClick={props.onBack}>← Back to seasons</button><button className="outline-btn" onClick={props.onEditSeason}>Edit season</button></>} />

    {selectedStudent ? <section className="panel student-record">
      <div className="panel-heading"><div><h3>{selectedStudent.full_name}</h3><p>Student details.</p></div><button className="outline-btn" onClick={() => setSelectedStudentId(null)}>Back to group</button></div>
      <div className="table-scroll"><table><tbody>
        <tr><th>Name</th><td>{selectedStudent.full_name}</td></tr>
        <tr><th>Username</th><td>@{selectedStudent.username}</td></tr>
        <tr><th>Email</th><td>{selectedStudent.email}</td></tr>
        <tr><th>Phone</th><td>{selectedStudent.phone_number}</td></tr>
        <tr><th>Interested courses</th><td>{selectedInterests.length ? interestNames(selectedStudent).join(" · ") : "—"}</td></tr>
      </tbody></table></div>
      <div className="panel-heading" style={{ marginTop: 12 }}><div><h3>Applications</h3></div></div>
      {selectedApplications.length ? <div className="table-scroll"><table><thead><tr><th>Course / program</th><th>Season</th><th>Status</th><th>Payment</th></tr></thead><tbody>{selectedApplications.map((item) => <tr key={item.id}><td><b>{localized(item, "target_title")}</b></td><td>{localized(item, "season_name")}</td><td><span className={`status-badge ${statusClass(item.status)}`}>{STATUS_LABELS[item.status]}</span>{isCancelledEnrollment(item) && <span className="status-badge cancelled"> Cancelled</span>}</td><td>{money(item.amount_paid)} paid · {money(item.balance_due)} due</td></tr>)}</tbody></table></div> : <p className="muted">No applications.</p>}
      <div className="panel-heading" style={{ marginTop: 12 }}><div><h3>Attendance</h3></div></div>
      {selectedRecords.length ? <div className="table-scroll"><table><thead><tr><th>Session</th><th>Course/season</th><th>Status</th></tr></thead><tbody>{selectedRecords.map((record) => { const session = props.sessions.find((x) => x.id === record.session); const enrollment = selectedApplications.find((x) => x.id === record.enrollment); return <tr key={record.id}><td>Session {record.session_number}{session ? <small className="table-sub">{dateLabel(session.date)}{session.substitute_teacher_name ? ` · Substitute: ${session.substitute_teacher_name}` : ""}</small> : null}</td><td>{localized(enrollment, "target_title") || session?.season_name || "—"}</td><td><span className={`status-badge ${statusClass(record.status)}`}>{STATUS_LABELS[record.status]}</span></td></tr>; })}</tbody></table></div> : <p className="muted">No attendance marked.</p>}
    </section> : <>
      <section className="panel lm-record-form season-groups">
        <div className="panel-heading"><div><h3>Groups</h3><p>This season must always have at least one group. Manage each group's teacher, study time, and students.</p></div><button className="btn btn-primary" onClick={() => setEditingGroup("new")}><Plus size={15} /> Add group</button></div>
        <div className="season-group-list">
        {groups.map((group) => {
          const members = seasonEnrollments.filter((item) => item.group === group.id);
          const groupSessions = props.sessions.filter((session) => session.season === season.id && (!session.group || session.group === group.id));
          return <div key={group.id} className="season-group-block">
            <div className="season-group-head">
              <div>
                <div className="season-group-title-row"><h4>{group.name}{group.name_ar ? <span className="muted"> / {group.name_ar}</span> : null}</h4><span className={`status-badge ${statusClass(group.status)}`}>{STATUS_LABELS[group.status] || group.status}</span></div>
                <div className="season-group-meta">
                  <span><Users size={14} /> {group.enrolled_count}/{group.capacity} students</span>
                  <span><BookOpen size={14} /> Teacher: {group.teacher_name || "Not set"}</span>
                  <span><CalendarDays size={14} /> {group.study_weekday !== null && group.study_weekday !== undefined ? `${["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][group.study_weekday]} ${group.study_starts_at?.slice(0,5) || ""}-${group.study_ends_at?.slice(0,5) || ""}` : "Study time not set"}</span>
                </div>
              </div>
              <button className="outline-btn" onClick={() => setEditingGroup(group)}><Edit3 size={14} /> Edit group</button>
            </div>
            <div className="table-scroll" style={{ marginTop: 10 }}><table><thead><tr><th>Student</th><th>Status</th><th>Attendance</th><th>Payment</th><th>Action</th></tr></thead><tbody>
              {members.map((enrollment) => {
                const student = props.students.find((st) => st.id === enrollment.student_id || (!enrollment.student_id && st.full_name === enrollment.student_name));
                const attended = props.attendance.filter((r) => r.enrollment === enrollment.id && (r.status === "PRESENT" || r.status === "LATE")).length;
                const total = groupSessions.length;
                return <tr key={enrollment.id}>
                  <td><button className="text-btn" onClick={() => student && setSelectedStudentId(student.id)} style={{ padding: 0, fontWeight: 700 }}>{enrollment.student_name}</button></td>
                  <td><span className={`status-badge ${statusClass(enrollment.status)}`}>{STATUS_LABELS[enrollment.status]}</span>{isCancelledEnrollment(enrollment) && <span className="status-badge cancelled"> Cancelled</span>}</td>
                  <td><b>{attended}/{total}</b></td>
                  <td>{money(enrollment.amount_paid)} paid · {money(enrollment.balance_due)} due</td>
                  <td><select aria-label={`Group for ${enrollment.student_name}`} disabled={busy || enrollment.status === "COMPLETED"} value={enrollment.group || ""} onChange={e => void assign(enrollment, e.target.value)}><option value="">Move to...</option>{groups.map((g) => <option key={g.id} value={g.id} disabled={g.id === enrollment.group || (g.remaining_places === 0 || !["OPEN","ACTIVE"].includes(g.status))}>{g.name}</option>)}</select></td>
                </tr>;
              })}
              {!members.length && <tr><td colSpan={5} className="muted">No students in this group yet.</td></tr>}
            </tbody></table></div>
          </div>;
        })}
        </div>

        {ungrouped.length > 0 && <div style={{ marginTop: 16 }}>
          <h4>Unassigned students</h4>
          <p className="muted" style={{ marginTop: 4 }}>Assign these students to a group.</p>
          <div className="table-scroll"><table><thead><tr><th>Student</th><th>Status</th><th>Assign to group</th></tr></thead><tbody>
            {ungrouped.map((enrollment) => {
              const student = props.students.find((st) => st.id === enrollment.student_id || (!enrollment.student_id && st.full_name === enrollment.student_name));
              return <tr key={enrollment.id}>
                <td><button className="text-btn" onClick={() => student && setSelectedStudentId(student.id)} style={{ padding: 0, fontWeight: 700 }}>{enrollment.student_name}</button></td>
                <td><span className={`status-badge ${statusClass(enrollment.status)}`}>{STATUS_LABELS[enrollment.status]}</span></td>
                <td><select aria-label={`Assign ${enrollment.student_name}`} disabled={busy} value="" onChange={e => void assign(enrollment, e.target.value)}><option value="">Choose group</option>{groups.filter((g) => g.remaining_places > 0 && ["OPEN","ACTIVE"].includes(g.status)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></td>
              </tr>;
            })}
          </tbody></table></div>
        </div>}
      </section>
      {editingGroup && <ModalFrame title={editingGroup === "new" ? "Add group" : `Edit group · ${editingGroup.name}`} onClose={() => setEditingGroup(null)}>
        <GroupEditorInline season={season} group={editingGroup === "new" ? undefined : editingGroup} teachers={teachers} runMutation={props.runMutation} onClose={() => setEditingGroup(null)} />
      </ModalFrame>}
    </>}
  </>;
}

function GroupEditorInline({ season, group, teachers, runMutation, onClose }: { season: Season; group?: SeasonGroup; teachers: { id: number; name: string; is_active: boolean }[]; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(group?.name || "");
  const [nameAr, setNameAr] = useState(group?.name_ar || "");
  const [capacity, setCapacity] = useState(group?.capacity || season.groups[0]?.capacity || season.capacity);
  const [status, setStatus] = useState<SeasonGroup["status"]>(group?.status || (season.status === "STARTED" ? "ACTIVE" : "OPEN"));
  const [teacher, setTeacher] = useState(group?.teacher ? String(group.teacher) : "");
  const [weekday, setWeekday] = useState(group?.study_weekday !== null && group?.study_weekday !== undefined ? String(group.study_weekday) : "4");
  const [startsAt, setStartsAt] = useState(group?.study_starts_at?.slice(0,5) || "");
  const [endsAt, setEndsAt] = useState(group?.study_ends_at?.slice(0,5) || "");
  const [useSchedule, setUseSchedule] = useState(Boolean(group?.study_weekday !== null && group?.study_weekday !== undefined || group?.study_starts_at));
  const [generateSessions, setGenerateSessions] = useState(!group);
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const payload: Record<string, unknown> = {
      season: season.id, name, name_ar: nameAr, capacity, status,
      teacher: teacher ? Number(teacher) : null,
      study_weekday: useSchedule ? Number(weekday) : null,
      study_starts_at: useSchedule ? startsAt : null,
      study_ends_at: useSchedule ? endsAt : null,
    };
    const ok = await runMutation(async () => {
      const saved = group
        ? await api.patch<SeasonGroup>(`/groups/${group.id}/`, payload)
        : await api.post<SeasonGroup>("/groups/", payload);
      if (useSchedule && generateSessions && startsAt && endsAt) {
        await api.post(`/groups/${saved.id}/generate-schedule/`, { weekday: Number(weekday), starts_at: startsAt, ends_at: endsAt });
      }
      return saved;
    }, generateSessions && useSchedule ? "Group saved and class sessions generated." : "Group saved.");
    setBusy(false);
    if (ok) onClose();
  };
  return <form className="modal-form" onSubmit={save}>
    <div className="form-two">
      <label>Group name<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Arabic group name<input maxLength={120} dir="rtl" value={nameAr} onChange={event => setNameAr(event.target.value)} /></label>
    </div>
    <div className="form-two">
      <label>Group capacity<input type="number" min={group?.enrolled_count || 1} max={32767} required value={capacity} onChange={event => setCapacity(Number(event.target.value))} /></label>
      <label>Group status<select value={status} onChange={event => setStatus(event.target.value as SeasonGroup["status"])}><option value="OPEN">Open</option><option value="ACTIVE">Active</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select></label>
    </div>
    <label>Responsible teacher<select value={teacher} onChange={event => setTeacher(event.target.value)}><option value="">No teacher assigned</option>{teachers.filter((t) => t.is_active || String(t.id) === teacher).map((t) => <option key={t.id} value={t.id}>{t.name}{!t.is_active ? " (Archived)" : ""}</option>)}</select></label>
    <label className="check-row"><input type="checkbox" checked={useSchedule} onChange={event => setUseSchedule(event.target.checked)} /> Set study time for this group</label>
    {useSchedule && <div className="form-three">
      <label>Study day<select value={weekday} onChange={event => setWeekday(event.target.value)}><option value="0">Monday</option><option value="1">Tuesday</option><option value="2">Wednesday</option><option value="3">Thursday</option><option value="4">Friday</option><option value="5">Saturday</option><option value="6">Sunday</option></select></label>
      <label>Starts at<input type="time" required={useSchedule} value={startsAt} onChange={event => setStartsAt(event.target.value)} /></label>
      <label>Ends at<input type="time" required={useSchedule} value={endsAt} onChange={event => setEndsAt(event.target.value)} /></label>
    </div>}
    {useSchedule && <label className="check-row"><input type="checkbox" checked={generateSessions} onChange={event => setGenerateSessions(event.target.checked)} /> Generate class sessions for this schedule ({["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][Number(weekday)]}s, {season.starts_on} to {season.ends_on})</label>}
    <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || (useSchedule && (!startsAt || !endsAt))}>{busy ? "Saving..." : "Save group"}</button></div>
  </form>;
}

function SeasonsPage(props: { seasons: Season[]; enrollments: Enrollment[]; students: StudentProfile[]; formations: Formation[]; programs: Program[]; sessions: ClassSession[]; attendance: Attendance[]; onEdit: (editor: Editor) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [filter, setFilter] = useState("all");
  const [formationId, setFormationId] = useState("all");
  const [query, setQuery] = useState("");
  const [kitSeason, setKitSeason] = useState<Season | null>(null);
  const [openSeasonId, setOpenSeasonId] = useState<number | null>(null);
  const rows = props.seasons.filter((season) => (filter === "all" || season.status === filter) && seasonIncludesFormation(season, formationId, props.programs) && `${season.name} ${season.name_ar ?? ""} ${season.target_title} ${season.target_title_ar ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const openSeason = props.seasons.find((s) => s.id === openSeasonId) ?? null;
  const start = async (season: Season) => {
    const under = season.confirmed_count < season.capacity;
    if (under && !window.confirm(`Only ${season.confirmed_count} of ${season.capacity} places are filled. Start this season anyway?`)) return;
    await props.runMutation(() => api.post(`/seasons/${season.id}/start/`, { force: under }), under ? "Season started below capacity." : "Season started.");
  };

  if (openSeason) {
    return <SeasonDetail season={openSeason} students={props.students} enrollments={props.enrollments} sessions={props.sessions} attendance={props.attendance} onBack={() => setOpenSeasonId(null)} onEditSeason={() => props.onEdit({ kind: "season", item: openSeason })} runMutation={props.runMutation} />;
  }

  return <>
    <StaffPageHeading eyebrow="SCHEDULING & CAPACITY" title="Seasons" subtitle="Open a season to manage groups, responsible teachers, study times, and students." actions={<ExportExcelButton filename="learn-me-seasons.xlsx" sheetName="Seasons" headers={["Season", "Groups", "Course / Program", "Start date", "End date", "Confirmed", "Capacity", "Remaining places", "Price (DZD)", "Entrance fee (DZD)", "Status"]} rows={rows.map((season) => [localized(season, "name"), season.groups?.length || 0, localized(season, "target_title"), dateLabel(season.starts_on), dateLabel(season.ends_on), season.confirmed_count, season.capacity, season.remaining_places, Number(season.effective_price || 0), Number(season.effective_entrance_fee || 0), STATUS_LABELS[season.status] || season.status])} />} />
    <div className="staff-toolbar">
      <div className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search season or formation..." /></div>
      <SelectMenu label="Filter seasons by course" value={formationId} onChange={setFormationId} options={[{ value: "all", label: "All courses" }, ...props.formations.map((formation) => ({ value: String(formation.id), label: localized(formation, "title") }))]} />
    </div>
    <div className="season-filter-tabs">{[["all", "All seasons"], ["DRAFT", "Draft"], ["OPEN", "Open"], ["STARTED", "In progress"], ["COMPLETED", "Completed"], ["CANCELLED", "Cancelled"]].map(([value, label]) => <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}</button>)}</div>
    <div className="panel table-panel">
      <div className="table-summary"><b>{rows.length} season{rows.length === 1 ? "" : "s"}</b><span>Click a row to open groups, study times, and students.</span></div>
      {rows.length ? <div className="table-scroll"><table className="staff-data-table"><thead><tr><th>Season</th><th>Course / Program</th><th>Dates</th><th>Capacity</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {rows.map((season) => {
          const percent = Math.min(100, Math.round(season.capacity ? (season.confirmed_count / season.capacity) * 100 : 0));
          return <tr key={season.id} className="clickable-row" onClick={() => setOpenSeasonId(season.id)}>
            <td><div className="table-primary"><b>{localized(season, "name")}</b><small className="table-sub">{season.groups?.length || 0} group{(season.groups?.length || 0) === 1 ? "" : "s"}</small></div></td>
            <td>{localized(season, "target_title")}</td>
            <td><span>{dateLabel(season.starts_on)}</span><small className="table-sub">to {dateLabel(season.ends_on)}</small></td>
            <td><b>{season.confirmed_count} / {season.capacity}</b><small className="table-sub">{season.remaining_places} left · {percent}%</small></td>
            <td><b>{money(season.effective_price)}</b>{Number(season.effective_entrance_fee) > 0 && <small className="table-sub">Entrance {money(season.effective_entrance_fee)}</small>}</td>
            <td><span className={`season-status ${statusClass(season.status)}`}>{STATUS_LABELS[season.status] || season.status}</span>{season.force_started && <small className="table-sub">Started under capacity</small>}</td>
            <td><div className="table-actions" onClick={(e) => e.stopPropagation()}>
              <button className="outline-btn" type="button" onClick={() => setOpenSeasonId(season.id)}>Open</button>
              <button className="outline-btn" type="button" onClick={() => props.onEdit({ kind: "season", item: season })}><Edit3 size={14} /> Edit</button>
              <button className="outline-btn" type="button" onClick={() => setKitSeason(season)}>Kit</button>
              {season.status === "OPEN" && <button className="outline-btn" type="button" onClick={() => void start(season)}>Start</button>}
            </div></td>
          </tr>;
        })}
      </tbody></table></div> : <EmptyState title="No seasons in this view" body="Create a season or choose another formation." action={() => { setFilter("all"); setFormationId("all"); setQuery(""); }} />}
    </div>
    {kitSeason && <SeasonKitModal season={kitSeason} onClose={() => setKitSeason(null)} />}
  </>;
}

function StudentsPage(props: { students: StudentProfile[]; enrollments: Enrollment[]; seasons: Season[]; programs: Program[]; formations: Formation[]; sessions: ClassSession[]; attendance: Attendance[]; payments: Payment[]; onEdit: (editor: Editor) => void }) {
  const [query, setQuery] = useState("");
  const [formationId, setFormationId] = useState("all");
  const [programId, setProgramId] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const [studentTab, setStudentTab] = useState<"info"|"courses"|"payments"|"attendance">("info");
  const [courseView, setCourseView] = useState<"applications"|"interested">("applications");
  const [detailSeasonFilter, setDetailSeasonFilter] = useState("all");
  const [detailCourseFilter, setDetailCourseFilter] = useState("all");
  useEffect(() => {
    setStudentTab("info");
    setCourseView("applications");
    setDetailSeasonFilter("all");
    setDetailCourseFilter("all");
  }, [openId]);
  const applicationsFor = (student: StudentProfile) => props.enrollments.filter((item) => item.student_id === student.id || (!item.student_id && item.student_name === student.full_name));
  const interestNames = (student: StudentProfile) => (student.interests || []).map((entry) => localized(entry, "program_title") || localized(entry, "formation_title")).filter(Boolean);
  const rows = props.students.filter((student) => {
    const applications = applicationsFor(student);
    const interests = student.interests || [];
    const haystack = `${student.full_name} ${student.email} ${student.phone_number} ${student.username} ${applications.map((item) => `${item.target_title} ${item.target_title_ar ?? ""} ${item.season_name} ${item.season_name_ar ?? ""}`).join(" ")} ${interestNames(student).join(" ")}`.toLowerCase();
    const matchesQuery = haystack.includes(query.toLowerCase());
    const matchesFormation = formationId === "all" || applications.some((item) => enrollmentMatchesFormation(item, formationId, props.seasons, props.programs)) || interests.some((entry) => String(entry.formation) === formationId);
    const matchesProgram = programId === "all" || applications.some((item) => enrollmentMatchesProgram(item, programId)) || interests.some((entry) => String(entry.program) === programId);
    const matchesState = stateFilter === "all"
      || (stateFilter === "applied" && applications.length > 0)
      || (stateFilter === "not-applied" && applications.length === 0)
      || (stateFilter === "interested" && interests.length > 0)
      || (stateFilter === "finished" && applications.some((item) => item.status === "COMPLETED"))
      || (stateFilter === "cancelled" && applications.some(isCancelledEnrollment))
      || (stateFilter === "active" && applications.some((item) => !isCancelledEnrollment(item) && ["APPLIED", "CONTACTED", "SELECTED", "PAYMENT_PENDING", "ENTRANCE_PAID", "CONFIRMED", "IN_PROGRESS"].includes(item.status)));
    return matchesQuery && matchesFormation && matchesProgram && matchesState;
  });
  const selected = props.students.find((student) => student.id === openId) ?? null;
  const selectedApplications = selected ? applicationsFor(selected) : [];
  const selectedInterests = selected?.interests || [];
  const exportHeaders = ["Student", "Email", "Phone", "Interests", "Applications", "Cancelled", "Finished", "Course or program", "Kind", "Season", "Status", "Paid (DZD)", "Balance (DZD)"];
  const exportData = rows.flatMap((student) => {
    const applications = applicationsFor(student);
    const interests = interestNames(student).join(" | ");
    if (!applications.length) return [[student.full_name, student.email, student.phone_number, interests, 0, 0, 0, "", "", "", "No application", 0, 0]];
    return applications.map((item) => [student.full_name, student.email, student.phone_number, interests, applications.length, applications.filter(isCancelledEnrollment).length, applications.filter((a) => a.status === "COMPLETED").length, localized(item, "target_title"), item.program_id ? "Program" : "Formation", localized(item, "season_name"), STATUS_LABELS[item.status], Number(item.amount_paid || 0), Number(item.balance_due || 0)]);
  });

  if (selected) {
    const enrollmentIds = new Set(selectedApplications.map((item) => item.id));
    const records = props.attendance.filter((record) => enrollmentIds.has(record.enrollment));
    const paymentRows = props.payments.filter((p) => enrollmentIds.has(p.enrollment_summary?.id || p.enrollment_id || 0));
    const tabs: Array<["info"|"courses"|"payments"|"attendance", string, typeof Users]> = [
      ["info", "Information", Users],
      ["courses", "Courses", BookOpen],
      ["payments", "Payments", CircleHelp],
      ["attendance", "Attendance", CalendarCheck],
    ];
    const courseKeyFor = (item: Enrollment) => item.formation_id ? `f-${item.formation_id}` : item.program_id ? `p-${item.program_id}` : `t-${item.target_title}`;
    const interestTitle = (entry: WishlistEntry) => localized(entry, "program_title") || localized(entry, "formation_title");
    const interestKey = (entry: WishlistEntry) => entry.formation ? `f-${entry.formation}` : entry.program ? `p-${entry.program}` : `t-${interestTitle(entry)}`;
    const interestMatches = (entry: WishlistEntry) => selectedApplications.filter((item) => {
      if (entry.formation && (item.formation_id === entry.formation || item.courses?.some((course) => course.id === entry.formation))) return true;
      if (entry.program && (item.program_id === entry.program || item.courses?.some((course) => course.id === entry.program))) return true;
      const title = interestTitle(entry);
      return Boolean(title && title === localized(item, "target_title"));
    });
    const interestState = (entry: WishlistEntry) => {
      const matches = interestMatches(entry);
      const taking = matches.find((item) => ["CONFIRMED", "ENTRANCE_PAID", "PAYMENT_PENDING", "IN_PROGRESS"].includes(item.status) && !isCancelledEnrollment(item));
      if (taking) return { matches, application: taking, label: "Taking course", badge: "published" };
      const applied = matches.find((item) => ["APPLIED", "CONTACTED", "SELECTED"].includes(item.status) && !isCancelledEnrollment(item));
      if (applied) return { matches, application: applied, label: "Applied", badge: "draft" };
      const finished = matches.find((item) => item.status === "COMPLETED");
      if (finished) return { matches, application: finished, label: "Finished", badge: "completed" };
      const cancelled = matches.find((item) => isCancelledEnrollment(item));
      if (cancelled) return { matches, application: cancelled, label: "Cancelled", badge: "cancelled" };
      return { matches, application: null as Enrollment | null, label: "Not applied", badge: "draft" };
    };
    const seasonOptions = Array.from(new Map(selectedApplications.filter((item) => item.season).map((item) => [String(item.season), localized(item, "season_name")])).entries())
      .map(([value, label]) => ({ value, label }));
    const courseMap = new Map<string, string>();
    selectedApplications.forEach((item) => courseMap.set(courseKeyFor(item), localized(item, "target_title")));
    selectedInterests.forEach((entry) => courseMap.set(interestKey(entry), interestTitle(entry)));
    const courseOptions = Array.from(courseMap.entries()).filter(([, label]) => Boolean(label)).map(([value, label]) => ({ value, label }));
    const matchesDetailFilters = (item?: Enrollment | null) => {
      if (!item) return false;
      if (detailSeasonFilter !== "all" && String(item.season) !== detailSeasonFilter) return false;
      if (detailCourseFilter !== "all" && courseKeyFor(item) !== detailCourseFilter) return false;
      return true;
    };
    const filteredApplications = selectedApplications.filter(matchesDetailFilters);
    const filteredPaymentRows = paymentRows.filter((p) => matchesDetailFilters(selectedApplications.find((item) => item.id === (p.enrollment_summary?.id || p.enrollment_id))));
    const filteredRecords = records.filter((r) => matchesDetailFilters(selectedApplications.find((item) => item.id === r.enrollment)));
    const filteredInterests = selectedInterests.filter((entry) => {
      const state = interestState(entry);
      if (detailSeasonFilter !== "all" && String(state.application?.season ?? "") !== detailSeasonFilter) return false;
      if (detailCourseFilter !== "all" && ![interestKey(entry), ...state.matches.map(courseKeyFor)].includes(detailCourseFilter)) return false;
      return true;
    });
    const classStats = (item: Enrollment) => {
      const itemRecords = records.filter((r) => r.enrollment === item.id);
      const itemSessions = props.sessions.filter((s) => s.season === item.season && (!item.group || s.group === item.group));
      return {
        attended: itemRecords.filter((r) => r.status === "PRESENT" || r.status === "LATE").length,
        held: itemSessions.filter((s) => s.is_completed || itemRecords.some((r) => r.session === s.id)).length,
        scheduled: itemSessions.length,
      };
    };
    const filterControls = <div className="staff-toolbar" style={{ marginBottom: 12 }}>
      <SelectMenu label="Filter student records by season" value={detailSeasonFilter} onChange={setDetailSeasonFilter} options={[{ value: "all", label: "All seasons" }, ...seasonOptions]} />
      <SelectMenu label="Filter student records by course" value={detailCourseFilter} onChange={setDetailCourseFilter} options={[{ value: "all", label: "All courses" }, ...courseOptions]} />
    </div>;
    return <>
      <StaffPageHeading eyebrow="LEARNER DIRECTORY" title={selected.full_name} subtitle="Student information, courses, applications, payments and attendance shown as separate views." actions={<><button className="outline-btn" onClick={() => setOpenId(null)}>← Back to students</button><button className="outline-btn" onClick={() => props.onEdit({ kind: "student", item: selected })}>Edit profile</button></>} />
      <div className="season-filter-tabs" style={{ marginBottom: 14 }}>
        {tabs.map(([key, label, Icon]) => <button key={key} className={studentTab === key ? "active" : ""} onClick={() => setStudentTab(key)}><Icon size={15} /> {label}</button>)}
      </div>

      {studentTab === "info" && <section className="panel student-record">
        <div className="panel-heading"><div><h3>Student information</h3><p>Contact and account details.</p></div></div>
        <div className="table-scroll"><table><tbody>
          <tr><th>Name</th><td>{selected.full_name}</td></tr>
          <tr><th>Username</th><td>@{selected.username}</td></tr>
          <tr><th>Email</th><td>{selected.email}</td></tr>
          <tr><th>Phone</th><td>{selected.phone_number}</td></tr>
          <tr><th>Joined</th><td>{dateLabel(selected.created_at.slice(0, 10))}</td></tr>
        </tbody></table></div>
      </section>}

      {studentTab === "courses" && <>
        <div className="season-filter-tabs" style={{ marginBottom: 12 }}>
          <button className={courseView === "applications" ? "active" : ""} onClick={() => setCourseView("applications")}>Applications</button>
          <button className={courseView === "interested" ? "active" : ""} onClick={() => setCourseView("interested")}>Interested courses</button>
        </div>
        {filterControls}

        {courseView === "interested" && <section className="panel">
          <div className="panel-heading"><div><h3>Interested courses</h3><p>See whether each interest became an application, is being taken, finished, or was not applied to.</p></div></div>
          {filteredInterests.length ? <div className="table-scroll"><table><thead><tr><th>COURSE / PROGRAM</th><th>APPLICATION</th><th>STATUS</th><th>ATTENDANCE</th></tr></thead><tbody>{filteredInterests.map((entry) => {
            const state = interestState(entry);
            const stats = state.application ? classStats(state.application) : null;
            return <tr key={entry.id}>
              <td><b>{interestTitle(entry) || "—"}</b><small className="table-sub">{entry.program ? "Program" : "Course"}</small></td>
              <td>{state.application ? <><b>{localized(state.application, "season_name")}</b><small className="table-sub">{STATUS_LABELS[state.application.status]}</small></> : <span className="muted">—</span>}</td>
              <td><span className={`status-badge ${state.badge}`}>{state.label}</span></td>
              <td>{stats ? <><b>{stats.attended}/{stats.held}</b><small className="table-sub">classes · {stats.scheduled} scheduled</small></> : <span className="muted">Not started</span>}</td>
            </tr>;
          })}</tbody></table></div> : <p className="muted">No interested courses match these filters.</p>}
        </section>}

        {courseView === "applications" && <section className="panel">
          <div className="panel-heading"><div><h3>Applications & progress</h3><p>Each applied course with its season, class attendance and payment progress.</p></div></div>
          {filteredApplications.length ? <div className="table-scroll"><table><thead><tr><th>COURSE / PROGRAM</th><th>SEASON</th><th>ATTENDANCE</th><th>PAYMENT</th><th>STATUS</th></tr></thead><tbody>{filteredApplications.map((item) => {
            const season = props.seasons.find((entry) => entry.id === item.season);
            const stats = classStats(item);
            return <tr key={item.id}>
              <td><b>{localized(item, "target_title")}</b><small className="table-sub">{item.program_id ? "Program" : "Formation"}</small></td>
              <td><b>{localized(item, "season_name")}</b><small className="table-sub">{season ? `${dateLabel(season.starts_on)} – ${dateLabel(season.ends_on)}` : ""}{item.season_status === "CANCELLED" ? " · Season cancelled" : ""}</small></td>
              <td><b>{stats.attended}/{stats.held}</b><small className="table-sub">classes attended / held · {stats.scheduled} scheduled</small></td>
              <td><b>{money(item.amount_paid)} / {money(item.price_at_enrollment)}</b><small className="table-sub">{STATUS_LABELS[item.payment_status] || item.payment_status} · {money(item.balance_due)} due</small></td>
              <td><span className={`status-badge ${statusClass(item.status)}`}>{STATUS_LABELS[item.status]}</span>{isCancelledEnrollment(item) && <span className="status-badge cancelled"> Cancelled</span>}{item.status === "COMPLETED" && <span className="status-badge completed"> Finished</span>}</td>
            </tr>;
          })}</tbody></table></div> : <p className="muted">No applications match these filters.</p>}
        </section>}
      </>}

      {studentTab === "payments" && <section className="panel">
        <div className="panel-heading"><div><h3>Payments</h3><p>Payments recorded for this student's applications.</p></div></div>
        {filterControls}
        {filteredPaymentRows.length ? <div className="table-scroll"><table><thead><tr><th>DATE</th><th>COURSE / SEASON</th><th>TYPE</th><th>AMOUNT</th><th>RECEIPT</th></tr></thead><tbody>{filteredPaymentRows.map((p) => <tr key={p.id}><td>{dateLabel(String(p.received_at).slice(0, 10))}</td><td>{localized(p.enrollment_summary, "target") || "—"}<small className="table-sub">{p.enrollment_summary?.season || ""}</small></td><td>{p.kind}</td><td>{money(p.amount)}</td><td>{p.proforma_url ? <div className="receipt-actions"><button className="outline-btn" type="button" onClick={() => downloadProformaPdf(p)}>↓ PDF</button><button className="outline-btn" type="button" onClick={() => window.open(p.proforma_url, "_blank", "noopener")}>Print</button></div> : <span className="muted">—</span>}</td></tr>)}</tbody></table></div> : <p className="muted">No payments match these filters.</p>}
        <div className="panel-heading" style={{ marginTop: 14 }}><div><h3>Balance summary</h3></div></div>
        <div className="table-scroll"><table><thead><tr><th>COURSE / SEASON</th><th>PRICE</th><th>PAID</th><th>DUE</th></tr></thead><tbody>{filteredApplications.map((item) => <tr key={item.id}><td>{localized(item, "target_title")} <small className="table-sub">{localized(item, "season_name")}</small></td><td>{money(item.price_at_enrollment)}</td><td>{money(item.amount_paid)}</td><td>{money(item.balance_due)}</td></tr>)}</tbody></table></div>
      </section>}

      {studentTab === "attendance" && <section className="panel">
        <div className="panel-heading"><div><h3>Attendance</h3><p>Attendance records across this student's courses/sessions.</p></div></div>
        {filterControls}
        {filteredRecords.length ? <div className="table-scroll"><table><thead><tr><th>SESSION</th><th>COURSE / SEASON</th><th>STATUS</th></tr></thead><tbody>{filteredRecords.map((record) => {
          const session = props.sessions.find((item) => item.id === record.session);
          const enrollment = selectedApplications.find((item) => item.id === record.enrollment);
          return <tr key={record.id}><td><b>Session {record.session_number}</b><small className="table-sub">{session ? `${dateLabel(session.date)}${session.topic ? ` · ${session.topic}` : ""}${session.substitute_teacher_name ? ` · Substitute: ${session.substitute_teacher_name}` : ""}` : ""}</small></td><td>{localized(enrollment, "target_title") || session?.season_name || "—"}<small className="table-sub">{enrollment?.season_name || ""}{enrollment && isCancelledEnrollment(enrollment) ? " · Cancelled" : ""}</small></td><td><span className={`status-badge ${statusClass(record.status)}`}>{STATUS_LABELS[record.status]}</span></td></tr>;
        })}</tbody></table></div> : <p className="muted">No attendance matches these filters.</p>}
      </section>}
    </>;
  }

  return <>
    <StaffPageHeading eyebrow="LEARNER DIRECTORY" title="Students" subtitle="See applications, interests, finished courses, cancellations and attendance for every student." actions={<ExportExcelButton filename="learn-me-students.xlsx" sheetName="Students" label="Export Excel" headers={exportHeaders} rows={exportData} />} />
    <div className="staff-toolbar">
      <div className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, email, phone, course or interest..." /></div>
      <SelectMenu label="Filter students by course" value={formationId} onChange={setFormationId} options={[{ value: "all", label: "All courses" }, ...props.formations.map((formation) => ({ value: String(formation.id), label: localized(formation, "title") }))]} />
      <SelectMenu label="Filter students by program" value={programId} onChange={setProgramId} options={[{ value: "all", label: "All programs" }, ...props.programs.map((program) => ({ value: String(program.id), label: localized(program, "title") }))]} />
    </div>
    <div className="season-filter-tabs">{[["all", "All students"], ["applied", "Has application"], ["not-applied", "No application"], ["interested", "Interested"], ["finished", "Finished a course"], ["active", "Active"], ["cancelled", "Cancelled / left"]].map(([value, label]) => <button key={value} className={stateFilter === value ? "active" : ""} onClick={() => setStateFilter(value)}>{label}</button>)}</div>
    <div className="panel table-panel">
      <div className="table-summary"><b>{rows.length} student{rows.length === 1 ? "" : "s"}</b><span>Click a row to open full information.</span></div>
      {rows.length ? <div className="table-scroll"><table className="staff-data-table"><thead><tr><th>Student</th><th>Contact</th><th>Applications</th><th>Interests</th><th>Progress</th><th>Actions</th></tr></thead><tbody>
        {rows.map((student) => {
          const history = applicationsFor(student);
          const cancelled = history.filter(isCancelledEnrollment).length;
          const finished = history.filter((item) => item.status === "COMPLETED").length;
          const active = history.filter((item) => !isCancelledEnrollment(item) && ["APPLIED","CONTACTED","SELECTED","PAYMENT_PENDING","ENTRANCE_PAID","CONFIRMED","IN_PROGRESS"].includes(item.status)).length;
          const interests = student.interests || [];
          return <tr key={student.id} className="clickable-row" onClick={() => setOpenId(student.id)}>
            <td><div className="table-primary"><b>{student.full_name}</b><small className="table-sub">@{student.username} · Joined {dateLabel(student.created_at.slice(0, 10))}</small></div></td>
            <td><div className="table-primary"><span>{student.email || "—"}</span><small className="table-sub">{student.phone_number || "—"}</small></div></td>
            <td><b>{history.length}</b>{history.length > 0 && <small className="table-sub">{history.slice(0, 2).map((i) => localized(i, "target_title")).join(", ")}{history.length > 2 ? ` +${history.length - 2}` : ""}</small>}</td>
            <td>{interests.length ? <><b>{interests.length}</b><small className="table-sub">{interestNames(student).slice(0, 2).join(", ")}{interests.length > 2 ? ` +${interests.length - 2}` : ""}</small></> : <span className="muted">—</span>}</td>
            <td><div className="table-pills">{finished > 0 && <span className="status-badge completed">{finished} finished</span>}{active > 0 && <span className="status-badge published">{active} active</span>}{cancelled > 0 && <span className="status-badge cancelled">{cancelled} cancelled</span>}{!finished && !active && !cancelled && <span className="muted">—</span>}</div></td>
            <td><div className="table-actions" onClick={(e) => e.stopPropagation()}><button className="outline-btn" type="button" onClick={() => setOpenId(student.id)}>Open</button><button className="outline-btn" type="button" onClick={() => props.onEdit({ kind: "student", item: student })}><Edit3 size={14} /> Edit</button></div></td>
          </tr>;
        })}
      </tbody></table></div> : <EmptyState title="No students found" body="Try another filter or clear the search." action={() => { setQuery(""); setFormationId("all"); setProgramId("all"); setStateFilter("all"); }} />}
    </div>
  </>;
}

function AttendancePage(props: { seasons: Season[]; formations: Formation[]; programs: Program[]; sessions: ClassSession[]; enrollments: Enrollment[]; attendance: Attendance[]; payments: Payment[]; attendanceSeasonId: string; setAttendanceSeasonId: (value: string) => void; attendanceSessionId: string; setAttendanceSessionId: (value: string) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean>; busy: boolean }) {
  const [formationId, setFormationId] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [addingClass, setAddingClass] = useState(false);
  const [paying, setPaying] = useState<Enrollment | null>(null);
  const [classTab, setClassTab] = useState<"details" | "students">("students");
  useEffect(() => { setClassTab("students"); }, [props.attendanceSessionId]);
  const seasonChoices = props.seasons.filter((season) => ["OPEN","STARTED", "COMPLETED"].includes(season.status) && seasonIncludesFormation(season, formationId, props.programs));
  const seasonValue = seasonChoices.some((season) => String(season.id) === props.attendanceSeasonId) ? props.attendanceSeasonId : "";
  const selectedSeason = props.seasons.find((s) => String(s.id) === seasonValue);
  const groups = selectedSeason?.groups || [];
  const seasonSessions = props.sessions.filter((session) => String(session.season) === seasonValue && (groupFilter === "all" || String(session.group || "") === groupFilter));
  const selectedSession = seasonSessions.find((session) => String(session.id) === props.attendanceSessionId) || props.sessions.find((session) => String(session.id) === props.attendanceSessionId && String(session.season) === seasonValue);
  const roster = props.enrollments.filter((item) => String(item.season) === seasonValue && (!selectedSession?.group || item.group === selectedSession.group) && ["SELECTED", "PAYMENT_PENDING", "ENTRANCE_PAID", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "LEFT"].includes(item.status));
  const record = (enrollmentId: number) => props.attendance.find((item) => item.session === selectedSession?.id && item.enrollment === enrollmentId);
  const latestPaymentFor = (enrollmentId: number) => props.payments.filter((p) => (p.enrollment_summary?.id || p.enrollment_id) === enrollmentId).sort((a,b) => String(b.received_at).localeCompare(String(a.received_at)))[0];
  const mark = (enrollment: Enrollment, status: Attendance["status"]) => {
    if (!selectedSession) return;
    const existing = record(enrollment.id);
    void props.runMutation(() => existing ? api.patch(`/attendance/${existing.id}/`, { status }) : api.post("/attendance/", { session: selectedSession.id, enrollment: enrollment.id, status }), "Attendance saved.");
  };
  const markAndPresent = async (enrollment: Enrollment, status: Attendance["status"]) => {
    if (!selectedSession) return;
    const existing = record(enrollment.id);
    await props.runMutation(() => existing ? api.patch(`/attendance/${existing.id}/`, { status }) : api.post("/attendance/", { session: selectedSession.id, enrollment: enrollment.id, status }), status === "PRESENT" ? "Attendance marked present." : "Attendance saved.");
  };
  const markAllPresent = () => {
    if (!selectedSession) return;
    const missing = roster.filter((enrollment) => record(enrollment.id)?.status !== "PRESENT");
    if (!missing.length) return;
    void props.runMutation(async () => {
      for (const enrollment of missing) {
        const existing = record(enrollment.id);
        if (existing) await api.patch(`/attendance/${existing.id}/`, { status: "PRESENT" });
        else await api.post("/attendance/", { session: selectedSession.id, enrollment: enrollment.id, status: "PRESENT" });
      }
    }, "Everyone on this roster is marked present.");
  };
  const completedHours = seasonSessions.filter((s) => s.is_completed).reduce((sum, s) => sum + Number(s.hours || 0), 0);
  const plannedHours = Number(selectedSeason?.planned_hours || 0);

  if (selectedSession) {
    const present = roster.filter((item) => record(item.id)?.status === "PRESENT").length;
    const unmarked = roster.filter((item) => !record(item.id)).length;
    const stillDue = roster.filter((item) => Number(item.balance_due) > 0).length;
    return <>
      <StaffPageHeading eyebrow="CLASS DETAIL" title={selectedSession.topic || `Session ${selectedSession.session_number}`} subtitle={`${localized(selectedSeason, "name") || ""} · ${selectedSession.group_name || "All groups"} · ${dateLabel(selectedSession.date)}. Set class details, who came, and payments.`} actions={<div className="heading-actions"><button className="outline-btn" onClick={() => props.setAttendanceSessionId("")}>← Back to classes</button><ExportExcelButton filename={`attendance-session-${selectedSession.session_number}.xlsx`} sheetName="Attendance" label="Export attendance" headers={["Student", "Course", "Attendance", "Payment status", "Paid (DZD)", "Balance due (DZD)"]} rows={roster.map((enrollment) => { const rec = record(enrollment.id); return [enrollment.student_name, localized(enrollment, "target_title"), rec?.status ? (STATUS_LABELS[rec.status] || rec.status) : "Unmarked", STATUS_LABELS[enrollment.payment_status] || enrollment.payment_status, Number(enrollment.amount_paid || 0), Number(enrollment.balance_due || 0)]; })} /><button className="outline-btn" onClick={markAllPresent}>Mark remaining present</button></div>} />
      <div className="attendance-controls">
        <div className="attendance-count"><b>{present}<small> / {roster.length}</small></b><span>{unmarked ? `${unmarked} unmarked` : "Present"}</span>{stillDue > 0 && <small className="due-flag">{stillDue} still owe</small>}</div>
        <div className="attendance-count"><b>{completedHours.toFixed(2)}<small>{plannedHours > 0 ? ` / ${plannedHours}` : ""}</small></b><span>Completed hours</span></div>
      </div>

      <div className="season-filter-tabs" style={{ marginBottom: 14 }}>
        <button className={classTab === "students" ? "active" : ""} onClick={() => setClassTab("students")}>Students & payments</button>
        <button className={classTab === "details" ? "active" : ""} onClick={() => setClassTab("details")}>Class details</button>
      </div>

      {classTab === "details" && <SessionTeachingForm key={`${selectedSession.id}-${selectedSession.hours}-${selectedSession.teacher}-${selectedSession.is_completed}-${selectedSession.date}-${selectedSession.starts_at}-${selectedSession.ends_at}-${selectedSession.substitute_teacher}`} session={selectedSession} runMutation={props.runMutation} />}

      {classTab === "students" && <div className="panel attendance-panel">
        <div className="panel-heading"><div><h3>Group members</h3><p>Mark attendance and record payment for payable students. Past and future classes both work; the payment updates the student's enrollment balance.</p></div></div>
        {roster.length ? <div className="table-scroll"><table><thead><tr><th>Student</th><th>Attendance (came?)</th><th>Paid / Due</th><th>Payment for this class</th><th>Receipt</th></tr></thead><tbody>
          {roster.map((enrollment) => {
            const rec = record(enrollment.id);
            const lastPayment = latestPaymentFor(enrollment.id);
            const due = Number(enrollment.balance_due) > 0;
            return <tr key={enrollment.id}>
              <td><div className="attendance-student"><span className="avatar small-avatar">{enrollment.student_name.slice(0, 1)}</span><div><b>{enrollment.student_name}</b><small>{localized(enrollment, "target_title")}</small></div></div></td>
              <td>
                <div className="attendance-actions" style={{ justifyContent: "flex-start" }}>
                  {(["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const).map((status) => <button key={status} className={`${statusClass(status)} ${rec?.status === status ? "chosen" : ""}`} onClick={() => mark(enrollment, status)}>{status === "PRESENT" ? <Check size={14} /> : status === "ABSENT" ? <X size={14} /> : <Clock3 size={14} />} {STATUS_LABELS[status]}</button>)}
                </div>
              </td>
              <td>
                <span className={`status-badge ${statusClass(enrollment.payment_status)}`}>{STATUS_LABELS[enrollment.payment_status] || enrollment.payment_status}</span>
                <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>Paid {money(enrollment.amount_paid)} · due {money(enrollment.balance_due)}</div>
              </td>
              <td>
                {canRecordPayment(enrollment) ? <>
                  <button className="btn btn-primary btn-small" title="Record a payment toward this enrollment. The class is noted in the payment." onClick={() => setPaying(enrollment)}>Set payment</button>
                  <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>Remaining {money(enrollment.balance_due)}</div>
                </> : due ? <>
                  <span className="status-badge draft">Payment locked</span>
                  <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>{STATUS_LABELS[enrollment.status]} · change status in Applications</div>
                </> : <>
                  <span className="status-badge completed">Fully paid</span>
                  <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>No balance left</div>
                </>}
              </td>
              <td>{lastPayment?.proforma_url ? <div className="receipt-actions"><button className="outline-btn" type="button" onClick={() => downloadProformaPdf(lastPayment)}>↓ PDF</button><button className="outline-btn" type="button" onClick={() => window.open(lastPayment.proforma_url, "_blank", "noopener")}>Print</button></div> : <span className="muted">—</span>}</td>
            </tr>;
          })}
        </tbody></table></div> : <EmptyState title="No enrolled students yet" body="Confirmed students for this season/group appear on the roster." action={() => undefined} />}
      </div>}

      {addingClass && selectedSeason && <AddClassModal season={selectedSeason} groups={groups} sessions={seasonSessions} onClose={() => setAddingClass(false)} onSave={async (payload) => {
        const ok = await props.runMutation(() => api.post("/sessions/", payload), "Class created.");
        if (ok) setAddingClass(false);
        return ok;
      }} />}
      {paying && <ClassPaymentModal enrollment={paying} session={selectedSession} onClose={() => setPaying(null)} runMutation={props.runMutation} onSaved={async (status, payment) => { await markAndPresent(paying, status); if (payment?.proforma_url) { downloadProformaPdf(payment); window.open(payment.proforma_url, "_blank", "noopener"); } setPaying(null); }} />}
    </>;
  }

  return <>
    <StaffPageHeading eyebrow="CLASSES & ATTENDANCE" title="Classes" subtitle="Choose a season, then open a class to set details, attendance, and payments." actions={selectedSeason ? <ExportExcelButton filename={`classes-${selectedSeason.id}.xlsx`} sheetName="Classes" headers={["#", "Date", "Start", "End", "Group", "Topic", "Teacher", "Hours", "Status"]} rows={seasonSessions.map((session) => [session.session_number, dateLabel(session.date), session.starts_at || "", session.ends_at || "", session.group_name || "All groups", session.topic || "", session.substitute_teacher_name ? `${session.substitute_teacher_name} (sub)` : (session.teacher_name || ""), Number(session.hours || 0), session.is_completed ? "Completed" : "Planned"])} /> : undefined} />
    <div className="attendance-controls">
      <label><span>Course</span><SelectMenu label="Filter classes by formation" value={formationId} onChange={(value) => { setFormationId(value); props.setAttendanceSeasonId(""); props.setAttendanceSessionId(""); setGroupFilter("all"); }} options={[{ value: "all", label: "All courses" }, ...props.formations.map((formation) => ({ value: String(formation.id), label: localized(formation, "title") }))]} /></label>
      <label><span>Season</span><SelectMenu label="Class season" value={seasonValue} placeholder="Choose a season" onChange={(value) => { props.setAttendanceSeasonId(value); props.setAttendanceSessionId(""); setGroupFilter("all"); }} options={seasonChoices.map((season) => ({ value: String(season.id), label: `${localized(season, "name")} · ${localized(season, "target_title")}` }))} /></label>
      <label><span>Group</span><SelectMenu label="Group" disabled={!seasonValue} value={groupFilter} onChange={(value) => { setGroupFilter(value); props.setAttendanceSessionId(""); }} options={[{ value: "all", label: "All groups" }, ...groups.map((g) => ({ value: String(g.id), label: localized(g, "name") || g.name }))]} /></label>
    </div>

    {selectedSeason ? <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-heading"><div><h3>Class sessions</h3><p>{localized(selectedSeason, "name")} · {seasonSessions.length} class{seasonSessions.length === 1 ? "" : "es"} · {completedHours.toFixed(2)} completed hour{completedHours === 1 ? "" : "s"}{plannedHours > 0 ? ` / ${plannedHours} planned` : ""}. Open a class to manage it.</p></div>
        <div className="heading-actions">
          <button className="outline-btn" onClick={() => setAddingClass(true)}>+ Add class</button>
          {groupFilter !== "all" && <button className="outline-btn" onClick={() => {
            const g = groups.find((x) => String(x.id) === groupFilter);
            if (!g) return;
            if (g.study_weekday === null || g.study_weekday === undefined || !g.study_starts_at || !g.study_ends_at) { window.alert("Set the group's study day/time in Seasons first, then generate."); return; }
            void props.runMutation(() => api.post(`/groups/${g.id}/generate-schedule/`, { weekday: g.study_weekday, starts_at: g.study_starts_at, ends_at: g.study_ends_at }), "Class sessions generated from group schedule.");
          }}>Generate schedule</button>}
        </div>
      </div>
      <div className="table-scroll"><table><thead><tr><th>#</th><th>Date</th><th>Group</th><th>Topic</th><th>Teacher</th><th>Hours</th><th>Status</th><th></th></tr></thead><tbody>
        {seasonSessions.map((session) => <tr key={session.id} style={{ cursor: "pointer" }} onClick={() => props.setAttendanceSessionId(String(session.id))}>
          <td>{session.session_number}</td>
          <td>{dateLabel(session.date)}{session.starts_at ? <small style={{ display:"block", color:"#7a8f99" }}>{session.starts_at}{session.ends_at ? `–${session.ends_at}` : ""}</small> : null}</td>
          <td>{session.group_name || "All groups"}</td>
          <td>{session.topic || <span className="muted">—</span>}</td>
          <td>{session.substitute_teacher_name ? <span title="Substitute">{session.substitute_teacher_name} <small className="muted">(sub)</small></span> : (session.teacher_name || <span className="muted">—</span>)}</td>
          <td>{session.hours || <span className="muted">—</span>}</td>
          <td><span className={`status-badge ${session.is_completed ? "published" : "draft"}`}>{session.is_completed ? "Completed" : "Planned"}</span></td>
          <td><button className="btn btn-primary btn-small" onClick={(e) => { e.stopPropagation(); props.setAttendanceSessionId(String(session.id)); }}>Open</button></td>
        </tr>)}
        {!seasonSessions.length && <tr><td colSpan={8} className="muted">No classes yet. Add one or generate from the group schedule.</td></tr>}
      </tbody></table></div>
    </div> : <EmptyState title="Choose a season" body="Select a course and season to see classes, then open a class to manage attendance and payments." action={() => undefined} />}

    {addingClass && selectedSeason && <AddClassModal season={selectedSeason} groups={groups} sessions={seasonSessions} onClose={() => setAddingClass(false)} onSave={async (payload) => {
      const ok = await props.runMutation(() => api.post("/sessions/", payload), "Class created.");
      if (ok) setAddingClass(false);
      return ok;
    }} />}
  </>;
}


function AddClassModal({ season, groups, sessions, onClose, onSave }: { season: Season; groups: SeasonGroup[]; sessions: ClassSession[]; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const [groupId, setGroupId] = useState(groups[0] ? String(groups[0].id) : "");
  const nextNumber = Math.max(0, ...sessions.filter((s) => (groupId ? String(s.group) === groupId : !s.group)).map((s) => s.session_number)) + 1;
  const [form, setForm] = useState({ session_number: String(nextNumber || 1), date: season.starts_on || "", starts_at: "", ends_at: "", topic: "", hours: "", notes: "" });
  useEffect(() => { setForm((c) => ({ ...c, session_number: String(nextNumber || 1) })); }, [groupId]); // eslint-disable-line
  return <ModalFrame title="Add class" onClose={onClose}><form className="modal-form" onSubmit={async (e) => { e.preventDefault(); await onSave({ season: season.id, group: groupId ? Number(groupId) : null, session_number: Number(form.session_number), date: form.date, starts_at: form.starts_at || null, ends_at: form.ends_at || null, topic: form.topic, hours: form.hours || null, notes: form.notes }); }}>
    {groups.length > 0 && <label>Group<SelectMenu label="Group" value={groupId} onChange={setGroupId} options={groups.map((g) => ({ value: String(g.id), label: localized(g, "name") || g.name }))} /></label>}
    <div className="form-two"><label>Session number<input type="number" min={1} required value={form.session_number} onChange={(e) => setForm({ ...form, session_number: e.target.value })} /></label><label>Date<input type="date" required min={season.starts_on} max={season.ends_on} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label></div>
    <div className="form-two"><label>Starts at<input type="time" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} /></label><label>Ends at<input type="time" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} /></label></div>
    <label>Topic / title<input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder="e.g. Sourdough basics" /></label>
    <div className="form-two"><label>Planned hours <span className="optional">(optional)</span><input type="number" min={0.01} max={24} step="0.01" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} /></label><label>Note <span className="optional">(optional)</span><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Delay reason, room, etc." /></label></div>
    <p className="inline-note">You can reschedule or mark a class delayed later by editing the class details.</p>
    <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Create class</button></div>
  </form></ModalFrame>;
}
function ClassPaymentModal({ enrollment, session, onClose, onSaved, runMutation }: { enrollment: Enrollment; session: ClassSession; onClose: () => void; onSaved: (status: Attendance["status"], payment?: Payment) => Promise<void>; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const due = Number(enrollment.balance_due || 0);
  const feeDue = Math.max(Number(enrollment.entrance_fee_due || 0), 0);
  const [amount, setAmount] = useState(due > 0 ? String(due) : "");
  const [kind, setKind] = useState(feeDue > 0 ? "ENTRANCE_FEE" : "PAYMENT");
  const [method, setMethod] = useState("CASH");
  const [attendanceStatus, setAttendanceStatus] = useState<Attendance["status"]>("PRESENT");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState(`Paid during class ${session.session_number} (${session.date})`);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let created: Payment | null = null;
    const ok = await runMutation(async () => {
      created = await api.post<Payment>("/payments/", { enrollment_id: enrollment.id, amount, kind, method, reference, note });
      return created;
    }, "Payment recorded and totals updated.");
    if (ok) await onSaved(attendanceStatus, created || undefined);
  };
  return <ModalFrame title="Record class payment" onClose={onClose}>
    <div className="payment-context">
      <strong>{enrollment.student_name}</strong>
      <span>{localized(enrollment, "target_title")} · {localized(enrollment, "season_name")}</span>
      <span>Class #{session.session_number} · {dateLabel(session.date)}{session.topic ? ` · ${session.topic}` : ""}</span>
      <small>Paid {money(enrollment.amount_paid)} · due {money(enrollment.balance_due)} · entrance fee due {money(enrollment.entrance_fee_due)}</small>
      <span className={`status-badge ${statusClass(enrollment.payment_status)}`}>{STATUS_LABELS[enrollment.payment_status]}</span>
    </div>
    <form className="modal-form" onSubmit={submit}>
      <div className="form-two">
        <label>Amount paid (DA)<input type="number" min={0.01} max={due} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>Payment type<SelectMenu label="Payment type" value={kind} onChange={setKind} options={[...(feeDue > 0 ? [{ value: "ENTRANCE_FEE", label: "Entrance fee" }] : []), { value: "PAYMENT", label: "Payment" }, { value: "BALANCE", label: "Balance" }, { value: "FULL", label: "Full" }]} /></label>
      </div>
      <div className="form-two">
        <label>Method<SelectMenu label="Payment method" value={method} onChange={setMethod} options={[{ value: "CASH", label: "Cash" }, { value: "BANK_TRANSFER", label: "Bank transfer" }, { value: "CARD", label: "Card" }, { value: "OTHER", label: "Other" }]} /></label>
        <label>Attendance<SelectMenu label="Attendance status" value={attendanceStatus} onChange={(value) => setAttendanceStatus(value as Attendance["status"])} options={[{ value: "PRESENT", label: "Present" }, { value: "LATE", label: "Late" }, { value: "EXCUSED", label: "Excused" }, { value: "ABSENT", label: "Absent" }]} /></label>
      </div>
      <label>Reference <span className="optional">(optional)</span><input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={due <= 0}>Save payment</button></div>
    </form>
  </ModalFrame>;
}


type WorkerRow = {
  id: number; username: string; display_name: string; first_name?: string; last_name?: string; email?: string;
  is_active: boolean; is_superuser?: boolean;
  phone_number?: string; role?: string; status?: "ACTIVE"|"INACTIVE"|"SUSPENDED"; notes?: string;
  total_paid?: string; payments?: Array<{ id:number; amount:string; paid_on:string; note:string; created_by_name?:string }>;
};

function WorkersAdmin() {
  const [workers, setWorkers] = useState<WorkerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editing, setEditing] = useState<WorkerRow | null | "new">(null);
  const [payingWorker, setPayingWorker] = useState<WorkerRow | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter === "ACTIVE" ? "active" : "inactive");
      if (query.trim()) params.set("search", query.trim());
      const data = await api.getAbsolute<WorkerRow[] | { results: WorkerRow[] }>(`/management/api/workers/${params.toString() ? `?${params}` : ""}`);
      setWorkers(Array.isArray(data) ? data : (data.results || []));
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load workers."); }
    finally { setLoading(false); }
  }, [query, statusFilter]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onAdd = () => setEditing("new");
    window.addEventListener("lm:add-worker", onAdd);
    return () => window.removeEventListener("lm:add-worker", onAdd);
  }, []);
  const filtered = workers.filter((w) => {
    if (statusFilter !== "all" && (w.status || (w.is_active ? "ACTIVE" : "INACTIVE")) !== statusFilter) return false;
    return true;
  });
  return <section>
    <div className="staff-page-heading"><div><div className="eyebrow">ADMIN ONLY</div><h1>Workers</h1><p>Create worker accounts, set roles/status, and track how much you paid them.</p></div><div className="heading-actions"><button className="btn btn-primary" onClick={() => setEditing("new")}><Plus size={15} /> Add worker</button></div></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p role="status" className="notice success">{notice}</p>}
    <div className="panel lm-record-form">
      <div className="staff-toolbar">
        <div className="search-box"><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, username, phone, role..." /></div>
        <div style={{ minWidth: 220 }}>
          <SelectMenu label="Worker status filter" value={statusFilter} onChange={setStatusFilter} options={[{ value: "all", label: "All statuses" }, { value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "SUSPENDED", label: "Suspended" }]} placeholder="All statuses" />
        </div>
      </div>
      <div className="table-summary"><b>{filtered.length} worker{filtered.length === 1 ? "" : "s"}</b><span>Click a row to edit.</span></div>
      <div className="table-scroll"><table><thead><tr><th>Name</th><th>Username</th><th>Phone</th><th>Role</th><th>Status</th><th>Total paid</th><th></th></tr></thead><tbody>
        {loading ? <tr><td colSpan={7} className="muted">Loading workers…</td></tr> : filtered.map((w) => <tr key={w.id} style={{ cursor: "pointer" }} onClick={() => setEditing(w)}>
          <td><b>{w.display_name || w.username}</b><div className="muted" style={{ fontSize: 12 }}>{w.email || "—"}</div></td>
          <td>@{w.username}</td>
          <td>{w.phone_number || "—"}</td>
          <td>{w.role || <span className="muted">No role</span>}</td>
          <td><span className={`status-badge ${(w.status || (w.is_active ? "ACTIVE" : "INACTIVE")) === "ACTIVE" ? "published" : "draft"}`}>{w.status || (w.is_active ? "ACTIVE" : "INACTIVE")}</span></td>
          <td>{money(w.total_paid || "0")}</td>
          <td><div style={{ display:"flex", gap:8 }}><button className="outline-btn" onClick={(e) => { e.stopPropagation(); setEditing(w); }}>Edit</button><button className="outline-btn" onClick={(e) => { e.stopPropagation(); setPayingWorker(w); }}>Pay</button></div></td>
        </tr>)}
        {!loading && !filtered.length && <tr><td colSpan={7} className="muted">No workers found.</td></tr>}
      </tbody></table></div>
    </div>

    {editing && <WorkerEditor worker={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={async (msg) => { setNotice(msg); setEditing(null); await load(); }} />}
    {payingWorker && <WorkerPaymentModal worker={payingWorker} onClose={() => setPayingWorker(null)} onSaved={async () => { setNotice("Worker payment recorded."); setPayingWorker(null); await load(); }} />}
  </section>;
}

function WorkerEditor({ worker, onClose, onSaved }: { worker: WorkerRow | null; onClose: () => void; onSaved: (msg: string) => Promise<void> }) {
  const [form, setForm] = useState({
    username: worker?.username || "", password: "", first_name: worker?.first_name || "", last_name: worker?.last_name || "",
    email: worker?.email || "", phone_number: worker?.phone_number || "", role: worker?.role || "",
    status: (worker?.status || (worker?.is_active === false ? "INACTIVE" : "ACTIVE")) as "ACTIVE" | "INACTIVE" | "SUSPENDED", notes: worker?.notes || "", is_superuser: !!worker?.is_superuser,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSaving(true); setError("");
    try {
      const payload: Record<string, unknown> = {
        username: form.username, first_name: form.first_name, last_name: form.last_name, email: form.email,
        is_superuser: form.is_superuser, role_input: form.role, phone_number_input: form.phone_number, status_input: form.status, notes_input: form.notes,
      };
      if (form.password) payload.password = form.password;
      if (worker) await api.patchAbsolute(`/management/api/workers/${worker.id}/`, payload);
      else { payload.password = form.password; await api.postAbsolute("/management/api/workers/", payload); }
      await onSaved(worker ? "Worker updated." : "Worker account created.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save worker."); }
    finally { setSaving(false); }
  };
  return <ModalFrame title={worker ? "Edit worker" : "Add worker account"} onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="form-two"><label>First name<input value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></label><label>Last name<input value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></label></div>
      <div className="form-two"><label>Username<input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label><label>{worker ? "New password (optional)" : "Password"}<input type="password" required={!worker} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={worker ? "Leave blank to keep current" : ""} /></label></div>
      <div className="form-two"><label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label><label>Phone number<input value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} placeholder="+213 ..." /></label></div>
      <div className="form-two"><label>Role in company<input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="e.g. Manager, Store salesman, Formations manager" /></label><label>Status<SelectMenu label="Worker status" value={form.status} onChange={(v) => setForm({ ...form, status: v as "ACTIVE" | "INACTIVE" | "SUSPENDED" })} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "SUSPENDED", label: "Suspended" }]} /></label></div>
      <label>Notes <span className="optional">(optional)</span><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Internal notes..." /></label>
      <label className="check-row"><input type="checkbox" checked={form.is_superuser} onChange={(e) => setForm({ ...form, is_superuser: e.target.checked })} /> Superuser/admin access</label>
      {worker && <div className="payment-context" style={{ marginTop: 8 }}><small>Total paid: {money(worker.total_paid || "0")}</small></div>}
      <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : worker ? "Save worker" : "Create worker"}</button></div>
    </form>
  </ModalFrame>;
}

function WorkerPaymentModal({ worker, onClose, onSaved }: { worker: WorkerRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0,10));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<Array<{ id:number; amount:string; paid_on:string; note:string; created_by_name?:string }>>(worker.payments || []);
  useEffect(() => { void api.getAbsolute<Array<{ id:number; amount:string; paid_on:string; note:string; created_by_name?:string }>>(`/management/api/workers/${worker.id}/payments/`).then(setRows).catch(() => undefined); }, [worker.id]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSaving(true); setError("");
    try {
      await api.postAbsolute(`/management/api/workers/${worker.id}/payments/`, { amount, paid_on: paidOn, note });
      await onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save payment."); }
    finally { setSaving(false); }
  };
  return <ModalFrame title={`Pay worker · ${worker.display_name || worker.username}`} onClose={onClose}>
    <div className="payment-context"><strong>{worker.display_name || worker.username}</strong><span>{worker.role || "Worker"} · @{worker.username}</span><small>Total paid so far: {money(worker.total_paid || "0")}</small></div>
    <form className="modal-form" onSubmit={submit}>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="form-two"><label>Amount (DA)<input type="number" min={0.01} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label><label>Paid on<input type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label></div>
      <label>Note <span className="optional">(optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Salary, bonus, advance..." /></label>
      <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Record payment"}</button></div>
    </form>
    <div className="panel-heading" style={{ marginTop: 14 }}><div><h3>Payment history</h3></div></div>
    <div className="table-scroll"><table><thead><tr><th>Date</th><th>Amount</th><th>Note</th></tr></thead><tbody>
      {rows.map((p) => <tr key={p.id}><td>{dateLabel(p.paid_on)}</td><td>{money(p.amount)}</td><td>{p.note || "—"}</td></tr>)}
      {!rows.length && <tr><td colSpan={3} className="muted">No payments recorded.</td></tr>}
    </tbody></table></div>
  </ModalFrame>;
}
function CataloguePage(props: { formations: Formation[]; categories: Category[]; tags: Tag[]; onEdit: (editor: Editor) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [level, setLevel] = useState("all");
  const [published, setPublished] = useState("all");
  const rows = props.formations.filter((formation) => {
    const haystack = `${formation.title} ${formation.title_ar || ""} ${formation.short_description || ""} ${(formation.categories || []).map((c) => `${c.name} ${c.name_ar || ""}`).join(" ")}`.toLowerCase();
    if (query.trim() && !haystack.includes(query.toLowerCase())) return false;
    if (categoryId !== "all" && !formation.categories.some((c) => String(c.id) === categoryId)) return false;
    if (level !== "all" && formation.level !== level) return false;
    if (published === "published" && !formation.is_published) return false;
    if (published === "draft" && formation.is_published) return false;
    return true;
  });
  return <>
    <StaffPageHeading eyebrow="CONTENT MANAGEMENT" title="Courses" subtitle="Create, filter, and edit your courses." actions={<div className="heading-actions"><ExportExcelButton filename="learn-me-courses.xlsx" sheetName="Courses" headers={["Course", "Teacher", "Categories", "Tags", "Level", "Delivery mode", "Duration (h)", "Price (DZD)", "Entrance fee (DZD)", "Status"]} rows={rows.map((formation) => [localized(formation, "title"), formation.teacher_name || "", (formation.categories || []).map((c) => localized(c, "name")).join(", "), (formation.tags || []).map((t) => localized(t, "name")).join(", "), levelLabel(formation.level), deliveryModeLabel(formation.delivery_mode || "ONSITE"), Number(formation.duration_hours || 0), Number(formation.price || 0), Number(formation.entrance_fee || 0), formation.is_published ? "Published" : "Draft"])} /><button className="btn btn-primary" onClick={() => props.onEdit({ kind: "formation" })}><Plus size={15} /> Add course</button></div>} />
    <div className="staff-toolbar">
      <div className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses..." /></div>
      <SelectMenu label="Filter by category" value={categoryId} onChange={setCategoryId} options={[{ value: "all", label: "All categories" }, ...props.categories.map((category) => ({ value: String(category.id), label: localized(category, "name") }))]} />
      <SelectMenu label="Filter by level" value={level} onChange={setLevel} options={[{ value: "all", label: "All levels" }, ...LEVELS.filter((item) => item.value).map((item) => ({ value: item.value, label: item.label }))]} />
      <SelectMenu label="Filter by status" value={published} onChange={setPublished} options={[{ value: "all", label: "All statuses" }, { value: "published", label: "Published" }, { value: "draft", label: "Draft" }]} />
    </div>
    <div className="panel table-panel">
      <div className="table-summary"><b>{rows.length} course{rows.length === 1 ? "" : "s"}</b><span>Click a row to edit details, teacher, categories, tags, and kit.</span></div>
      {rows.length ? <div className="table-scroll"><table className="staff-data-table"><thead><tr><th>Course</th><th>Category</th><th>Level</th><th>Duration</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {rows.map((formation) => <tr key={formation.id} className="clickable-row" onClick={() => props.onEdit({ kind: "formation", item: formation })}>
          <td><div className="table-primary"><b>{localized(formation, "title")}</b><small className="table-sub">{formation.teacher_name || "No teacher assigned"}{formation.tags?.length ? ` · ${formation.tags.map((t) => localized(t, "name")).join(", ")}` : ""}</small></div></td>
          <td>{formation.categories?.length ? formation.categories.map((c) => localized(c, "name")).join(", ") : <span className="muted">Uncategorised</span>}</td>
          <td>{levelLabel(formation.level)}</td>
          <td>{formation.duration_hours} h{formation.duration_weeks ? ` · ${formation.duration_weeks} w` : ""}</td>
          <td><b>{money(formation.price)}</b>{Number(formation.entrance_fee) > 0 && <small className="table-sub">Entrance {money(formation.entrance_fee)}</small>}</td>
          <td><span className={`status-badge ${formation.is_published ? "published" : "draft"}`}>{formation.is_published ? "Published" : "Draft"}</span></td>
          <td><div className="table-actions" onClick={(e) => e.stopPropagation()}><button className="outline-btn" type="button" onClick={() => props.onEdit({ kind: "formation", item: formation })}><Edit3 size={14} /> Edit</button><button className="outline-btn danger-text-btn" type="button" onClick={() => { if (window.confirm(`Delete ${localized(formation, "title")}?`)) void props.runMutation(() => api.delete(`/catalog/${formation.slug}/`), "Course deleted."); }}>Delete</button></div></td>
        </tr>)}
      </tbody></table></div> : <EmptyState title="No courses found" body="Try another filter, or create a new course." action={() => props.onEdit({ kind: "formation" })} />}
    </div>
  </>;
}

function ProgramsPage(props: { programs: Program[]; formations: Formation[]; categories: Category[]; tags: Tag[]; onEdit: (editor: Editor) => void; runMutation: (work: () => Promise<unknown>, success: string) => Promise<boolean> }) {
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [tagId, setTagId] = useState("all");
  const [courseId, setCourseId] = useState("all");
  const [published, setPublished] = useState("all");
  const formationById = new Map(props.formations.map((f) => [f.id, f]));
  const rows = props.programs.filter((program) => {
    const linked = program.formations.map((item) => formationById.get(item.id)).filter(Boolean) as Formation[];
    const haystack = `${program.title} ${program.title_ar ?? ""} ${program.summary ?? ""} ${program.formations.map((i) => `${i.title} ${i.title_ar ?? ""}`).join(" ")} ${(program.categories || []).map((c) => `${c.name} ${c.name_ar || ""}`).join(" ")}`.toLowerCase();
    if (query.trim() && !haystack.includes(query.toLowerCase())) return false;
    if (categoryId !== "all") {
      const inProgram = (program.categories || []).some((c) => String(c.id) === categoryId);
      const inCourse = linked.some((f) => (f.categories || []).some((c) => String(c.id) === categoryId));
      if (!inProgram && !inCourse) return false;
    }
    if (tagId !== "all") {
      const inCourse = linked.some((f) => (f.tags || []).some((t) => String(t.id) === tagId));
      if (!inCourse) return false;
    }
    if (courseId !== "all" && !program.formations.some((f) => String(f.id) === courseId)) return false;
    if (published === "published" && !program.is_published) return false;
    if (published === "draft" && program.is_published) return false;
    return true;
  });
  return <>
    <StaffPageHeading eyebrow="LEARNING PATHS" title="Programs" subtitle="Group formations into a sequence with one program price." actions={<div className="heading-actions"><ExportExcelButton filename="learn-me-programs.xlsx" sheetName="Programs" headers={["Program", "Summary", "Courses", "Categories", "Price (DZD)", "Entrance fee (DZD)", "Status"]} rows={rows.map((program) => { const linked = program.formations.map((item) => formationById.get(item.id)).filter(Boolean) as Formation[]; const cats = [...new Map([...(program.categories || []), ...linked.flatMap((f) => f.categories || [])].map((c) => [c.id, c])).values()]; return [localized(program, "title"), localized(program, "summary") || "", program.formations.map((i) => localized(i, "title")).join(", "), cats.map((c) => localized(c, "name")).join(", "), Number(program.price || 0), Number(program.entrance_fee || 0), program.is_published ? "Published" : "Draft"]; })} /><button className="btn btn-primary" onClick={() => props.onEdit({ kind: "program" })}><Plus size={15} /> Add program</button></div>} />
    <div className="staff-toolbar">
      <div className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search programs..." /></div>
      <SelectMenu label="Filter by course" value={courseId} onChange={setCourseId} options={[{ value: "all", label: "All courses" }, ...props.formations.map((f) => ({ value: String(f.id), label: localized(f, "title") }))]} />
      <SelectMenu label="Filter by category" value={categoryId} onChange={setCategoryId} options={[{ value: "all", label: "All categories" }, ...props.categories.map((c) => ({ value: String(c.id), label: localized(c, "name") }))]} />
      <SelectMenu label="Filter by tag" value={tagId} onChange={setTagId} options={[{ value: "all", label: "All tags" }, ...props.tags.map((t) => ({ value: String(t.id), label: localized(t, "name") }))]} />
      <SelectMenu label="Filter by status" value={published} onChange={setPublished} options={[{ value: "all", label: "All statuses" }, { value: "published", label: "Published" }, { value: "draft", label: "Draft" }]} />
    </div>
    <div className="panel table-panel">
      <div className="table-summary"><b>{rows.length} program{rows.length === 1 ? "" : "s"}</b><span>Manage program details, included courses, and pricing.</span></div>
      {rows.length ? <div className="table-scroll"><table className="staff-data-table"><thead><tr><th>Program</th><th>Courses</th><th>Categories</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {rows.map((program) => {
          const linked = program.formations.map((item) => formationById.get(item.id)).filter(Boolean) as Formation[];
          const cats = [...new Map([...(program.categories || []), ...linked.flatMap((f) => f.categories || [])].map((c) => [c.id, c])).values()];
          return <tr key={program.id} className="clickable-row" onClick={() => props.onEdit({ kind: "program", item: program })}>
            <td><div className="table-primary"><b>{localized(program, "title")}</b><small className="table-sub">{localized(program, "summary") || "No summary"}</small></div></td>
            <td>{program.formations.length ? <div className="table-pills">{program.formations.map((item) => <span key={item.id} className="program-course-pill">{localized(item, "title")}</span>)}</div> : <span className="muted">No courses</span>}</td>
            <td>{cats.length ? cats.map((c) => localized(c, "name")).join(", ") : <span className="muted">—</span>}</td>
            <td><b>{money(program.price)}</b>{Number(program.entrance_fee) > 0 && <small className="table-sub">Entrance {money(program.entrance_fee)}</small>}</td>
            <td><span className={`status-badge ${program.is_published ? "published" : "draft"}`}>{program.is_published ? "Published" : "Draft"}</span></td>
            <td><div className="table-actions" onClick={(e) => e.stopPropagation()}><button className="outline-btn" type="button" onClick={() => props.onEdit({ kind: "program", item: program })}><Edit3 size={14} /> Edit</button><button className="outline-btn danger-text-btn" type="button" onClick={() => { if (window.confirm(`Delete ${localized(program, "title")}?`)) void props.runMutation(() => api.delete(`/programs/${program.slug}/`), "Program deleted."); }}>Delete</button></div></td>
          </tr>;
        })}
      </tbody></table></div> : <EmptyState title="No programs found" body={props.programs.length ? "Try another filter or search." : "Create a program to combine formations."} action={() => { setQuery(""); setCategoryId("all"); setTagId("all"); setCourseId("all"); setPublished("all"); if (!props.programs.length) props.onEdit({ kind: "program" }); }} />}
    </div>
  </>;
}

function SeasonKitModal({ season, onClose }: { season: Season; onClose: () => void }) {
  const [data, setData] = useState<SeasonComponents | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setData(null);
    setError("");
    void api.get<SeasonComponents>(`/seasons/${season.id}/components/`).then(setData).catch((err) => setError(errorMessage(err)));
  }, [season.id]);
  const rows = data?.components || [];
  const shortLines = rows.filter((row) => !row.is_available && !row.is_optional).length;
  return <ModalFrame title={`Component kit · ${localized(season, "name")}`} wide onClose={onClose}>
    <p className="modal-intro">This aggregate shows the store products needed to prepare the season. Quantities per student are multiplied by confirmed students and checked against current stock.</p>
    {error && <p className="form-error">{error}</p>}
    {!data && !error && <p className="muted">Loading kit…</p>}
    {data && <>
      <div className="kit-summary">
        <div><small>SEASON</small><b>{localized(data, "season_name")}</b><span>{localized(data, "target_title")}</span></div>
        <div><small>CONFIRMED STUDENTS</small><b>{data.confirmed_students}</b><span>{rows.length} product line{rows.length === 1 ? "" : "s"}</span></div>
        <div><small>STOCK CHECK</small><b>{shortLines ? `${shortLines} short` : "Ready"}</b><span>{shortLines ? "Order before the season starts" : "All required quantities available"}</span></div>
      </div>
      {rows.length ? <div className="table-scroll"><table><thead><tr><th>PRODUCT</th><th>PER STUDENT</th><th>NEEDED</th><th>IN STOCK</th><th>STATUS</th></tr></thead><tbody>{rows.map((row) => <tr key={row.product_id}><td><b>{localized(row, "product_name")}</b><small className="table-sub">{row.product_reference}{row.is_optional ? " · optional" : ""}{localized(row, "note") ? ` · ${localized(row, "note")}` : ""}</small></td><td>{row.quantity_per_student}</td><td>{row.required_total}</td><td>{row.available_quantity}</td><td><span className={`status-badge ${statusClass(row.is_available ? "CONFIRMED" : "REJECTED")}`}>{row.is_available ? "Ready" : row.is_optional ? "Optional short" : "Short"}</span></td></tr>)}</tbody></table></div> : <EmptyState title="No kit linked" body="Edit the course and link store products to build its component kit." action={onClose} />}
    </>}
    <div className="modal-actions"><a className="outline-btn" href="/store/" target="_blank" rel="noreferrer">Open store</a><button type="button" className="btn btn-primary" onClick={onClose}>Done</button></div>
  </ModalFrame>;
}

function StaffPageHeading({ eyebrow, title, subtitle, actions }: { eyebrow: string; title: string; subtitle: string; actions?: ReactNode }) {
  return <div className="staff-page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}
function Metric({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: ReactNode; note: string; tone: string }) {
  return <div className="metric-card"><span className={`metric-icon ${tone}`}>{icon}</span><small>{label}</small><strong>{value}</strong><span className="metric-note">{note}</span></div>;
}
function WhyCard({ icon, number, title, text }: { icon: ReactNode; number: string; title: string; text: string }) {
  return <article className="why-card"><div className="why-card-top"><span>{icon}</span><small>{number}</small></div><h3>{title}</h3><p>{text}</p><ArrowUpRight size={18} /></article>;
}
function EmptyState({ title, body, action }: { title: string; body: string; action: () => void }) {
  return <div className="empty-state"><span><Search size={22} /></span><h3>{title}</h3><p>{body}</p><button className="outline-btn" onClick={action}>Continue <ArrowRight size={15} /></button></div>;
}
function AuthModal({ mode, busy, onClose, onLogin, onRegister, onSwitch }: { mode: "login" | "register"; busy: boolean; onClose: () => void; onLogin: (username: string, password: string) => void; onRegister: (payload: Record<string, string>) => void; onSwitch: () => void }) {
  const [form, setForm] = useState({ username: "", email: "", first_name: "", last_name: "", phone_number: "", guardian_phone: "", is_minor: "", address_line: "", city: "", wilaya: "", postal_code: "", password: "", account_type: "BOTH" });
  const update = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));
  const submit = (event: FormEvent) => { event.preventDefault(); if (mode === "login") onLogin(form.username, form.password); else onRegister(form); };
  return <ModalFrame title={mode === "login" ? "Welcome back" : "Start your learning journey"} onClose={onClose}><p className="modal-intro">{mode === "login" ? "Sign in with the username and password for your account." : "Create one account as a client, student, or both. Our team reviews course applications before a place is confirmed."}</p><form onSubmit={submit} className="modal-form">{mode === "register" && <><div className="form-two"><label>First name<input required value={form.first_name} onChange={(event) => update("first_name", event.target.value)} /></label><label>Last name<input required value={form.last_name} onChange={(event) => update("last_name", event.target.value)} /></label></div><label>Email address<input type="email" required value={form.email} onChange={(event) => update("email", event.target.value)} /></label><label>Phone number<input required value={form.phone_number} onChange={(event) => update("phone_number", event.target.value)} placeholder="+213 ..." /></label><label>Parent / guardian phone <span className="optional">optional unless minor</span><input value={form.guardian_phone} onChange={(event) => update("guardian_phone", event.target.value)} placeholder="Father or guardian phone" /></label><label className="modal-check"><input type="checkbox" checked={form.is_minor === "true"} onChange={(event) => update("is_minor", event.target.checked ? "true" : "")} /><span>I am a minor (under 18)</span></label><label>Address<input required value={form.address_line} onChange={(event) => update("address_line", event.target.value)} placeholder="Street, building, details" /></label><div className="form-two"><label>City<input required value={form.city} onChange={(event) => update("city", event.target.value)} /></label><label>Wilaya<input required value={form.wilaya} onChange={(event) => update("wilaya", event.target.value)} /></label></div><label>Postal code <span className="optional">optional</span><input value={form.postal_code} onChange={(event) => update("postal_code", event.target.value)} /></label><label>Account role<select value={form.account_type} onChange={(event) => update("account_type", event.target.value)}><option value="BOTH">Client + student</option><option value="CLIENT">Client only</option><option value="STUDENT">Student only</option></select></label></>}<label>Username<input required value={form.username} onChange={(event) => update("username", event.target.value)} autoComplete="username" /></label><label>Password<input type="password" required minLength={8} value={form.password} onChange={(event) => update("password", event.target.value)} /></label><button className="btn btn-primary full-btn" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"} <ArrowRight size={16} /></button></form><div className="modal-switch">{mode === "login" ? "New to Learn Me?" : "Already have an account?"} <button onClick={onSwitch}>{mode === "login" ? "Create an account" : "Log in"}</button></div></ModalFrame>;
}

function ApplyModal({ target, isProgram, seasons, busy, needsAccount, onClose, onApply, onLogin }: { target: Formation | Program; isProgram: boolean; seasons: Season[]; busy: boolean; needsAccount: boolean; onClose: () => void; onApply: (seasonId: number, groupId?: number) => void; onLogin: () => void }) {
  const [seasonId, setSeasonId] = useState(seasons[0] ? String(seasons[0].id) : "");
  const [groupId, setGroupId] = useState("");
  const season = seasons.find(item => String(item.id) === seasonId);
  return <ModalFrame title={isProgram ? "Apply for this program" : "Apply for this course"} onClose={onClose}>
    <p className="modal-intro">Choose the season you want to join. The school will contact you before your place is confirmed.</p>
    <div className="apply-summary">{target.image && <img src={mediaUrl(target.image)} alt="" />}<div><b>{localized(target, "title")}</b><span>{money(season?.effective_price || target.price)}</span></div></div>
    {isProgram && <div className="program-application-courses"><p>Your application includes all these courses:</p><ul>{(target as Program).formations.map(course => <li key={course.id}>{localized(course, "title")}</li>)}</ul></div>}
    <form className="modal-form" onSubmit={event => { event.preventDefault(); if (seasonId) onApply(Number(seasonId), groupId ? Number(groupId) : undefined); }}>
      <label>Available season<SelectMenu label="Available season" value={seasonId} placeholder="Choose a season" onChange={value => { setSeasonId(value); setGroupId(""); }} options={seasons.map(item => ({ value: String(item.id), label: `${localized(item, "name")} · ${dateLabel(item.starts_on)} – ${dateLabel(item.ends_on)} · ${item.remaining_places} places left` }))} /></label>
      {season && season.groups?.length > 0 && <label>Study group<select value={groupId} onChange={event => setGroupId(event.target.value)}><option value="">Let the school assign my group</option>{season.groups.filter(group => ["OPEN", "ACTIVE"].includes(group.status) && group.remaining_places > 0).map(group => <option key={group.id} value={group.id}>{group.name} · {group.remaining_places} places left</option>)}</select></label>}
      {Number(season?.effective_entrance_fee) > 0 && <p className="inline-note">Entrance fee {money(season?.effective_entrance_fee)} holds the place. You can pay that first and the rest later, or pay the full price.</p>}
      {!seasons.length && <p className="inline-note">No new application is available. Seasons may be full, already applied to, or not yet open.</p>}
      {needsAccount && <p className="inline-note">You’ll need a student account before submitting. <button type="button" className="text-btn" onClick={onLogin}>Log in</button></p>}
      <button className="btn btn-primary full-btn" disabled={busy || !seasonId}>Submit application <ArrowRight size={16} /></button>
    </form>
  </ModalFrame>;
}

function FormationEditor({ item, categories, tags, busy, onClose, onSave, onManageCategories, onManageTags }: { item?: Formation; categories: Category[]; tags: Tag[]; busy: boolean; onClose: () => void; onSave: (payload: FormData) => Promise<boolean>; onManageCategories: () => void; onManageTags: () => void }) {
  const { teachers, error: teacherError } = useTeachers();
  const [teacher, setTeacher] = useState(String(item?.teacher || ""));
  const [form, setForm] = useState({ title: item?.title || "", title_ar: item?.title_ar || "", slug: item?.slug || "", short_description: item?.short_description || "", short_description_ar: item?.short_description_ar || "", description: item?.description || "", description_ar: item?.description_ar || "", video_url: item?.video_url || "", level: item?.level || "BEGINNER", delivery_mode: item?.delivery_mode || "ONSITE", duration_hours: String(item?.duration_hours || 1), duration_weeks: item?.duration_weeks ? String(item.duration_weeks) : "", price: item?.price || "0", entrance_fee: item?.entrance_fee || "0", is_published: item?.is_published || false });
  const [categoryIds, setCategoryIds] = useState<number[]>(item?.categories.map((entry) => entry.id) || []);
  const [tagIds, setTagIds] = useState<number[]>(item?.tags.map((entry) => entry.id) || []);
  const [image, setImage] = useState<File | null>(null);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [kit, setKit] = useState<Array<{ product_id: number; quantity: number; is_optional: boolean; note: string; note_ar: string }>>(
    (item?.components || []).map((row) => ({ product_id: row.product, quantity: row.quantity, is_optional: row.is_optional, note: row.note, note_ar: row.note_ar || "" })),
  );
  const [kitProduct, setKitProduct] = useState("");
  const [kitQuantity, setKitQuantity] = useState("1");
  const [kitOptional, setKitOptional] = useState(false);
  useEffect(() => {
    void fetchStoreProducts().then(setProducts).catch(() => setProducts([]));
  }, []);
  const productName = (id: number) => {
    const product = products.find((entry) => entry.id === id);
    if (product) return localized(product, "name");
    const component = item?.components.find((entry) => entry.product === id);
    return localized(component, "product_name") || `Product ${id}`;
  };
  const productRef = (id: number) => products.find((entry) => entry.id === id)?.reference || item?.components.find((entry) => entry.product === id)?.product_reference || "";
  const addKitRow = () => {
    const productId = Number(kitProduct);
    if (!productId) return;
    const quantity = Math.max(1, Number(kitQuantity) || 1);
    setKit((current) => current.some((row) => row.product_id === productId)
      ? current.map((row) => row.product_id === productId ? { ...row, quantity: row.quantity + quantity } : row)
      : [...current, { product_id: productId, quantity, is_optional: kitOptional, note: "", note_ar: "" }]);
    setKitProduct("");
    setKitQuantity("1");
    setKitOptional(false);
  };
  const change = (key: keyof typeof form, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const data = new FormData();
    Object.entries(form).forEach(([key, value]) => data.append(key, String(value)));
    if (image) data.append("image", image);
    data.append("category_ids", JSON.stringify(categoryIds));
    data.append("tag_ids", JSON.stringify(tagIds));
    data.append("teacher", teacher);
    data.append("component_items", JSON.stringify(kit));
    await onSave(data);
  };
  return <ModalFrame title={item ? "Edit course" : "Add a course"} wide onClose={onClose}><form className="modal-form" onSubmit={submit}>
    <p className="inline-note">Fill in English and Arabic so this item appears correctly in both languages.</p>
    <div className="form-two">
      <label>Title<input required value={form.title} onChange={event => { change("title", event.target.value); if (!item) change("slug", slugify(event.target.value)); }} /></label>
      <label>URL slug<input required value={form.slug} onChange={event => change("slug", event.target.value)} /></label>
    </div>
    <label dir="rtl">Arabic title (optional)<input value={form.title_ar} onChange={event => change("title_ar", event.target.value)} /></label>
    <label>Short description<input maxLength={300} value={form.short_description} onChange={event => change("short_description", event.target.value)} /></label>
    <label dir="rtl">Arabic short description (optional)<input maxLength={300} value={form.short_description_ar} onChange={event => change("short_description_ar", event.target.value)} /></label>
    <label>Full description<textarea required value={form.description} onChange={event => change("description", event.target.value)} /></label>
    <label dir="rtl">Arabic full description (optional)<textarea value={form.description_ar} onChange={event => change("description_ar", event.target.value)} /></label>
    <div className="form-two">
      <label>Video URL<input type="url" value={form.video_url} onChange={event => change("video_url", event.target.value)} placeholder="https://youtube.com/..." /></label>
      <label>Image<input type="file" accept="image/*" onChange={event => setImage(event.target.files?.[0] || null)} /></label>
    </div>
    {item?.image && <img className="editor-image-preview" src={mediaUrl(item.image)} alt={item.title} />}
    <label>Teacher<select value={teacher} onChange={event => setTeacher(event.target.value)}><option value="">No teacher assigned</option>{teachers.filter(entry => entry.is_active || String(entry.id) === teacher).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
    {teacherError && <p className="form-error">{teacherError}</p>}
    <div className="form-three">
      <label>Level<SelectMenu label="Course level" value={form.level} onChange={value => change("level", value)} options={LEVELS.filter(level => level.value).map(level => ({ value: level.value, label: level.label }))} /></label>
      <label>Mode<SelectMenu label="Delivery mode" value={form.delivery_mode} onChange={value => change("delivery_mode", value)} options={DELIVERY_MODES.map(mode => ({ value: mode.value, label: mode.label }))} /></label>
      <label>Hours<input type="number" min={1} required value={form.duration_hours} onChange={event => change("duration_hours", event.target.value)} /></label>
    </div>
    <div className="form-three">
      <label>Weeks<input type="number" min={1} value={form.duration_weeks} onChange={event => change("duration_weeks", event.target.value)} /></label>
      <label>Price (DA)<input type="number" min={0} step="0.01" required value={form.price} onChange={event => change("price", event.target.value)} /></label>
      <label>Entrance fee (DA)<input type="number" min={0} max={form.price} step="0.01" required value={form.entrance_fee} onChange={event => change("entrance_fee", event.target.value)} /></label>
    </div>
    <p className="inline-note">The entrance fee holds the place. A student can pay it first and the rest later, or pay the full price at once.</p>
    <label className="check-row"><input type="checkbox" checked={form.is_published} onChange={event => change("is_published", event.target.checked)} /> Publish in the public courses list</label>
    <div className="choice-group"><div className="choice-group-head"><span>Categories</span><button type="button" className="text-btn" onClick={onManageCategories}>Manage categories</button></div><MultiSelectMenu label="Course categories" values={categoryIds.map(String)} onChange={values => setCategoryIds(values.map(Number))} options={categories.map(category => ({ value: String(category.id), label: localized(category, "name") }))} placeholder="Choose categories" /></div>
    <div className="choice-group"><div className="choice-group-head"><span>Tags</span><button type="button" className="text-btn" onClick={onManageTags}>Manage tags</button></div><MultiSelectMenu label="Course tags" values={tagIds.map(String)} onChange={values => setTagIds(values.map(Number))} options={tags.map(tag => ({ value: String(tag.id), label: localized(tag, "name") }))} placeholder="Choose tags" /></div>
    <div className="choice-group"><span>Store component kit</span><p className="inline-note">Link the products students need for this course. Workers use this list to prepare every season and class.</p>
      <div className="kit-picker">
        <SelectMenu label="Store product" value={kitProduct} placeholder={products.length ? "Choose a product" : "No store products available"} onChange={setKitProduct} options={products.map(product => ({ value: String(product.id), label: `${localized(product, "name")} · ${product.reference} · ${money(product.price)}` }))} />
        <input type="number" min={1} value={kitQuantity} onChange={event => setKitQuantity(event.target.value)} aria-label="Quantity per student" />
        <label className="check-row"><input type="checkbox" checked={kitOptional} onChange={event => setKitOptional(event.target.checked)} /> Optional</label>
        <button type="button" className="outline-btn" onClick={addKitRow} disabled={!kitProduct}>Add</button>
      </div>
      {kit.length ? <div className="kit-list">{kit.map(row => <div className="kit-row" key={row.product_id}>
        <div><b>{productName(row.product_id)}</b><span>{productRef(row.product_id)} · {row.quantity} per student{row.is_optional ? " · optional" : ""}</span></div>
        <input value={row.note} placeholder="Note" aria-label={`Note for ${productName(row.product_id)}`} onChange={event => setKit(current => current.map(entry => entry.product_id === row.product_id ? { ...entry, note: event.target.value } : entry))} />
        <input dir="rtl" value={row.note_ar} placeholder="ملاحظة" aria-label={`Arabic note for ${productName(row.product_id)}`} onChange={event => setKit(current => current.map(entry => entry.product_id === row.product_id ? { ...entry, note_ar: event.target.value } : entry))} />
        <input type="number" min={1} value={row.quantity} aria-label={`Quantity for ${productName(row.product_id)}`} onChange={event => setKit(current => current.map(entry => entry.product_id === row.product_id ? { ...entry, quantity: Math.max(1, Number(event.target.value) || 1) } : entry))} />
        <label className="check-row"><input type="checkbox" checked={row.is_optional} onChange={event => setKit(current => current.map(entry => entry.product_id === row.product_id ? { ...entry, is_optional: event.target.checked } : entry))} /> Optional</label>
        <button type="button" className="icon-btn" onClick={() => setKit(current => current.filter(entry => entry.product_id !== row.product_id))} aria-label="Remove component"><X size={15} /></button>
      </div>)}</div> : <p className="muted">No store products linked yet. Students will not see a kit for this course.</p>}
    </div>
    <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : item ? "Save changes" : "Add course"}</button></div>
  </form></ModalFrame>;
}

function ProgramEditor({ item, formations, categories, busy, onClose, onSave, onManageCategories }: { item?: Program; formations: Formation[]; categories: Category[]; busy: boolean; onClose: () => void; onSave: (payload: FormData) => Promise<boolean>; onManageCategories: () => void }) {
  const [form, setForm] = useState({ title: item?.title || "", title_ar: item?.title_ar || "", slug: item?.slug || "", summary: item?.summary || "", summary_ar: item?.summary_ar || "", description: item?.description || "", description_ar: item?.description_ar || "", price: item?.price || "0", entrance_fee: item?.entrance_fee || "0", is_published: item?.is_published || false });
  const [categoryIds, setCategoryIds] = useState<string[]>(item?.categories.map(category => String(category.id)) || []);
  const [formationIds, setFormationIds] = useState<number[]>(item?.formations.map((entry) => entry.id) || []);
  const [image, setImage] = useState<File | null>(null);
  const moveCourse = (index: number, direction: number) => setFormationIds(current => {
    const next = [...current];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    return next;
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const data = new FormData();
    Object.entries(form).forEach(([key, value]) => data.append(key, String(value)));
    if (image) data.append("image", image);
    data.append("formation_ids", JSON.stringify(formationIds));
    data.append("category_ids", JSON.stringify(categoryIds));
    await onSave(data);
  };
  return <ModalFrame title={item ? "Edit program" : "Add a program"} wide onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <div className="form-two">
        <label>Program title<input required value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value, slug: item ? current.slug : slugify(event.target.value) }))} /></label>
        <label>URL slug<input required value={form.slug} onChange={event => setForm(current => ({ ...current, slug: event.target.value }))} /></label>
      </div>
      <label dir="rtl">Arabic program title (optional)<input value={form.title_ar} onChange={event => setForm(current => ({ ...current, title_ar: event.target.value }))} /></label>
      <label>Summary<textarea maxLength={300} rows={2} value={form.summary} onChange={event => setForm(current => ({ ...current, summary: event.target.value }))} placeholder="Short summary shown on program cards" /></label>
      <label dir="rtl">Arabic summary (optional)<textarea maxLength={300} rows={2} value={form.summary_ar} onChange={event => setForm(current => ({ ...current, summary_ar: event.target.value }))} /></label>
      <label>Full description<textarea value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} /></label>
      <label dir="rtl">Arabic full description (optional)<textarea value={form.description_ar} onChange={event => setForm(current => ({ ...current, description_ar: event.target.value }))} /></label>
      <div className="choice-group"><div className="choice-group-head"><span>Categories</span><button type="button" className="text-btn" onClick={onManageCategories}>Manage categories</button></div><MultiSelectMenu label="Program categories" values={categoryIds} onChange={setCategoryIds} options={categories.map(category => ({ value: String(category.id), label: localized(category, "name") }))} placeholder="Choose categories" /></div>
      <div className="form-two">
        <label>Program price (DA)<input type="number" min={0} step="0.01" required value={form.price} onChange={event => setForm(current => ({ ...current, price: event.target.value }))} /></label>
        <label>Entrance fee (DA)<input type="number" min={0} max={form.price} step="0.01" required value={form.entrance_fee} onChange={event => setForm(current => ({ ...current, entrance_fee: event.target.value }))} /></label>
        <label>Image<input type="file" accept="image/*" onChange={event => setImage(event.target.files?.[0] || null)} /></label>
      </div>
      {item?.image && <img className="editor-image-preview" src={mediaUrl(item.image)} alt={item.title} />}
      <div className="choice-group"><span>Courses</span><MultiSelectMenu label="Program courses" values={formationIds.map(String)} onChange={values => setFormationIds(values.map(Number))} options={formations.map(formation => ({ value: String(formation.id), label: localized(formation, "title") }))} placeholder="Choose courses" /></div>
      {formationIds.length > 0 && <div className="choice-group"><span>Courses, in display order</span><ol className="program-course-order">{formationIds.map((id, index) => <li key={id}><span>{localized(formations.find(formation => formation.id === id), "title")}</span><button type="button" className="outline-btn" disabled={index === 0} onClick={() => moveCourse(index, -1)}>Move up</button><button type="button" className="outline-btn" disabled={index === formationIds.length - 1} onClick={() => moveCourse(index, 1)}>Move down</button></li>)}</ol></div>}
      <label className="check-row"><input type="checkbox" checked={form.is_published} onChange={event => setForm(current => ({ ...current, is_published: event.target.checked }))} /> Publish this program</label>
      <div className="modal-actions"><button type="button" className="outline-btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : item ? "Save changes" : "Add program"}</button></div>
    </form>
  </ModalFrame>;
}

function SeasonEditor({ item, formations, programs, busy, onClose, onSave }: { item?: Season; formations: Formation[]; programs: Program[]; busy: boolean; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const [groupName, setGroupName] = useState("Group 1");
  const [groupNameAr, setGroupNameAr] = useState("");
  const [scheduleWeekday, setScheduleWeekday] = useState("4");
  const [scheduleStartsAt, setScheduleStartsAt] = useState("");
  const [scheduleEndsAt, setScheduleEndsAt] = useState("");
  const [useSchedule, setUseSchedule] = useState(false);
  const [targetType, setTargetType] = useState(item?.program ? "program" : "formation");
  const [form, setForm] = useState({ name: item?.name || "", name_ar: item?.name_ar || "", formation: item?.formation ? String(item.formation) : "", program: item?.program ? String(item.program) : "", starts_on: item?.starts_on || "", ends_on: item?.ends_on || "", capacity: String(item?.capacity || 12), planned_hours: String(item?.planned_hours ?? ""), price_override: item?.price_override || "", status: item?.status || "DRAFT" });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (targetType === "formation" && !form.formation) return;
    if (targetType === "program" && !form.program) return;
    await onSave({
      name: form.name, name_ar: form.name_ar,
      formation: targetType === "formation" ? Number(form.formation) : null,
      program: targetType === "program" ? Number(form.program) : null,
      starts_on: form.starts_on, ends_on: form.ends_on,
      capacity: Number(form.capacity),
      planned_hours: form.planned_hours === "" ? 0 : Number(form.planned_hours),
      price_override: form.price_override || null,
      status: form.status,
      ...(!item ? { initial_group_name: groupName, initial_group_name_ar: groupNameAr } : {}),
      ...(!item && useSchedule ? { schedule_weekday: Number(scheduleWeekday), schedule_starts_at: scheduleStartsAt, schedule_ends_at: scheduleEndsAt } : {}),
    });
  };
  return <ModalFrame title={item ? "Edit season" : "Create a season"} onClose={onClose}><form className="modal-form" onSubmit={submit}>
    <label>Season name<input required value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label>
    <label dir="rtl">Arabic season name (optional)<input value={form.name_ar} onChange={event => setForm(current => ({ ...current, name_ar: event.target.value }))} /></label>
    <div className="segmented"><button type="button" className={targetType === "formation" ? "selected" : ""} onClick={() => setTargetType("formation")}>Course</button><button type="button" className={targetType === "program" ? "selected" : ""} onClick={() => setTargetType("program")}>Program</button></div>
    {targetType === "formation" ? <label>Course<SelectMenu label="Season course" value={form.formation} placeholder="Select a course" onChange={value => setForm(current => ({ ...current, formation: value }))} options={formations.map(formation => ({ value: String(formation.id), label: localized(formation, "title") }))} /></label> : <label>Program<SelectMenu label="Season program" value={form.program} placeholder="Select a program" onChange={value => setForm(current => ({ ...current, program: value }))} options={programs.map(program => ({ value: String(program.id), label: localized(program, "title") }))} /></label>}
    <div className="form-two">
      <label>Start date<input type="date" required value={form.starts_on} onChange={event => setForm(current => ({ ...current, starts_on: event.target.value }))} /></label>
      <label>End date<input type="date" min={form.starts_on} required value={form.ends_on} onChange={event => setForm(current => ({ ...current, ends_on: event.target.value }))} /></label>
    </div>
    {!item && <>
      <p className="inline-note">This season starts with one group. You can set its study schedule now and class sessions will be generated.</p>
      <label>First group name<input required maxLength={120} value={groupName} onChange={event => setGroupName(event.target.value)} /></label>
      <label dir="rtl">Arabic group name<input maxLength={120} value={groupNameAr} onChange={event => setGroupNameAr(event.target.value)} /></label>
      <label className="check-row"><input type="checkbox" checked={useSchedule} onChange={event => setUseSchedule(event.target.checked)} /> Generate class schedule for this group</label>
      {useSchedule && <div className="form-three">
        <label>Study day<select value={scheduleWeekday} onChange={event => setScheduleWeekday(event.target.value)}><option value="0">Monday</option><option value="1">Tuesday</option><option value="2">Wednesday</option><option value="3">Thursday</option><option value="4">Friday</option><option value="5">Saturday</option><option value="6">Sunday</option></select></label>
        <label>Starts at<input type="time" required={useSchedule} value={scheduleStartsAt} onChange={event => setScheduleStartsAt(event.target.value)} /></label>
        <label>Ends at<input type="time" required={useSchedule} value={scheduleEndsAt} onChange={event => setScheduleEndsAt(event.target.value)} /></label>
      </div>}
    </>}
    <div className="form-two">
      <label>{item ? "Season capacity" : "First group capacity"}<input type="number" min={1} max={32767} required value={form.capacity} onChange={event => setForm(current => ({ ...current, capacity: event.target.value }))} /></label>
      <label>Planned hours <span className="optional">(can grow)</span><input type="number" min={0} step="0.5" value={form.planned_hours} onChange={event => setForm(current => ({ ...current, planned_hours: event.target.value }))} placeholder="e.g. 40" /></label>
    </div>
    <label>Price override <span className="optional">(optional)</span><input type="number" min={0} step="0.01" value={form.price_override} onChange={event => setForm(current => ({ ...current, price_override: event.target.value }))} /></label>
    {item && <p className="inline-note">Edit each group's student limit and schedule in the Groups page.</p>}
    <label>Registration status<SelectMenu label="Registration status" value={form.status} onChange={value => setForm(current => ({ ...current, status: value as Season["status"] }))} options={[{ value: "DRAFT", label: "Draft" }, { value: "OPEN", label: "Open for applications" }, { value: "CANCELLED", label: "Cancelled" }, ...(!["DRAFT", "OPEN", "CANCELLED"].includes(form.status) ? [{ value: form.status, label: STATUS_LABELS[form.status] || form.status }] : [])]} /></label>
    <button className="btn btn-primary full-btn" disabled={busy || !(targetType === "formation" ? form.formation : form.program) || (useSchedule && (!scheduleStartsAt || !scheduleEndsAt))}>{busy ? "Saving…" : item ? "Save season" : "Create season"}</button>
  </form></ModalFrame>;
}

function StudentEditor({ item, busy, onClose, onSave }: { item?: StudentProfile; busy: boolean; onClose: () => void; onSave: (payload: Record<string, string>) => Promise<boolean> }) {
  const [form, setForm] = useState({ username: item?.username || "", email: item?.email || "", first_name: item?.first_name || "", last_name: item?.last_name || "", phone_number: item?.phone_number || "", password: "" });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => { event.preventDefault(); await onSave(item ? { email: form.email, first_name: form.first_name, last_name: form.last_name, phone_number: form.phone_number } : form); };
  return <ModalFrame title={item ? "Edit student" : "Add student"} onClose={onClose}><form className="modal-form" onSubmit={submit}><div className="form-two"><label>First name<input required value={form.first_name} onChange={(event) => set("first_name", event.target.value)} /></label><label>Last name<input required value={form.last_name} onChange={(event) => set("last_name", event.target.value)} /></label></div><label>Email<input type="email" required value={form.email} onChange={(event) => set("email", event.target.value)} /></label><label>Phone number<input required value={form.phone_number} onChange={(event) => set("phone_number", event.target.value)} /></label>{!item && <><label>Username<input required value={form.username} onChange={(event) => set("username", event.target.value)} /></label><label>Temporary password<input type="password" required value={form.password} onChange={(event) => set("password", event.target.value)} /></label></>}<button className="btn btn-primary full-btn" disabled={busy}>{busy ? "Saving…" : item ? "Save student" : "Create student"}</button></form></ModalFrame>;
}

function SessionEditor({ seasons, busy, onClose, onSave }: { seasons: Season[]; busy: boolean; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const [form, setForm] = useState({ season: "", group: "", session_number: "1", date: "", starts_at: "", ends_at: "", topic: "", notes: "" });
  const season = seasons.find(item => String(item.id) === form.season);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => { event.preventDefault(); await onSave({ ...form, season: Number(form.season), group: form.group ? Number(form.group) : null, session_number: Number(form.session_number), starts_at: form.starts_at || null, ends_at: form.ends_at || null }); };
  return <ModalFrame title="Add class session" onClose={onClose}><form className="modal-form" onSubmit={submit}>
    <label>Season<SelectMenu label="Class season" value={form.season} placeholder="Select season" onChange={value => setForm(current => ({ ...current, season: value, group: "" }))} options={seasons.map(item => ({ value: String(item.id), label: `${localized(item, "name")} · ${localized(item, "target_title")}` }))} /></label>
    <label>Study group<select value={form.group} onChange={event => set("group", event.target.value)}><option value="">All groups — shared class</option>{season?.groups.filter(group => ["OPEN", "ACTIVE"].includes(group.status)).map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
    <div className="form-two"><label>Session number<input type="number" min={1} required value={form.session_number} onChange={event => set("session_number", event.target.value)} /></label><label>Date<input type="date" required min={season?.starts_on} max={season?.ends_on} value={form.date} onChange={event => set("date", event.target.value)} /></label></div>
    <div className="form-two"><label>Starts at<input type="time" value={form.starts_at} onChange={event => set("starts_at", event.target.value)} /></label><label>Ends at<input type="time" value={form.ends_at} onChange={event => set("ends_at", event.target.value)} /></label></div>
    <label>Topic<input value={form.topic} onChange={event => set("topic", event.target.value)} /></label><label>Notes<textarea value={form.notes} onChange={event => set("notes", event.target.value)} /></label>
    {!seasons.length && <p className="inline-note">Create a season before scheduling classes.</p>}<button className="btn btn-primary full-btn" disabled={busy || !form.season}>{busy ? "Saving…" : "Create session"}</button>
  </form></ModalFrame>;
}

function EnrollmentEditor({ students, seasons, busy, onClose, onSave }: { students: StudentProfile[]; seasons: Season[]; busy: boolean; onClose: () => void; onSave: (payload: Record<string, number>) => Promise<boolean> }) {
  const [studentId, setStudentId] = useState("");
  const [seasonId, setSeasonId] = useState("");
  const [groupId, setGroupId] = useState("");
  const season = seasons.find(entry => String(entry.id) === seasonId);
  return <ModalFrame title="Add application" onClose={onClose}><form className="modal-form" onSubmit={event => { event.preventDefault(); void onSave({ student_id: Number(studentId), season: Number(seasonId), ...(groupId ? { group: Number(groupId) } : {}) }); }}>
    <p className="modal-intro">Use this when someone calls or emails and a worker registers the application.</p>
    <label>Student<SelectMenu label="Application student" value={studentId} placeholder="Select student" onChange={setStudentId} options={students.map(student => ({ value: String(student.id), label: `${student.full_name} · ${student.phone_number}` }))} /></label>
    <label>Open season<SelectMenu label="Open season" value={seasonId} placeholder="Select season" onChange={value => { setSeasonId(value); setGroupId(""); }} options={seasons.map(entry => ({ value: String(entry.id), label: `${localized(entry, "name")} · ${localized(entry, "target_title")}` }))} /></label>
    {season && <label>Study group<select value={groupId} onChange={event => setGroupId(event.target.value)}><option value="">Automatic / assign during review</option>{season.groups.map(group => <option key={group.id} value={group.id} disabled={group.remaining_places <= 0 || !["OPEN", "ACTIVE"].includes(group.status)}>{localized(group, "name")} · {group.enrolled_count}/{group.capacity}</option>)}</select></label>}
    <button className="btn btn-primary full-btn" disabled={busy || !studentId || !seasonId}>{busy ? "Creating…" : "Create application"}</button>
  </form></ModalFrame>;
}

function PaymentEditor({ enrollment, busy, onClose, onSave }: { enrollment: Enrollment; busy: boolean; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const feeDue = Math.max(Number(enrollment.entrance_fee_due || 0), 0);
  const balance = Number(enrollment.balance_due || 0);
  const choices = [
    ...(feeDue > 0 ? [{ value: "ENTRANCE_FEE", label: "Entrance fee, pay the rest later", amount: feeDue.toFixed(2) }] : []),
    ...(balance > feeDue ? [{ value: "FULL", label: "Total payment", amount: balance.toFixed(2) }] : []),
    ...(feeDue === 0 && balance > 0 ? [{ value: "BALANCE", label: "Pay the remaining balance", amount: balance.toFixed(2) }] : []),
  ];
  const [kind, setKind] = useState(choices[0]?.value || "FULL");
  const [form, setForm] = useState({ amount: choices[0]?.amount || enrollment.balance_due, method: "CASH", reference: "", note: "" });
  const choose = (value: string) => {
    const choice = choices.find((item) => item.value === value);
    setKind(value);
    if (choice) setForm((current) => ({ ...current, amount: choice.amount }));
  };
  return <ModalFrame title="Record a payment" onClose={onClose}><div className="payment-context"><strong>{enrollment.student_name}</strong><span>{localized(enrollment, "target_title")} · {localized(enrollment, "season_name")}</span><small>Entrance fee {money(enrollment.entrance_fee_at_enrollment)} · still due {money(enrollment.entrance_fee_due)}</small><small>Outstanding balance</small><strong>{money(enrollment.balance_due)}</strong><span className={`status-badge ${statusClass(enrollment.payment_status)}`}>{STATUS_LABELS[enrollment.payment_status]}</span></div><form className="modal-form" onSubmit={(event) => { event.preventDefault(); void onSave({ enrollment_id: enrollment.id, kind, ...form }); }}><label>What is this payment?<SelectMenu label="Payment type" value={kind} onChange={choose} options={choices.map((choice) => ({ value: choice.value, label: choice.label }))} /></label><label>Amount (DA)<input type="number" min={0.01} step="0.01" required value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} /></label><label>Payment method<SelectMenu label="Payment method" value={form.method} onChange={(value) => setForm((current) => ({ ...current, method: value }))} options={[{ value: "CASH", label: "Cash" }, { value: "BANK_TRANSFER", label: "Bank transfer" }, { value: "CARD", label: "Card" }, { value: "OTHER", label: "Other" }]} /></label><label>Reference <span className="optional">(optional)</span><input value={form.reference} onChange={(event) => setForm((current) => ({ ...current, reference: event.target.value }))} /></label><label>Note <span className="optional">(optional)</span><textarea value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} /></label><button className="btn btn-primary full-btn" disabled={busy || !choices.length}>{busy ? "Saving…" : "Record payment"}</button></form></ModalFrame>;
}

export default App;
