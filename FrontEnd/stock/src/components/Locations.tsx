import { useMemo, useState, type FormEvent } from "react";
import Modal from "./Modal";
import { stockApi } from "../lib/api";
import { localized, translate } from "../../../shared/localizer";
import type { Block, SubBlock } from "../types/stock";

type Props = { blocks: Block[]; subblocks: SubBlock[]; refresh: () => Promise<void>; page?: boolean };

export default function Locations({ blocks, subblocks, refresh, page = false }: Props) {
  const [open, setOpen] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"idle" | "add-block" | "edit-block" | "add-subblock" | "edit-subblock">("idle");
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) ?? null;
  const visibleBlocks = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return blocks;
    return blocks.filter((b) => `${b.name} ${b.name_ar ?? ""}`.toLowerCase().includes(term));
  }, [blocks, search]);
  const visibleSubblocks = useMemo(
    () => subblocks.filter((s) => s.block === selectedBlockId),
    [subblocks, selectedBlockId]
  );

  function resetForm() {
    setMode("idle");
    setName("");
    setNameAr("");
    setEditingId(null);
    setError("");
  }
  function openAddBlock() { resetForm(); setMode("add-block"); }
  function openEditBlock(block: Block) {
    setError("");
    setSelectedBlockId(block.id);
    setMode("edit-block");
    setEditingId(block.id);
    setName(block.name);
    setNameAr(block.name_ar || "");
  }
  function openAddSubblock(blockId?: number | null) {
    resetForm();
    const target = blockId ?? selectedBlockId ?? blocks[0]?.id ?? null;
    setSelectedBlockId(target);
    setMode("add-subblock");
  }
  function openEditSubblock(sub: SubBlock) {
    setError("");
    setSelectedBlockId(sub.block);
    setMode("edit-subblock");
    setEditingId(sub.id);
    setName(sub.name);
    setNameAr(sub.name_ar || "");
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
      if (editingId === item.id) resetForm();
      setNotice("Location deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete location.");
    } finally { setBusy(false); }
  }

  const formTitle = mode === "add-block" ? "Add block"
    : mode === "edit-block" ? "Edit block"
    : mode === "add-subblock" ? "Add subblock"
    : "Edit subblock";

  const isSubForm = mode === "add-subblock" || mode === "edit-subblock";

  const formModal = mode !== "idle" && (
    <Modal
      narrow
      title={formTitle}
      subtitle={isSubForm ? "Subblocks belong to a block. Choose the parent block below." : "Blocks are top-level storage locations in the warehouse."}
      onClose={resetForm}
    >
      <form onSubmit={save}>
        {error && <p role="alert" className="modal-form-error">{error}</p>}
        <div className="modal-form-fields">
          {isSubForm && (
            <label className="field">
              <span>Parent block <b>*</b></span>
              <select
                required
                value={selectedBlockId ?? ""}
                onChange={(e) => setSelectedBlockId(e.target.value ? Number(e.target.value) : null)}
                disabled={busy || blocks.length === 0}
              >
                <option value="" disabled>Choose a block…</option>
                {blocks.map((block) => (
                  <option key={block.id} value={block.id}>{localized(block, "name")}{block.name_ar ? ` · ${block.name_ar}` : ""}</option>
                ))}
              </select>
              {!blocks.length && <small>Add a block first before creating subblocks.</small>}
            </label>
          )}
          <label className="field">
            <span>Name <b>*</b></span>
            <input autoFocus required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} placeholder={isSubForm ? "e.g. Shelf A1" : "e.g. Block A"} />
          </label>
          <label className="field">
            <span>Arabic name (optional)</span>
            <input dir="rtl" maxLength={50} value={nameAr} onChange={(e) => setNameAr(e.target.value)} placeholder="الاسم بالعربية" />
          </label>
        </div>
        <div className="modal-actions">
          <button className="button button-secondary" type="button" onClick={resetForm} disabled={busy}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={busy || (isSubForm && !selectedBlockId) || !name.trim()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );

  const content = (
    <>
      {mode === "idle" && error && <p role="alert" className="error-banner">{error}</p>}
      {notice && <p role="status" className="notice-banner"><span>✓</span>{notice}</p>}

      <label className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
        <span>Search blocks</span>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter blocks by name..." />
      </label>

      <div className="manager-layout">
        <div className="manager-pane">
          <div className="manager-pane-head">
            <h3>Blocks</h3>
            <button type="button" className="button button-primary button-small" onClick={openAddBlock}>+ Add block</button>
          </div>
          <div className="manager-list">
            {visibleBlocks.map((block) => (
              <div key={block.id} className={`manager-row ${selectedBlockId === block.id ? "active" : ""}`}>
                <button type="button" className="manager-select" aria-expanded={selectedBlockId === block.id} aria-controls="manager-subblocks" onClick={() => { setSelectedBlockId(block.id === selectedBlockId ? null : block.id); setError(""); }}>
                  <strong>{localized(block, "name")}</strong>
                  <small>{block.subblock_count} subblock{block.subblock_count === 1 ? "" : "s"}</small>
                </button>
                <div className="lm-inline-actions">
                  <button type="button" className="button button-secondary" onClick={() => openEditBlock(block)}>Edit</button>
                  <button type="button" className="button button-secondary" onClick={() => void remove("blocks", block)} disabled={busy}>Delete</button>
                </div>
              </div>
            ))}
            {!visibleBlocks.length && <p className="muted">{search ? "No blocks match your search." : "No blocks yet."}</p>}
          </div>
        </div>
        <div className="manager-pane" id="manager-subblocks">
          <div className="manager-pane-head">
            <h3>{selectedBlock ? `Subblocks · ${localized(selectedBlock, "name")}` : "Subblocks"}</h3>
            <button type="button" className="button button-primary button-small" disabled={!blocks.length} onClick={() => openAddSubblock(selectedBlock?.id)}>+ Add subblock</button>
          </div>
          {!selectedBlock ? <p className="muted">Select a block on the left to see its subblocks, or click + Add subblock to pick one.</p> : (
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
    </>
  );

  const wrapper = page ? (
    <section className="panel manager-page-panel"><div className="panel-head"><div><span className="eyebrow">LOCATIONS</span><h2>Blocks & subblocks</h2><p>Click a block to see its subblocks. Add, edit or delete locations in a popup form.</p></div></div><div className="panel-body">{content}</div></section>
  ) : (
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

  return <>{wrapper}{formModal}</>;
}
