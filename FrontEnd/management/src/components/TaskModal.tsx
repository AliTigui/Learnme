import { useEffect, useState, type FormEvent } from "react";
import Modal from "./Modal";
import type { Group, Task, TaskPayload, Worker } from "../types/management";

type Props = {
  task: Task | null;
  groups: Group[];
  workers: Worker[];
  busy: boolean;
  onClose: () => void;
  onSave: (payload: TaskPayload) => Promise<void>;
};

function toLocalInput(value?: string | null): string {
  const date = value ? new Date(value) : new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function toIso(value: string): string {
  return new Date(value).toISOString();
}

export default function TaskModal({ task, groups, workers, busy, onClose, onSave }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState(toLocalInput());
  const [endDate, setEndDate] = useState(toLocalInput(new Date(Date.now() + 60 * 60 * 1000).toISOString()));
  const [targetType, setTargetType] = useState<"group" | "user">("group");
  const [groupId, setGroupId] = useState("");
  const [userId, setUserId] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setName(task?.name ?? "");
    setDescription(task?.description ?? "");
    setStartDate(toLocalInput(task?.start_date));
    setEndDate(toLocalInput(task?.end_date ?? new Date(Date.now() + 60 * 60 * 1000).toISOString()));
    const type = task?.assigned_to ? "user" : "group";
    setTargetType(type);
    setGroupId(task?.assigned_group ? String(task.assigned_group) : (groups[0] ? String(groups[0].id) : ""));
    setUserId(task?.assigned_to ? String(task.assigned_to) : (workers[0] ? String(workers[0].id) : ""));
    setFormError("");
  }, [task, groups, workers]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");

    if (!name.trim()) {
      setFormError("Enter a task name.");
      return;
    }
    if (!startDate || !endDate || new Date(endDate) < new Date(startDate)) {
      setFormError("The end date must be the same as or later than the start date.");
      return;
    }
    if (targetType === "group" && !groupId) {
      setFormError("Select a group for this task.");
      return;
    }
    if (targetType === "user" && !userId) {
      setFormError("Select an employee for this task.");
      return;
    }

    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        start_date: toIso(startDate),
        end_date: toIso(endDate),
        assigned_to: targetType === "user" ? Number(userId) : null,
        assigned_group: targetType === "group" ? Number(groupId) : null,
      });
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not save task.");
    }
  }

  return (
    <Modal
      title={task ? "Edit task" : "Create a task"}
      eyebrow="TASK MANAGEMENT"
      subtitle="Assign this task to one employee or one team."
      closeDisabled={busy}
      onClose={() => { if (!busy) onClose(); }}
    >
<form onSubmit={submit} className="modal-form">
          <label className="form-field full-field">
            <span>Task name</span>
            <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Prepare customer order" maxLength={200} />
          </label>

          <label className="form-field full-field">
            <span>Description <small>Optional</small></span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} placeholder="Add instructions, details or expected results..." />
          </label>

          <div className="form-grid">
            <label className="form-field">
              <span>Start date</span>
              <input type="datetime-local" value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
            </label>
            <label className="form-field">
              <span>Deadline</span>
              <input type="datetime-local" value={endDate} onChange={(event) => setEndDate(event.target.value)} required />
            </label>
          </div>

          <div className="form-field full-field">
            <span>Assign task to</span>
            <div className="segmented-control">
              <button type="button" className={targetType === "group" ? "selected" : ""} onClick={() => setTargetType("group")}>A group</button>
              <button type="button" className={targetType === "user" ? "selected" : ""} onClick={() => setTargetType("user")}>One employee</button>
            </div>
          </div>

          {targetType === "group" ? (
            <label className="form-field full-field">
              <span>Group</span>
              <select value={groupId} onChange={(event) => setGroupId(event.target.value)}>
                <option value="">Select a group</option>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              {groups.length === 0 && <small className="field-note">Create a group in Manage groups on the task board first.</small>}
            </label>
          ) : (
            <label className="form-field full-field">
              <span>Employee</span>
              <select value={userId} onChange={(event) => setUserId(event.target.value)}>
                <option value="">Select an employee</option>
                {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.display_name} (@{worker.username})</option>)}
              </select>
              {workers.length === 0 && <small className="field-note">No staff accounts are available.</small>}
            </label>
          )}

          {formError && <div className="form-error full-field">{formError}</div>}

          <div className="modal-actions full-field">
            <button type="button" className="button button-quiet" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? "Saving…" : task ? "Save changes" : "Create task"}
            </button>
          </div>
        </form>
    </Modal>
  );
}
