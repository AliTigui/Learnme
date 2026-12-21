import { useMemo, useState, type FormEvent } from "react";
import Modal from "./Modal";
import { stockApi } from "../lib/api";
import { localized, translate } from "../../../shared/localizer";
import type { Block, SubBlock } from "../types/stock";

type Props = { blocks: Block[]; subblocks: SubBlock[]; refresh: () => Promise<void>; page?: boolean };

export default function Locations({ blocks, subblocks, refresh, page = false }: Props) {
  const [open, setOpen] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [mode, setMode] = useState<"idle" | "add-block" | "edit-block" | "add-subblock" | "edit-subblock">("idle");
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) ?? null;
  const visibleSubblocks = useMemo(
    () => subblocks.filter((s) => s.block === selectedBlockId),
    [subblocks, selectedBlockId]
  );

  function resetForm() {
    setMode("idle");
    setName("");
    setNameAr("");
    setEditingId(null);
  }
  function openAddBlock() { resetForm(); setMode("add-block"); }
  function openEditBlock(block: Block) {
    setSelectedBlockId(block.id); setMode("edit-block"); setEditingId(block.id); setName(block.name); setNameAr(block.name_ar || "");
  }
  function openAddSubblock(blockId: number) {
    setSelectedBlockId(blockId); resetForm(); setMode("add-subblock");
  }
  function openEditSubblock(sub: SubBlock) {
    setSelectedBlockId(sub.block); setMode("edit-subblock"); setEditingId(sub.id); setName(sub.name); setNameAr(sub.name_ar || "");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "add-block" || mode === "edit-block") {
        await stockApi.saveBlock({ name: name.trim(), name_ar: nameAr.trim() }, mode === "edit-block" ? editingId ?? undefined : undefined);
        setNotice(mode === "edit-block" ? "Block updated." : "Block added.");
      } else if ((mode === "add-subblock" || mode === "edit-subblock") && selectedBlockId) {
        await stockApi.saveSubblock(
          { name: name.trim(), name_ar: nameAr.trim(), block: selectedBlockId },
          mode === "edit-subblock" ? editingId ?? undefined : undefined
        );
        setNotice(mode === "edit-subblock" ? "Subblock updated." : "Subblock added.");
      }
      await refresh();
      resetForm();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save location.");
    } finally { setBusy(false); }
  }

  async function remove(kind: "blocks" | "subblocks", item: Block | SubBlock) {
    if (!window.confirm(`${translate("Delete location?")} ${localized(item, "name")}`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await stockApi.deleteLocation(kind, item.id);
      if (kind === "blocks" && selectedBlockId === item.id) setSelectedBlockId(null);
      await refresh();
      resetForm();
      setNotice("Location deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete location.");
    } finally { setBusy(false); }
  }

  const content = (
    <>
      {error && <p role="alert" className="error-banner">{error}</p>}
      {notice && <p role="status" className="notice-banner"><span>✓</span>{notice}</p>}
      <div className="manager-layout">
        <div className="manager-pane">
          <div className="manager-pane-head">
            <h3>Blocks</h3>
            <button type="button" className="button button-primary button-small" onClick={openAddBlock}>+ Add block</button>
          </div>
          <div className="manager-list">
            {blocks.map((block) => (
              <div key={block.id} className={`manager-row ${selectedBlockId === block.id ? "active" : ""}`}>
                <button type="button" className="manager-select" aria-expanded={selectedBlockId === block.id} aria-controls="manager-subblocks" onClick={() => { setSelectedBlockId(block.id === selectedBlockId ? null : block.id); resetForm(); }}>
                  <strong>{localized(block, "name")}</strong>
                  <small>{block.subblock_count} subblock{block.subblock_count === 1 ? "" : "s"}</small>
                </button>
                <div className="lm-inline-actions">
                  <button type="button" className="button button-secondary" onClick={() => openEditBlock(block)}>Edit</button>
                  <button type="button" className="button button-secondary" onClick={() => void remove("blocks", block)} disabled={busy}>Delete</button>
                </div>
              </div>
            ))}
            {!blocks.length && <p className="muted">No blocks yet.</p>}
          </div>
        </div>
        <div className="manager-pane" id="manager-subblocks">
          <div className="manager-pane-head">
            <h3>{selectedBlock ? `Subblocks · ${localized(selectedBlock, "name")}` : "Subblocks"}</h3>
            <button type="button" className="button button-primary button-small" disabled={!selectedBlock} onClick={() => selectedBlock && openAddSubblock(selectedBlock.id)}>+ Add subblock</button>
          </div>
          {!selectedBlock ? <p className="muted">Select a block to view its subblocks.</p> : (
            <div className="manager-list">
              {visibleSubblocks.map((sub) => (
                <div key={sub.id} className="manager-row">
                  <div className="manager-select static">
                    <strong>{localized(sub, "name")}</strong>
                    <small>{sub.product_count} product{sub.product_count === 1 ? "" : "s"}</small>
                  </div>
                  <div className="lm-inline-actions">
                    <button type="button" className="button button-secondary" onClick={() => openEditSubblock(sub)}>Edit</button>
                    <button type="button" className="button button-secondary" onClick={() => void remove("subblocks", sub)} disabled={busy}>Delete</button>
                  </div>
                </div>
              ))}
              {!visibleSubblocks.length && <p className="muted">No subblocks in this block yet.</p>}
            </div>
          )}
        </div>
      </div>

      {mode !== "idle" && (
        <form className="lm-record-form manager-form" onSubmit={save}>
          <h3>
            {mode === "add-block" && "Add block"}
            {mode === "edit-block" && "Edit block"}
            {mode === "add-subblock" && `Add subblock${selectedBlock ? ` in ${localized(selectedBlock, "name")}` : ""}`}
            {mode === "edit-subblock" && "Edit subblock"}
          </h3>
          <div className="lm-form-grid">
            <label>Name<input required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Arabic name (optional)<input dir="rtl" maxLength={50} value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
          </div>
          <div className="lm-inline-actions">
            <button className="button button-primary" disabled={busy || ((mode === "add-subblock" || mode === "edit-subblock") && !selectedBlockId)}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button className="button button-secondary" type="button" onClick={resetForm}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );

  if (page) {
    return <section className="panel manager-page-panel"><div className="panel-head"><div><span className="eyebrow">LOCATIONS</span><h2>Blocks & subblocks</h2><p>Click a block to see its subblocks. Add, edit or delete locations here.</p></div></div><div className="panel-body">{content}</div></section>;
  }

  return (
    <>
      <button className="button button-secondary" type="button" onClick={() => { setOpen(true); setError(""); setNotice(""); }}>
        Manage blocks & subblocks
      </button>
      {open && (
        <Modal
          title="Blocks & subblocks"
          subtitle="Click a block to see its subblocks. Add, edit or delete locations here."
          onClose={() => { setOpen(false); resetForm(); }}
          wide
        >
          {content}
        </Modal>
      )}
    </>
  );
}
