import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

type ModalStackEntry = { token: object; onClose: () => void };
const modalStack: ModalStackEntry[] = [];
let modalScrollLock = 0;
let savedBodyOverflow = "";
let modalEscapeAttached = false;

function onModalWindowEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || modalStack.length === 0) return;
  event.preventDefault();
  modalStack[modalStack.length - 1].onClose();
}

export function ModalFrame({ title, wide, eyebrow = "LEARN ME · TAKE YOUR MIND UP", onClose, children }: { title: string; wide?: boolean; eyebrow?: string; onClose: () => void; children: ReactNode }) {
  const [token] = useState(() => ({}));
  const [stackIndex, setStackIndex] = useState(0);

  useEffect(() => {
    const entry: ModalStackEntry = { token, onClose };
    modalStack.push(entry);
    setStackIndex(modalStack.length - 1);
    if (modalScrollLock === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    modalScrollLock += 1;
    if (!modalEscapeAttached) {
      window.addEventListener("keydown", onModalWindowEscape, false);
      modalEscapeAttached = true;
    }
    return () => {
      const index = modalStack.indexOf(entry);
      if (index !== -1) modalStack.splice(index, 1);
      modalScrollLock = Math.max(0, modalScrollLock - 1);
      if (modalScrollLock === 0) document.body.style.overflow = savedBodyOverflow;
      if (modalStack.length === 0 && modalEscapeAttached) {
        window.removeEventListener("keydown", onModalWindowEscape, false);
        modalEscapeAttached = false;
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
      className="modal-backdrop formations-product"
      role="presentation"
      style={{ zIndex: 1500 + stackIndex * 20 }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (modalStack[modalStack.length - 1]?.token !== token) return;
        onClose();
      }}
    >
      <div className={`modal-card ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="modal-close icon-btn" aria-label="Close" onClick={onClose}><X size={19} /></button>
        <div className="modal-eyebrow">{eyebrow}</div>
        <h2>{title}</h2>{children}
      </div>
    </div>,
    document.body,
  );
}


export default ModalFrame;
