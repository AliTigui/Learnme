import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  narrow?: boolean;
  eyebrow?: string;
  bodyClassName?: string;
  closeDisabled?: boolean;
}

type StackEntry = { id: string; onClose: () => void };
const modalStack: StackEntry[] = [];
let scrollLockCount = 0;
let savedBodyOverflow = "";
let escapeListenerAttached = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || modalStack.length === 0) return;
  event.preventDefault();
  const top = modalStack[modalStack.length - 1];
  top.onClose();
}

function lockBodyScroll() {
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}

export default function Modal({ title, subtitle, onClose, children, wide = false, narrow = false, eyebrow = "STOCK WORKSPACE", bodyClassName = "", closeDisabled = false }: ModalProps) {
  const reactId = useId();
  const [stackIndex, setStackIndex] = useState(0);

  useEffect(() => {
    const entry = { id: reactId, onClose };
    modalStack.push(entry);
    setStackIndex(modalStack.length - 1);
    lockBodyScroll();

    if (!escapeListenerAttached) {
      window.addEventListener("keydown", handleGlobalKeyDown, false);
      escapeListenerAttached = true;
    }

    return () => {
      const index = modalStack.findIndex((item) => item.id === reactId);
      if (index !== -1) modalStack.splice(index, 1);
      unlockBodyScroll();
      if (modalStack.length === 0 && escapeListenerAttached) {
        window.removeEventListener("keydown", handleGlobalKeyDown, false);
        escapeListenerAttached = false;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reactId]);

  useEffect(() => {
    const entry = modalStack.find((item) => item.id === reactId);
    if (entry) entry.onClose = onClose;
  }, [reactId, onClose]);

  const zIndex = 1500 + stackIndex * 20;

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      style={{ zIndex }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (modalStack[modalStack.length - 1]?.id !== reactId) return;
        onClose();
      }}
    >
      <section
        className={`product-modal ${wide ? "product-modal-wide" : ""} ${narrow ? "product-modal-narrow" : ""}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <div>
            <span className="eyebrow">{eyebrow}</span>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button modal-close" type="button" onClick={onClose} disabled={closeDisabled} aria-label="Close">
            ×
          </button>
        </div>
        <div className={bodyClassName ? `modal-body ${bodyClassName}` : "modal-body"}>{children}</div>
      </section>
    </div>,
    document.body,
  );
}
