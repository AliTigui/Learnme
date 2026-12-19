import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/api";
import { localized } from "../../../shared/localizer";
import type { Enrollment, Season, SeasonGroup } from "../types/formations";

type Mutation = (work: () => Promise<unknown>, success: string) => Promise<boolean>;

function GroupEditor({ season, group, runMutation, onClose }: { season: Season; group?: SeasonGroup; runMutation: Mutation; onClose: () => void }) {
  const [name, setName] = useState(group?.name || "");
  const [nameAr, setNameAr] = useState(group?.name_ar || "");
  const [capacity, setCapacity] = useState(group?.capacity || season.groups[0]?.capacity || season.capacity);
  const [status, setStatus] = useState<SeasonGroup["status"]>(group?.status || (season.status === "STARTED" ? "ACTIVE" : "OPEN"));
  const [useSchedule, setUseSchedule] = useState(false);
  const [weekday, setWeekday] = useState("4");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const payload = { season: season.id, name, name_ar: nameAr, capacity, status };
    const ok = await runMutation(async () => {
      const saved = group
        ? await api.patch<SeasonGroup>(`/groups/${group.id}/`, payload)
        : await api.post<SeasonGroup>("/groups/", payload);
      if (useSchedule) {
        await api.post(`/groups/${saved.id}/generate-schedule/`, { weekday: Number(weekday), starts_at: startsAt, ends_at: endsAt });
      }
      return saved;
    }, useSchedule ? "Group saved and class schedule generated." : "Group saved.");
    setBusy(false);
    if (ok) onClose();
  };

  return <form className="lm-record-form" onSubmit={save}>
    <h3>{group ? "Edit group" : "Add group"}</h3>
    <div className="lm-form-grid">
      <label>Group name<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Arabic group name<input maxLength={120} dir="rtl" value={nameAr} onChange={event => setNameAr(event.target.value)} /></label>
      <label>Group capacity<input type="number" min={group?.enrolled_count || 1} max={32767} required value={capacity} onChange={event => setCapacity(Number(event.target.value))} /></label>
      <label>Group status<select value={status} onChange={event => setStatus(event.target.value as SeasonGroup["status"])}><option value="OPEN">Open</option><option value="ACTIVE">Active</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select></label>
    </div>
    <p>Each group has a fixed student limit. Adding groups expands the season capacity when needed.</p>
    <label className="check-row"><input type="checkbox" checked={useSchedule} onChange={event => setUseSchedule(event.target.checked)} /> Generate weekly class schedule</label>
    {useSchedule && <div className="lm-form-grid">
      <label>Study day<select value={weekday} onChange={event => setWeekday(event.target.value)}><option value="0">Monday</option><option value="1">Tuesday</option><option value="2">Wednesday</option><option value="3">Thursday</option><option value="4">Friday</option><option value="5">Saturday</option><option value="6">Sunday</option></select></label>
      <label>Starts at<input type="time" required={useSchedule} value={startsAt} onChange={event => setStartsAt(event.target.value)} /></label>
      <label>Ends at<input type="time" required={useSchedule} value={endsAt} onChange={event => setEndsAt(event.target.value)} /></label>
    </div>}
    {useSchedule && <p className="inline-note">Sessions will be generated for every {['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][Number(weekday)]} between {season.starts_on} and {season.ends_on}.</p>}
    <div className="lm-inline-actions"><button className="btn btn-primary" disabled={busy || (useSchedule && (!startsAt || !endsAt))}>Save group</button><button type="button" className="outline-btn" onClick={onClose}>Cancel</button></div>
  </form>;
}

export default function SeasonGroups({ seasons, enrollments, runMutation }: { seasons: Season[]; enrollments: Enrollment[]; runMutation: Mutation }) {
  const [seasonId, setSeasonId] = useState("");
  const [editing, setEditing] = useState<SeasonGroup | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const season = seasons.find(item => String(item.id) === seasonId);
  const groups = season?.groups || [];
  const students = enrollments.filter(item => item.season === season?.id);
  const assign = async (enrollment: Enrollment, group: string) => {
    if (!group || busy) return;
    setBusy(true);
    await runMutation(() => api.post(`/enrollments/${enrollment.id}/assign-group/`, { group: Number(group) }), "Student group updated.");
    setBusy(false);
  };
  return <section className="panel lm-record-form season-groups">
    <h2>Season groups</h2>
    <p>Run one or more groups in the same season. Each group has its own students and class schedule.</p>
    <div className="lm-form-grid"><label>Manage season groups<select value={seasonId} onChange={event => { setSeasonId(event.target.value); setEditing(null); }}><option value="">Choose a season</option>{seasons.map(item => <option key={item.id} value={item.id}>{localized(item, "target_title")} · {localized(item, "name")}</option>)}</select></label></div>
    {season && <>
      <p>{season.starts_on} – {season.ends_on} · <span>Season capacity</span>: {season.capacity}</p>
      <div className="lm-table-scroll"><table><thead><tr><th>Group</th><th>Status</th><th>Students / capacity</th><th>Actions</th></tr></thead><tbody>{groups.map(group => <tr key={group.id}><td>{group.name}</td><td>{group.status}</td><td>{group.enrolled_count} / {group.capacity}</td><td><button className="outline-btn" onClick={() => setEditing(group)}>Edit / schedule</button></td></tr>)}</tbody></table></div>
      {!editing && <button className="outline-btn" onClick={() => setEditing("new")}>Add group</button>}
      {editing && <GroupEditor key={editing === "new" ? "new" : editing.id} season={season} group={editing === "new" ? undefined : editing} runMutation={runMutation} onClose={() => setEditing(null)} />}
      <h3>Group assignments & certificates</h3>
      <p>Assign students before recording attendance. Complete their classes, then confirm completion to issue certificates.</p>
      <div className="lm-table-scroll"><table><thead><tr><th>Student</th><th>Status</th><th>Group</th><th>Certificate</th></tr></thead><tbody>{students.map(student => <tr key={student.id}><td>{student.student_name}</td><td>{student.status}</td><td><select aria-label={`Group for ${student.student_name}`} disabled={busy || student.status === "COMPLETED"} value={student.group || ""} onChange={event => void assign(student, event.target.value)}><option value="">Awaiting group assignment</option>{groups.map(group => <option key={group.id} value={group.id} disabled={group.id !== student.group && (group.remaining_places === 0 || !["OPEN", "ACTIVE"].includes(group.status))}>{group.name}</option>)}</select></td><td>{student.certificate ? <a className="text-btn" href={student.certificate.url} target="_blank" rel="noopener noreferrer">View certificate ↗</a> : ["CONFIRMED", "IN_PROGRESS", "COMPLETED"].includes(student.status) ? <button className="outline-btn" disabled={busy} onClick={async () => {
        setBusy(true);
        await runMutation(() => api.post(student.status === "COMPLETED" ? `/enrollments/${student.id}/issue-certificate/` : `/enrollments/${student.id}/change-status/`, { status: "COMPLETED" }), "Completion confirmed and certificate issued.");
        setBusy(false);
      }}>Complete & issue certificate</button> : "—"}</td></tr>)}</tbody></table></div>
      {!students.length && <p>No applications in this season yet.</p>}
    </>}
  </section>;
}
