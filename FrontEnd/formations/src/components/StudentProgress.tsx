import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { currentLanguage, localized, translate } from "../../../shared/localizer";
import type { Enrollment, LearningProgress, LearningSession } from "../types/formations";

function date(value: string) {
  return new Intl.DateTimeFormat(currentLanguage(), { dateStyle: "medium" }).format(new Date(`${value}T12:00:00`));
}

function sessionTime(session: LearningSession) {
  return `${date(session.date)}${session.starts_at ? ` · ${session.starts_at.slice(0, 5)}` : ""}${session.ends_at ? ` – ${session.ends_at.slice(0, 5)}` : ""}`;
}

export default function StudentProgress({ enrollment }: { enrollment: Enrollment }) {
  const [data, setData] = useState<LearningProgress | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void api.get<LearningProgress>(`/enrollments/${enrollment.id}/learning/`).then(result => {
      if (active) { setData(result); setError(""); }
    }).catch(caught => { if (active) setError(errorMessage(caught)); });
    return () => { active = false; };
  }, [enrollment.id, enrollment.updated_at, revision]);
  return <article className="learning-card">
    <header><div><h3>{localized(enrollment, "target_title")}</h3><p>{localized(enrollment, "season_name")} · {date(enrollment.season_starts_on)} – {date(enrollment.season_ends_on)}</p><p><strong>Group:</strong> {enrollment.group_name || translate("Awaiting group assignment")}</p></div><span className="status-badge">{translate(enrollment.status.replaceAll("_", " ").toLowerCase())}</span></header>
    {error ? <p role="alert">{error} <button className="text-btn" onClick={() => setRevision(value => value + 1)}>Retry</button></p> : !data ? <p role="status">Loading progress…</p> : <>
      <div className="learning-progress-label"><strong>Class progress</strong><b>{data.progress_percent}%</b></div>
      <progress value={data.completed_sessions} max={data.total_sessions || 1} aria-label={translate("Class progress")} />
      <div className="learning-metrics"><span><b>{data.completed_sessions} / {data.total_sessions}</b> <span>classes completed</span></span><span><b>{data.attended_sessions}</b> <span>classes attended</span></span><span><b>{data.completed_hours}</b> <span>teaching hours completed</span></span></div>
      <div className="learning-next"><strong>Next class</strong>{data.next_class ? <><p>{sessionTime(data.next_class)}</p><b>{data.next_class.topic || `${translate("Session")} ${data.next_class.session_number}`}</b>{data.next_class.teacher_name && <p>{data.next_class.teacher_name}</p>}</> : <p>{enrollment.status === "COMPLETED" ? "Course completed" : "No upcoming class scheduled yet."}</p>}</div>
      {data.certificate ? <div className="learning-certificate"><strong>Your certificate is ready</strong><div className="lm-inline-actions"><a className="btn btn-primary" href={data.certificate.url} target="_blank" rel="noopener noreferrer">View certificate ↗</a><a className="outline-btn" href={data.certificate.download_url}>Download certificate ↓</a></div></div> : <p className="learning-note">Your certificate will appear after the school confirms your completion.</p>}
      <details className="learning-schedule"><summary>Class schedule & attendance</summary>{data.sessions.length ? <ul>{data.sessions.map(session => <li key={session.id}><div><strong>{session.topic || `${translate("Session")} ${session.session_number}`}</strong><p>{sessionTime(session)} · {session.group_name}</p>{session.teacher_name && <small>{session.teacher_name}</small>}</div><span>{session.is_completed ? translate("Completed") : translate("Scheduled")} · {session.attendance ? translate(session.attendance.toLowerCase()) : translate("Not marked")}</span></li>)}</ul> : <p>The school has not scheduled your classes yet.</p>}</details>
      <button className="text-btn" onClick={() => setRevision(value => value + 1)}>Refresh progress</button>
    </>}
  </article>;
}
