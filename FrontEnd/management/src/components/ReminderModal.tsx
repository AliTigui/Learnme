import { useEffect, useState, type FormEvent } from "react";
import Modal from "./Modal";
import type { Reminder, ReminderPayload, Worker } from "../types/management";

type Props = {
  reminder: Reminder | null;
  isSuperuser: boolean;
  currentUserId: number;
  workers: Worker[];
  busy: boolean;
  onClose: () => void;
  onSave: (payload: ReminderPayload) => Promise<void>;
};

function toLocalInput(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export default function ReminderModal({ reminder, isSuperuser, currentUserId, workers, busy, onClose, onSave }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [userId, setUserId] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setName(reminder?.name ?? "");
    setDescription(reminder?.description ?? "");
    setDueDate(toLocalInput(reminder?.due_date));
    setUserId(reminder?.user ? String(reminder.user) : "");
    setFormError("");
  }, [reminder]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    if (!name.trim()) {
      setFormError("Enter a reminder name.");
      return;
    }
    if (dueDate && Number.isNaN(new Date(dueDate).getTime())) {
      setFormError("Enter a valid deadline.");
      return;
    }

    const payload: ReminderPayload = {
      name: name.trim(),
      description: description.trim(),
      due_date: dueDate ? new Date(dueDate).toISOString() : null,
    };
    if (isSuperuser) payload.user = userId ? Number(userId) : currentUserId;
    try {
      await onSave(payload);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not save reminder.");
    }
  }

  return (
    <Modal
      title={reminder ? "Edit reminder" : "New reminder"}
      eyebrow="PERSONAL ORGANIZER"
      subtitle={isSuperuser ? "Create a reminder for yourself or a staff member." : "This reminder is private to your account."}
      compact
      closeDisabled={busy}
      onClose={() => { if (!busy) onClose(); }}
    >
<form onSubmit={submit} className="modal-form">
          <label className="form-field full-field">
            <span>Reminder name</span>
            <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Call the component supplier" maxLength={200} />
          </label>
          <label className="form-field full-field">
            <span>Description <small>Optional</small></span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} placeholder="What do you need to remember?" />
          </label>
          <label className="form-field full-field">
            <span>Deadline <small>Optional</small></span>
            <input type="datetime-local" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </label>
          {isSuperuser && (
            <label className="form-field full-field">
              <span>Reminder owner</span>
              <select value={userId} onChange={(event) => setUserId(event.target.value)}>
                <option value="">My reminders</option>
                {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.display_name} (@{worker.username})</option>)}
              </select>
            </label>
          )}
          {formError && <div className="form-error full-field">{formError}</div>}
          <div className="modal-actions full-field">
            <button type="button" className="button button-quiet" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving…" : reminder ? "Save changes" : "Add reminder"}</button>
          </div>
        </form>
    </Modal>
  );
}
