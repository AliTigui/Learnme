import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import TaskModal from "./components/TaskModal";
import ReminderModal from "./components/ReminderModal";
import { useI18n } from "./lib/i18n";
import { SiteHeader, SiteFooter } from "../../shared/SiteChrome";
import { downloadExcel } from "../../shared/exportExcel";
import { currentLanguage } from "../../shared/localizer";
import Groups from "./components/Groups";
import { managementApi } from "./lib/api";
import type {
  CurrentUser,
  Group,
  Reminder,
  ReminderPayload,
  ReminderStatus,
  Task,
  TaskPayload,
  TaskStatus,
  Worker,
} from "./types/management";
import logo from "./assets/learn-me-logo.png";

type Section = "tasks" | "reminders";

type IconName = "grid" | "check" | "bell" | "plus" | "clock" | "users" | "calendar" | "arrow" | "edit" | "trash" | "refresh" | "logout";

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  const paths: Record<IconName, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    check: <><path d="m5 12 4 4L19 6" /><circle cx="12" cy="12" r="9" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    calendar: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    edit: <><path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16z" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.5-3" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function dateLocale(): string | undefined {
  return currentLanguage() === "ar" ? "ar-DZ" : currentLanguage() === "fr" ? "fr-FR" : "en-GB";
}

function dateTime(value: string | null | undefined): string {
  if (!value) return "No deadline";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function shortDate(value: string | null | undefined): string {
  if (!value) return "No deadline";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "No deadline";
  return new Intl.DateTimeFormat(dateLocale(), { month: "short", day: "numeric" }).format(date);
}

function isOverdue(value: string | null | undefined): boolean {
  return Boolean(value && new Date(value).getTime() < Date.now());
}

function initials(value: string): string {
  return value.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "U";
}

function ManagementWorkspace() {
  const { lang } = useI18n();
  const [profile, setProfile] = useState<CurrentUser | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [section, setSection] = useState<Section>("tasks");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>("pending");
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus>("pending");
  const [groupFilter, setGroupFilter] = useState("all");
  const [taskPage, setTaskPage] = useState(1);
  const [reminderPage, setReminderPage] = useState(1);
  const [taskCount, setTaskCount] = useState(0);
  const [reminderCount, setReminderCount] = useState(0);
  const [taskHasNext, setTaskHasNext] = useState(false);
  const [taskHasPrevious, setTaskHasPrevious] = useState(false);
  const [reminderHasNext, setReminderHasNext] = useState(false);
  const [reminderHasPrevious, setReminderHasPrevious] = useState(false);
  const [startupLoading, setStartupLoading] = useState(true);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);

  const isSuperuser = Boolean(profile?.is_superuser);
  const displayName = profile?.display_name || profile?.username || "Team member";

  const taskStats = useMemo(() => ({
    total: tasks.length,
    overdue: tasks.filter((task) => !task.is_completed && isOverdue(task.end_date)).length,
    completed: tasks.filter((task) => task.is_completed).length,
  }), [tasks]);

  const reminderStats = useMemo(() => ({
    total: reminders.length,
    overdue: reminders.filter((reminder) => !reminder.is_completed && isOverdue(reminder.due_date)).length,
    completed: reminders.filter((reminder) => reminder.is_completed).length,
  }), [reminders]);

  async function exportCurrentSection() {
    if (exporting) return;
    setExporting(true);
    setError("");
    try {
      if (section === "tasks") {
        await downloadExcel("/exports/xlsx/team.tasks/", {
          status: taskStatus === "all" ? undefined : taskStatus,
          group: groupFilter === "all" ? undefined : groupFilter,
        }, "learnme-tasks.xlsx");
      } else {
        await downloadExcel("/exports/xlsx/team.reminders/", {
          status: reminderStatus === "all" ? undefined : reminderStatus,
        }, "learnme-reminders.xlsx");
      }
      flash("Excel file downloaded.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not export Excel file.");
    } finally {
      setExporting(false);
    }
  }

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  }, []);

  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    try {
      const page = await managementApi.getTasks(taskStatus, groupFilter, taskPage);
      setTasks(page.items);
      setTaskCount(page.count);
      setTaskHasNext(Boolean(page.next));
      setTaskHasPrevious(Boolean(page.previous));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load tasks.");
    } finally {
      setTasksLoading(false);
    }
  }, [taskStatus, groupFilter, taskPage]);

  const loadReminders = useCallback(async () => {
    setRemindersLoading(true);
    try {
      const page = await managementApi.getReminders(reminderStatus, reminderPage);
      setReminders(page.items);
      setReminderCount(page.count);
      setReminderHasNext(Boolean(page.next));
      setReminderHasPrevious(Boolean(page.previous));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load reminders.");
    } finally {
      setRemindersLoading(false);
    }
  }, [reminderStatus, reminderPage]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      setStartupLoading(true);
      try {
        const currentUser = await managementApi.getCurrentUser();
        if (!active) return;
        if (!currentUser.is_staff && !currentUser.is_superuser) {
          setError("This workspace is available to staff members only.");
          setProfile(null);
          return;
        }
        setProfile(currentUser);
        const groupPage = await managementApi.getGroups();
        if (!active) return;
        setGroups(groupPage.items);
        if (currentUser.is_superuser) {
          const workerPage = await managementApi.getWorkers();
          if (!active) return;
          setWorkers(workerPage.items);
        }
      } catch (caught) {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not connect to the management API.");
        }
      } finally {
        if (active) setStartupLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (profile) void loadTasks();
  }, [profile, loadTasks]);

  useEffect(() => {
    if (profile) void loadReminders();
  }, [profile, loadReminders]);

  async function saveTask(payload: TaskPayload) {
    setSaving(true);
    try {
      if (editingTask) {
        await managementApi.updateTask(editingTask.id, payload);
        flash("Task updated.");
      } else {
        await managementApi.createTask(payload);
        flash("Task created and assigned.");
      }
      setTaskModalOpen(false);
      setEditingTask(null);
      await loadTasks();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save task.");
    } finally {
      setSaving(false);
    }
  }

  async function completeTask(task: Task) {
    try {
      await managementApi.markTaskDone(task.id);
      flash(`Completed: ${task.name}`);
      await loadTasks();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not complete task.");
    }
  }

  async function deleteTask(task: Task) {
    if (!window.confirm(`Delete the task “${task.name}”? This cannot be undone.`)) return;
    try {
      await managementApi.deleteTask(task.id);
      flash("Task deleted.");
      await loadTasks();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete task.");
    }
  }

  async function saveReminder(payload: ReminderPayload) {
    setSaving(true);
    try {
      if (editingReminder) {
        await managementApi.updateReminder(editingReminder.id, payload);
        flash("Reminder updated.");
      } else {
        await managementApi.createReminder(payload);
        flash("Reminder added.");
      }
      setReminderModalOpen(false);
      setEditingReminder(null);
      await loadReminders();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save reminder.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleReminder(reminder: Reminder) {
    try {
      await managementApi.updateReminder(reminder.id, { is_completed: !reminder.is_completed });
      flash(reminder.is_completed ? "Reminder reopened." : "Reminder completed.");
      await loadReminders();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update reminder.");
    }
  }

  async function deleteReminder(reminder: Reminder) {
    if (!window.confirm(`Delete the reminder “${reminder.name}”?`)) return;
    try {
      await managementApi.deleteReminder(reminder.id);
      flash("Reminder deleted.");
      await loadReminders();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete reminder.");
    }
  }

  function openNewTask() {
    setEditingTask(null);
    setTaskModalOpen(true);
    setError("");
  }

  function openEditTask(task: Task) {
    setEditingTask(task);
    setTaskModalOpen(true);
    setError("");
  }

  function openNewReminder() {
    setEditingReminder(null);
    setReminderModalOpen(true);
    setError("");
  }

  function openEditReminder(reminder: Reminder) {
    setEditingReminder(reminder);
    setReminderModalOpen(true);
    setError("");
  }

  if (startupLoading) {
    return <div className="startup-screen"><div className="loading-orb" /><span>Loading your workspace…</span></div>;
  }

  if (!profile) {
    return (
      <div className="startup-screen">
        <div className="access-card">
          <img className="access-logo" src={logo} alt="Learn Me" />
          <h1>Management workspace</h1>
          <p>{error || "You need a staff account to access this workspace."}</p>
          <a className="button button-primary" href="/">Return to home</a>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={section === "tasks" ? "nav-item active" : "nav-item"} onClick={() => setSection("tasks")}>
            <Icon name="check" /><span>Tasks</span><span className="nav-count">{tasks.filter((task) => !task.is_completed).length}</span>
          </button>
          <button className={section === "reminders" ? "nav-item active" : "nav-item"} onClick={() => setSection("reminders")}>
            <Icon name="bell" /><span>{isSuperuser ? "Reminders" : "My reminders"}</span><span className="nav-count">{reminders.filter((reminder) => !reminder.is_completed).length}</span>
          </button>
        </nav>

        <div className="sidebar-bottom">
          <a className="button button-outline" href="/exports/" style={{ display: "block", textAlign: "center", marginBottom: 10 }}>Export Center ↗</a>
          <div className="privacy-note"><span className="privacy-dot" /><div><strong>Private workspace</strong><p>Your reminders are only visible to you.</p></div></div>
          <div className="sidebar-user">
            <div className="avatar">{initials(displayName)}</div>
            <div className="user-copy"><strong>{displayName}</strong><span>{isSuperuser ? "Administrator" : "Staff member"}</span></div>
            <a className="icon-button signout" href="/" title="Return to home" aria-label="Return to home"><Icon name="logout" size={17} /></a>
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb"><a href="/">Learn Me</a><b>/</b><span>Workspace</span><b>/</b><strong>Management</strong></div>
          <div className="topbar-right"><span className="today-label"><Icon name="calendar" size={16} />{new Intl.DateTimeFormat(lang, { weekday: "long", month: "long", day: "numeric" }).format(new Date())}</span></div>
        </header>

        <div className="page-content">
          <section className="welcome-row">
            <div>
              <span className="eyebrow">{section === "tasks" ? "TEAM COORDINATION" : "PERSONAL ORGANIZER"}</span>
              <h1>{section === "tasks" ? "Tasks" : "My reminders"}</h1>
              <p>{section === "tasks" ? "Keep team work visible, assigned and moving forward." : "A private space for the things you need to remember."}</p>
            </div>
            {(section === "reminders" || isSuperuser) && (
              <button className="button button-primary main-action" onClick={section === "tasks" ? openNewTask : openNewReminder}>
                <Icon name="plus" size={17} />{section === "tasks" ? "Create task" : "New reminder"}
              </button>
            )}
          </section>

          {error && <div className="alert alert-error"><span>{error}</span><button type="button" onClick={() => setError("")}>×</button></div>}
          {notice && <div className="toast"><span className="toast-check">✓</span>{notice}</div>}
          {isSuperuser && section === "tasks" && <Groups groups={groups} workers={workers} onChange={setGroups} />}

          {section === "tasks" ? (
            <>
              <section className="stats-grid">
                <article className="stat-card"><div className="stat-icon stat-icon-blue"><Icon name="grid" /></div><div><span>Showing tasks</span><strong>{taskStats.total}</strong></div><small>{taskStatus === "pending" ? "Open tasks" : taskStatus === "done" ? "Completed tasks" : "All tasks"}</small></article>
                <article className="stat-card"><div className="stat-icon stat-icon-amber"><Icon name="clock" /></div><div><span>Past deadline</span><strong>{taskStats.overdue}</strong></div><small>Needs attention</small></article>
                <article className="stat-card"><div className="stat-icon stat-icon-green"><Icon name="check" /></div><div><span>Completed in view</span><strong>{taskStats.completed}</strong></div><small>Finished tasks</small></article>
              </section>

              <section className="section-toolbar">
                <div><h2>Task board</h2><p>Tasks assigned directly to you or to your groups.</p></div>
                <div className="toolbar-controls">
                  <label className="select-control"><Icon name="users" size={16} /><select value={groupFilter} onChange={(event) => { setGroupFilter(event.target.value); setTaskPage(1); }} aria-label="Filter by group"><option value="all">All assignments</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
                  <div className="filter-tabs" aria-label="Task status filter">
                    {(["pending", "done", "all"] as TaskStatus[]).map((status) => <button key={status} className={taskStatus === status ? "selected" : ""} onClick={() => { setTaskStatus(status); setTaskPage(1); }}>{status === "pending" ? "Open" : status === "done" ? "Completed" : "All"}</button>)}
                  </div>
                  <button className="button button-outline" onClick={() => void exportCurrentSection()} disabled={exporting}>{exporting ? "Exporting…" : "Export Excel ↓"}</button>
                  <button className="icon-button refresh-button" onClick={() => void loadTasks()} title="Refresh tasks"><Icon name="refresh" /></button>
                </div>
              </section>

              {tasksLoading ? <div className="loading-panel"><div className="loading-orb small-orb" />Loading tasks…</div> : tasks.length === 0 ? (
                <div className="empty-state"><div className="empty-icon"><Icon name="check" size={25} /></div><h3>{taskStatus === "pending" ? "You're all caught up" : "No tasks found"}</h3><p>{taskStatus === "pending" ? "There are no open tasks for this view. Enjoy the clear space." : "Try another status or group filter."}</p>{isSuperuser && <button className="button button-outline" onClick={openNewTask}><Icon name="plus" size={16} />Create the first task</button>}</div>
              ) : (
                <div className="task-list">
                  {tasks.map((task) => {
                    const overdue = !task.is_completed && isOverdue(task.end_date);
                    const assignee = task.assigned_group_name || task.assigned_to_name || "Unassigned";
                    return (
                      <article className={`task-card ${task.is_completed ? "task-completed" : ""}`} key={task.id}>
                        <button className={`task-check ${task.is_completed ? "checked" : ""}`} onClick={() => !task.is_completed && void completeTask(task)} disabled={task.is_completed} aria-label={task.is_completed ? "Task completed" : "Mark task as done"}>{task.is_completed ? "✓" : ""}</button>
                        <div className="task-main">
                          <div className="task-title-line"><h3>{task.name}</h3><span className={`status-pill ${task.is_completed ? "status-done" : overdue ? "status-overdue" : "status-open"}`}>{task.is_completed ? "Completed" : overdue ? "Overdue" : "Open"}</span></div>
                          {task.description && <p className="task-description">{task.description}</p>}
                          <div className="task-meta"><span><Icon name="users" size={14} />{assignee}</span><span><Icon name="calendar" size={14} />{shortDate(task.start_date)} – {dateTime(task.end_date)}</span>{task.is_completed && task.completed_by_name && <span><Icon name="check" size={14} />Done by {task.completed_by_name}</span>}</div>
                        </div>
                        {isSuperuser && <div className="card-actions"><button className="icon-button" onClick={() => openEditTask(task)} title="Edit task"><Icon name="edit" size={16} /></button><button className="icon-button danger-action" onClick={() => void deleteTask(task)} title="Delete task"><Icon name="trash" size={16} /></button></div>}
                      </article>
                    );
                  })}
                </div>
              )}
              {(taskHasPrevious || taskHasNext) && <div className="pagination-row"><span>{taskCount} tasks in this view · Page {taskPage}</span><div><button className="button button-quiet" disabled={!taskHasPrevious || tasksLoading} onClick={() => setTaskPage((page) => Math.max(1, page - 1))}>Previous</button><button className="button button-quiet" disabled={!taskHasNext || tasksLoading} onClick={() => setTaskPage((page) => page + 1)}>Next</button></div></div>}
            </>
          ) : (
            <>
              <section className="stats-grid">
                <article className="stat-card"><div className="stat-icon stat-icon-blue"><Icon name="bell" /></div><div><span>Showing reminders</span><strong>{reminderStats.total}</strong></div><small>{reminderStatus === "pending" ? "Unchecked reminders" : reminderStatus === "done" ? "Completed reminders" : "All reminders"}</small></article>
                <article className="stat-card"><div className="stat-icon stat-icon-amber"><Icon name="clock" /></div><div><span>Past deadline</span><strong>{reminderStats.overdue}</strong></div><small>Needs attention</small></article>
                <article className="stat-card"><div className="stat-icon stat-icon-green"><Icon name="check" /></div><div><span>Completed in view</span><strong>{reminderStats.completed}</strong></div><small>Checked off</small></article>
              </section>

              <section className="section-toolbar">
                <div><h2>{isSuperuser ? "All reminders" : "Your reminders"}</h2><p>{isSuperuser ? "Administrative view of staff reminders." : "Only you can see and manage your personal reminders."}</p></div>
                <div className="toolbar-controls">
                  <div className="filter-tabs" aria-label="Reminder status filter">
                    {(["pending", "done", "all"] as ReminderStatus[]).map((status) => <button key={status} className={reminderStatus === status ? "selected" : ""} onClick={() => { setReminderStatus(status); setReminderPage(1); }}>{status === "pending" ? "Unchecked" : status === "done" ? "Completed" : "All"}</button>)}
                  </div>
                  <button className="button button-outline" onClick={() => void exportCurrentSection()} disabled={exporting}>{exporting ? "Exporting…" : "Export Excel ↓"}</button>
                  <button className="icon-button refresh-button" onClick={() => void loadReminders()} title="Refresh reminders"><Icon name="refresh" /></button>
                </div>
              </section>

              {remindersLoading ? <div className="loading-panel"><div className="loading-orb small-orb" />Loading reminders…</div> : reminders.length === 0 ? (
                <div className="empty-state"><div className="empty-icon"><Icon name="bell" size={25} /></div><h3>{reminderStatus === "pending" ? "Nothing on your list" : "No reminders found"}</h3><p>{reminderStatus === "pending" ? "Add a reminder to keep track of something you don't want to forget." : "Try another status filter or create a reminder."}</p><button className="button button-outline" onClick={openNewReminder}><Icon name="plus" size={16} />Add a reminder</button></div>
              ) : (
                <div className="reminder-list">
                  {reminders.map((reminder) => {
                    const overdue = !reminder.is_completed && isOverdue(reminder.due_date);
                    return (
                      <article className={`reminder-card ${reminder.is_completed ? "reminder-completed" : ""}`} key={reminder.id}>
                        <button className={`reminder-check ${reminder.is_completed ? "checked" : ""}`} onClick={() => void toggleReminder(reminder)} aria-label={reminder.is_completed ? "Mark reminder as incomplete" : "Complete reminder"}>{reminder.is_completed ? "✓" : ""}</button>
                        <div className="reminder-main"><div className="reminder-title-line"><h3>{reminder.name}</h3>{reminder.due_date && <span className={`deadline-label ${overdue ? "deadline-overdue" : ""}`}><Icon name="clock" size={13} />{overdue ? "Overdue · " : "Due "}{shortDate(reminder.due_date)}</span>}</div>{reminder.description && <p>{reminder.description}</p>}<span className="reminder-created">Added {dateTime(reminder.created_at)}{isSuperuser ? ` · Owner: ${reminder.user_name}` : ""}</span></div>
                        <div className="card-actions"><button className="icon-button" onClick={() => openEditReminder(reminder)} title="Edit reminder"><Icon name="edit" size={16} /></button><button className="icon-button danger-action" onClick={() => void deleteReminder(reminder)} title="Delete reminder"><Icon name="trash" size={16} /></button></div>
                      </article>
                    );
                  })}
                </div>
              )}
              {(reminderHasPrevious || reminderHasNext) && <div className="pagination-row"><span>{reminderCount} reminders in this view · Page {reminderPage}</span><div><button className="button button-quiet" disabled={!reminderHasPrevious || remindersLoading} onClick={() => setReminderPage((page) => Math.max(1, page - 1))}>Previous</button><button className="button button-quiet" disabled={!reminderHasNext || remindersLoading} onClick={() => setReminderPage((page) => page + 1)}>Next</button></div></div>}
            </>
          )}

        </div>
      </main>

      {taskModalOpen && isSuperuser && <TaskModal task={editingTask} groups={groups} workers={workers} busy={saving} onClose={() => { setTaskModalOpen(false); setEditingTask(null); }} onSave={saveTask} />}
      {reminderModalOpen && <ReminderModal reminder={editingReminder} isSuperuser={isSuperuser} currentUserId={profile.id} workers={workers} busy={saving} onClose={() => { setReminderModalOpen(false); setEditingReminder(null); }} onSave={saveReminder} />}
    </div>
  );
}

export default function App() {
  const { lang, setLanguage } = useI18n();
  return <div className="lm-workspace-shell" id="top">
    <SiteHeader current="management" lang={lang} onLanguage={setLanguage} />
    <div id="main-content"><ManagementWorkspace /></div>
    <SiteFooter lang={lang} />
  </div>;
}
