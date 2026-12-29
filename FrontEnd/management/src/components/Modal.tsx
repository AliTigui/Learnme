import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  compact?: boolean;
  closeDisabled?: boolean;
  onClose: () => void;
  children: ReactNode;
}

type StackEntry = { token: object; onClose: () => void };
const modalStack: StackEntry[] = [];
let scrollLockCount = 0;
let savedBodyOverflow = "";
let escapeListenerAttached = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || modalStack.length === 0) return;
  event.preventDefault();
  modalStack[modalStack.length - 1].onClose();
}

export default function Modal({
  title,
  eyebrow,
  subtitle,
  compact = false,
  closeDisabled = false,
  onClose,
  children,
}: ModalProps) {
  const [token] = useState(() => ({}));
  const [stackIndex, setStackIndex] = useState(0);

  useEffect(() => {
    const entry: StackEntry = { token, onClose };
    modalStack.push(entry);
    setStackIndex(modalStack.length - 1);
    if (scrollLockCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLockCount += 1;
    if (!escapeListenerAttached) {
      window.addEventListener("keydown", handleGlobalKeyDown, false);
      escapeListenerAttached = true;
    }
    return () => {
      const index = modalStack.findIndex((item) => item.token === token);
      if (index !== -1) modalStack.splice(index, 1);
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) document.body.style.overflow = savedBodyOverflow;
      if (modalStack.length === 0 && escapeListenerAttached) {
        window.removeEventListener("keydown", handleGlobalKeyDown, false);
        escapeListenerAttached = false;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    const entry = modalStack.find((item) => item.token === token);
    if (entry) entry.onClose = onClose;
  }, [token, onClose]);

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      style={{ zIndex: 1500 + stackIndex * 20 }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (modalStack[modalStack.length - 1]?.token !== token) return;
        onClose();
      }}
    >
      <section className={compact ? "modal-card modal-card-compact" : "modal-card"} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-heading">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" type="button" onClick={onClose} disabled={closeDisabled} aria-label="Close">×</button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}
