import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { localized, currentLanguage } from "../../../shared/localizer";
import type { ClassSession, Formation } from "../types/formations";

import { useTeachers } from "../lib/useTeachers";
import type { Teacher } from "../lib/useTeachers";
type Report = {
  results: ClassSession[]; count: number; next: string | null; previous: string | null;
  total_hours: string; completed_classes: number;
  totals: { teacher: number; teacher__name: string; total_hours: string; class_count: number }[];
};
type Mutation = (work: () => Promise<unknown>, success: string) => Promise<boolean>;

function SearchSelect({ label, value, onChange, options, placeholder = "All" }: {
  label: string; value: string; onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.value === value);
  const filtered = options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  return <div className="search-select" ref={ref}>
    <button type="button" className="search-select-trigger" aria-label={label} aria-expanded={open} onClick={() => { setOpen((v) => !v); setQuery(""); }}>
      <span>{selected?.label || placeholder}</span>
      <span className="search-select-caret">▾</span>
    </button>
    {open && <div className="search-select-menu">
      <div className="search-select-search"><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search..." /></div>
      <div className="search-select-options">
        {filtered.map((option) => <button type="button" key={option.value || "__all__"} className={option.value === value ? "active" : ""} onClick={() => { onChange(option.value); setOpen(false); setQuery(""); }}>{option.label}</button>)}
        {!filtered.length && <div className="search-select-empty">No results</div>}
      </div>
    </div>}
  </div>;
}

export function SessionTeachingForm({ session, runMutation }: { session: ClassSession; runMutation: Mutation }) {
  const { teachers, error } = useTeachers();
  const [teacher, setTeacher] = useState(String(session.teacher || ""));
  const [substituteTeacher, setSubstituteTeacher] = useState(String(session.substitute_teacher || ""));
  const [hours, setHours] = useState(session.hours || "");
  const [completed, setCompleted] = useState(session.is_completed);
  const [date, setDate] = useState(session.date || "");
  const [startsAt, setStartsAt] = useState(session.starts_at || "");
  const [endsAt, setEndsAt] = useState(session.ends_at || "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setSaveError("");
    const saved = await runMutation(() => api.patch(`/sessions/${session.id}/`, {
      teacher: teacher ? Number(teacher) : null,
      substitute_teacher: substituteTeacher ? Number(substituteTeacher) : null,
      hours: hours || null,
      is_completed: completed,
      date,
      starts_at: startsAt || null,
      ends_at: endsAt || null,
    }), "Class session updated.");
    if (!saved) setSaveError("Unable to save. Check the date, teacher, hours and class status.");
    setSaving(false);
  };
  return <form className="panel lm-record-form" onSubmit={submit}>
    <h3>Class details, schedule & teacher</h3>
    <p>Update the class date/time if it was delayed or changed. If another teacher came, set the substitute teacher so the manager and students can see it.</p>
    {error && <p role="alert">{error}</p>}
    {saveError && <p role="alert">{saveError}</p>}
    <div className="lm-form-grid">
      <label>Date<input type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>
      <label>Starts at<input type="time" value={startsAt} onChange={e => setStartsAt(e.target.value)} /></label>
      <label>Ends at<input type="time" value={endsAt} onChange={e => setEndsAt(e.target.value)} /></label>
      <label>Teacher<select required={completed} value={teacher} onChange={e => setTeacher(e.target.value)}><option value="">Choose a teacher</option>{teachers.filter(t => t.is_active || t.id === session.teacher).map(t => <option key={t.id} value={t.id}>{t.name}{!t.is_active ? " (Archived)" : ""}</option>)}</select></label>
      <label>Substitute teacher (if another teacher came)<select value={substituteTeacher} onChange={e => setSubstituteTeacher(e.target.value)}><option value="">No substitute</option>{teachers.filter(t => t.is_active || t.id === session.substitute_teacher).map(t => <option key={t.id} value={t.id}>{t.name}{!t.is_active ? " (Archived)" : ""}</option>)}</select></label>
      <label>Teaching hours<input type="number" step="0.01" min="0.01" max="24" required={completed} value={hours} onChange={e => setHours(e.target.value)} placeholder="2.5" /></label>
    </div>
    <label className="lm-check"><input type="checkbox" checked={completed} onChange={e => setCompleted(e.target.checked)} />Class completed (counts hours)</label>
    <button className="btn btn-primary" disabled={saving || !!error}>{saving ? "Saving…" : "Save session"}</button>
  </form>;
}

export function FormationTeachers({ formations, runMutation }: { formations: Formation[]; runMutation: Mutation }) {
  const { teachers, error } = useTeachers();
  const [saving, setSaving] = useState<number | null>(null);
  return <details className="panel lm-record-form"><summary>Responsible teachers</summary>
    <p>Assign a responsible teacher to each formation. The actual teacher is recorded separately for every class.</p>
    {error && <p role="alert">{error}</p>}
    <div className="lm-form-grid">{formations.map(f => <label key={f.id}><span data-no-translate>{localized(f, "title")}</span><select disabled={saving !== null || !!error} value={f.teacher || ""} onChange={async e => {
      const teacher = e.target.value;
      setSaving(f.id);
      await runMutation(() => api.patch(`/catalog/${f.slug}/`, { teacher: teacher ? Number(teacher) : null }), "Responsible teacher updated.");
      setSaving(null);
    }}><option value="">Not assigned</option>{teachers.filter(t => t.is_active || t.id === f.teacher).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>)}</div>
  </details>;
}

export default function Teachers() {
  const { teachers, error: directoryError, load } = useTeachers();
  const [formations, setFormations] = useState<Formation[]>([]);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", phone: "", is_active: true });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [teacher, setTeacher] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [session, setSession] = useState<ClassSession | null>(null);
  const [view, setView] = useState<"directory" | "hours">("directory");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [courseFilter, setCourseFilter] = useState("");

  useEffect(() => {
    void api.list<Formation>("/catalog/").then(setFormations).catch(() => setFormations([]));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.get<Report>("/teachers/hours/", { teacher, from, to, page }).then(data => {
      if (active) { setReport(data); setError(""); }
    }).catch(caught => { if (active) { setReport(null); setError(errorMessage(caught)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [teacher, from, to, page, revision]);

  const coursesByTeacher = useMemo(() => {
    const map = new Map<number, Formation[]>();
    formations.forEach((f) => {
      if (!f.teacher) return;
      const list = map.get(f.teacher) || [];
      list.push(f);
      map.set(f.teacher, list);
    });
    return map;
  }, [formations]);

  const filteredTeachers = useMemo(() => {
    return teachers.filter((t) => {
      const hay = `${t.name} ${t.email} ${t.phone}`.toLowerCase();
      if (query.trim() && !hay.includes(query.toLowerCase())) return false;
      if (statusFilter === "active" && !t.is_active) return false;
      if (statusFilter === "archived" && t.is_active) return false;
      if (courseFilter && !(coursesByTeacher.get(t.id) || []).some((f) => String(f.id) === courseFilter)) return false;
      return true;
    });
  }, [teachers, query, statusFilter, courseFilter, coursesByTeacher]);

  const openAdd = () => { setEditing(null); setForm({ name: "", email: "", phone: "", is_active: true }); setShowForm(true); };
  const openEdit = (t: Teacher) => { setEditing(t); setForm({ name: t.name, email: t.email, phone: t.phone, is_active: t.is_active }); setShowForm(true); };
  const closeForm = () => { setEditing(null); setShowForm(false); setForm({ name: "", email: "", phone: "", is_active: true }); };

  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      if (editing) await api.patch(`/teachers/${editing.id}/`, form);
      else await api.post("/teachers/", form);
      closeForm();
      await load(); setRevision(v => v + 1); setNotice(editing ? "Teacher updated." : "Teacher added.");
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const number = (value: string | number) => new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 2 }).format(Number(value));
  const responsibleCourseOptions = [{ value: "", label: "All responsible courses" }, ...formations.filter((f) => f.teacher).map((f) => ({ value: String(f.id), label: localized(f, "title") || f.title }))];
  const teacherOptions = [{ value: "", label: "All teachers" }, ...teachers.map((t) => ({ value: String(t.id), label: t.name }))];

  return <section>
    <div className="staff-page-heading"><div><div className="eyebrow">TEAM & PAYROLL</div><h1>Teachers & hours</h1><p>Manage teachers, see their responsible courses, and review completed teaching hours.</p></div>
      {view === "directory" && <div className="heading-actions"><button className="btn btn-primary" onClick={openAdd}>+ Add teacher</button></div>}
    </div>

    <div className="season-filter-tabs" style={{ marginBottom: 14 }}>
      <button className={view === "directory" ? "active" : ""} onClick={() => setView("directory")}>Teacher directory</button>
      <button className={view === "hours" ? "active" : ""} onClick={() => setView("hours")}>Hour report</button>
    </div>

    {(error || directoryError) && <p className="notice error" role="alert">{error || directoryError}</p>}
    {notice && <p role="status" className="notice success">{notice}</p>}

    {view === "directory" && <section className="panel lm-record-form">
      <div className="panel-heading"><div><h3>Teacher directory</h3><p>Filter teachers by status or responsible course.</p></div></div>
      <div className="staff-toolbar">
        <div className="search-box"><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search teacher name, email, phone..." /></div>
        <div style={{ minWidth: 220 }}><SearchSelect label="Filter by status" value={statusFilter} onChange={setStatusFilter} options={[{ value: "all", label: "All statuses" }, { value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} placeholder="All statuses" /></div>
        <div style={{ minWidth: 260 }}><SearchSelect label="Filter by responsible course" value={courseFilter} onChange={setCourseFilter} options={responsibleCourseOptions} placeholder="All responsible courses" /></div>
      </div>
      <div className="table-summary"><b>{filteredTeachers.length} teacher{filteredTeachers.length === 1 ? "" : "s"}</b><span>Click edit to update details or status.</span></div>
      <div className="lm-table-scroll"><table><thead><tr><th>Name</th><th>Responsible courses</th><th>Email</th><th>Phone</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {filteredTeachers.map(t => {
          const courses = coursesByTeacher.get(t.id) || [];
          return <tr key={t.id}>
            <td data-no-translate><b>{t.name}</b></td>
            <td>{courses.length ? <div className="teacher-course-pills">{courses.map((c) => <span key={c.id} className="program-course-pill">{localized(c, "title")}</span>)}</div> : <span className="muted">No responsible course</span>}</td>
            <td data-no-translate>{t.email || "—"}</td>
            <td data-no-translate>{t.phone || "—"}</td>
            <td><span className={`status-badge ${t.is_active ? "published" : "draft"}`}>{t.is_active ? "Active" : "Archived"}</span></td>
            <td><button className="outline-btn" onClick={() => openEdit(t)}>Edit</button></td>
          </tr>;
        })}
        {!filteredTeachers.length && <tr><td colSpan={6} className="muted">No teachers match these filters.</td></tr>}
      </tbody></table></div>

      {showForm && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeForm(); }}>
        <section className="modal-card" role="dialog" aria-modal="true" aria-label={editing ? "Edit teacher" : "Add teacher"}>
          <button className="modal-close icon-btn" onClick={closeForm} aria-label="Close">×</button>
          <div className="modal-eyebrow">LEARN ME · TEACHERS</div>
          <h2>{editing ? "Edit teacher" : "Add new teacher"}</h2>
          <p className="modal-intro">{editing ? "Update teacher details or archive them." : "Add a teacher so they can be assigned to groups and classes."}</p>
          <form className="modal-form" onSubmit={save}>
            <div className="form-two">
              <label>Name<input required maxLength={180} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Teacher name" /></label>
              <label>Email<input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="email@example.com" /></label>
            </div>
            <div className="form-two">
              <label>Phone<input maxLength={30} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="+213 ..." /></label>
              <label className="check-row" style={{ marginTop: 28 }}><input type="checkbox" checked={form.is_active} onChange={e => setForm({ ...form, is_active: e.target.checked })} /> Active teacher</label>
            </div>
            <div className="modal-actions"><button type="button" className="outline-btn" onClick={closeForm}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add teacher"}</button></div>
          </form>
        </section>
      </div>}
    </section>}

    {view === "hours" && <section className="panel lm-record-form">
      <div className="panel-heading"><div><h3>Teaching-hour report</h3><p>Review completed teaching hours before preparing payments.</p></div></div>
      <div className="staff-toolbar">
        <div style={{ minWidth: 260 }}><label style={{ display: "block", fontSize: 11, marginBottom: 6, color: "#7a8f99" }}>Teacher</label><SearchSelect label="Teacher filter" value={teacher} onChange={(v) => { setTeacher(v); setPage(1); }} options={teacherOptions} placeholder="All teachers" /></div>
        <label>From<input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
        <label>To<input type="date" min={from || undefined} value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
      </div>
      {loading ? <p role="status">Loading report…</p> : report && <>
        <p><strong>{number(report.total_hours)}</strong> completed teaching hours · {report.completed_classes} completed classes</p>
        <div className="lm-table-scroll"><table><thead><tr><th>Teacher</th><th>Completed classes</th><th>Total hours</th></tr></thead><tbody>{report.totals.map(row => <tr key={row.teacher}><td data-no-translate>{row.teacher__name}</td><td>{row.class_count}</td><td>{number(row.total_hours)}</td></tr>)}{!report.totals.length && <tr><td colSpan={3} className="muted">No completed hours in this period.</td></tr>}</tbody></table></div>
        <h4 style={{ marginTop: 18, marginBottom: 8 }}>Class sessions</h4>
        <div className="lm-table-scroll"><table><thead><tr><th>Date</th><th>Formation / program</th><th>Season</th><th>Class session</th><th>Teacher</th><th>Hours</th><th>Status</th><th>Actions</th></tr></thead><tbody>{report.results.map(row => <tr key={row.id}><td>{new Intl.DateTimeFormat(currentLanguage()).format(new Date(`${row.date}T12:00:00`))}</td><td data-no-translate>{row.target_title}</td><td data-no-translate>{row.season_name}</td><td>{row.session_number} <span data-no-translate>{row.topic}</span></td><td data-no-translate>{row.teacher_name || "—"}</td><td>{row.hours ? number(row.hours) : "—"}</td><td>{row.is_completed ? "Completed" : "Not completed"}</td><td><button className="outline-btn" onClick={() => setSession(row)}>Edit</button></td></tr>)}{!report.results.length && <tr><td colSpan={8} className="muted">No classes in this period.</td></tr>}</tbody></table></div>
        <div className="lm-inline-actions"><button className="outline-btn" disabled={!report.previous} onClick={() => setPage(v => v - 1)}>Previous</button><span>{page} · {report.count} classes</span><button className="outline-btn" disabled={!report.next} onClick={() => setPage(v => v + 1)}>Next</button></div>
      </>}
    </section>}

    {session && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSession(null); }}><section className="modal-card" role="dialog" aria-modal="true" aria-label="Edit teaching record"><button className="outline-btn" onClick={() => setSession(null)}>Close</button><SessionTeachingForm key={session.id} session={session} runMutation={async (work, message) => {
      try { await work(); setNotice(message); setSession(null); setRevision(v => v + 1); return true; }
      catch (caught) { setError(errorMessage(caught)); return false; }
    }} /></section></div>}
  </section>;
}
