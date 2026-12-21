import { useMemo, useState, type FormEvent } from "react";
import Modal from "./Modal";
import { stockApi } from "../lib/api";
import { localized } from "../../../shared/localizer";
import type { ProductCategory } from "../types/stock";

type Props = { categories: ProductCategory[]; refresh: () => Promise<void>; page?: boolean };

export default function ProductCategories({ categories, refresh, page = false }: Props) {
  const [open, setOpen] = useState(false);
  const [selectedParentId, setSelectedParentId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"idle" | "add-category" | "edit-category" | "add-subcategory" | "edit-subcategory">("idle");
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const parents = useMemo(() => categories.filter((c) => !c.parent), [categories]);
  const children = useMemo(
    () => categories.filter((c) => c.parent === selectedParentId),
    [categories, selectedParentId]
  );
  const selectedParent = parents.find((c) => c.id === selectedParentId) ?? null;
  const visibleParents = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return parents;
    return parents.filter((c) => `${c.name} ${c.name_ar ?? ""}`.toLowerCase().includes(term));
  }, [parents, search]);

  function resetForm() { setMode("idle"); setName(""); setNameAr(""); setEditingId(null); }
  function openAddCategory() { resetForm(); setMode("add-category"); }
  function openEditCategory(cat: ProductCategory) {
    setSelectedParentId(cat.id); setMode("edit-category"); setEditingId(cat.id); setName(cat.name); setNameAr(cat.name_ar || "");
  }
  function openAddSubcategory(parentId: number) { setSelectedParentId(parentId); resetForm(); setMode("add-subcategory"); }
  function openEditSubcategory(cat: ProductCategory) {
    setSelectedParentId(cat.parent ?? null); setMode("edit-subcategory"); setEditingId(cat.id); setName(cat.name); setNameAr(cat.name_ar || "");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const isSub = mode === "add-subcategory" || mode === "edit-subcategory";
      const payload: Record<string, unknown> = { name: name.trim(), name_ar: nameAr.trim(), parent: isSub ? selectedParentId : null };
      const id = (mode === "edit-category" || mode === "edit-subcategory") ? (editingId ?? undefined) : undefined;
      await stockApi.saveCategory(payload, id);
      await refresh();
      setNotice(id ? "Category updated." : (isSub ? "Subcategory added." : "Category added."));
      resetForm();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save category.");
    } finally { setBusy(false); }
  }

  async function remove(cat: ProductCategory) {
    const count = cat.product_count ?? 0;
    const msg = count
      ? `Delete “${localized(cat, "name")}”? ${count} product(s) will become uncategorised.`
      : `Delete “${localized(cat, "name")}”?`;
    if (!window.confirm(msg)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await stockApi.deleteCategory(cat.id);
      if (selectedParentId === cat.id) setSelectedParentId(null);
      await refresh();
      if (editingId === cat.id) resetForm();
      setNotice("Category deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete category.");
    } finally { setBusy(false); }
  }

  const content = (
    <>
      {error && <p role="alert" className="error-banner">{error}</p>}
      {notice && <p role="status" className="notice-banner"><span>✓</span>{notice}</p>}

      <label className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
        <span>Search categories</span>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type to filter..." />
      </label>

      <div className="manager-layout">
        <div className="manager-pane">
          <div className="manager-pane-head">
            <h3>Categories</h3>
            <button type="button" className="button button-primary button-small" onClick={openAddCategory}>+ Add category</button>
          </div>
          <div className="manager-list">
            {visibleParents.map((cat) => (
              <div key={cat.id} className={`manager-row ${selectedParentId === cat.id ? "active" : ""}`}>
                <button type="button" className="manager-select" onClick={() => { setSelectedParentId(cat.id === selectedParentId ? null : cat.id); resetForm(); }}>
                  <strong>{localized(cat, "name")}</strong>
                  <small>{cat.subcategory_count ?? 0} sub · {cat.product_count} product{cat.product_count === 1 ? "" : "s"}</small>
                </button>
                <div className="lm-inline-actions">
                  <button type="button" className="button button-secondary" onClick={() => openEditCategory(cat)}>Edit</button>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => void remove(cat)}>Delete</button>
                </div>
              </div>
            ))}
            {!visibleParents.length && <p className="muted">{search ? "No categories match your search." : "No categories yet."}</p>}
          </div>
        </div>
        <div className="manager-pane">
          <div className="manager-pane-head">
            <h3>{selectedParent ? `Subcategories · ${localized(selectedParent, "name")}` : "Subcategories"}</h3>
            <button type="button" className="button button-primary button-small" disabled={!selectedParent} onClick={() => selectedParent && openAddSubcategory(selectedParent.id)}>+ Add subcategory</button>
          </div>
          {!selectedParent ? <p className="muted">Select a category to view its subcategories.</p> : (
            <div className="manager-list">
              {children.map((sub) => (
                <div key={sub.id} className="manager-row">
                  <div className="manager-select static">
                    <strong>{localized(sub, "name")}</strong>
                    <small>{sub.product_count} product{sub.product_count === 1 ? "" : "s"}</small>
                  </div>
                  <div className="lm-inline-actions">
                    <button type="button" className="button button-secondary" onClick={() => openEditSubcategory(sub)}>Edit</button>
                    <button type="button" className="button button-secondary" disabled={busy} onClick={() => void remove(sub)}>Delete</button>
                  </div>
                </div>
              ))}
              {!children.length && <p className="muted">No subcategories here yet.</p>}
            </div>
          )}
        </div>
      </div>

      {mode !== "idle" && (
        <form className="lm-record-form manager-form" onSubmit={save}>
          <h3>
            {mode === "add-category" && "Add category"}
            {mode === "edit-category" && "Edit category"}
            {mode === "add-subcategory" && `Add subcategory${selectedParent ? ` in ${localized(selectedParent, "name")}` : ""}`}
            {mode === "edit-subcategory" && "Edit subcategory"}
          </h3>
          <div className="lm-form-grid">
            <label>Name<input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Arabic name (optional)<input dir="rtl" maxLength={100} value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
          </div>
          <div className="lm-inline-actions">
            <button className="button button-primary" disabled={busy || ((mode === "add-subcategory" || mode === "edit-subcategory") && !selectedParentId)}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button className="button button-secondary" type="button" onClick={resetForm}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );

  if (page) {
    return <section className="panel manager-page-panel"><div className="panel-head"><div><span className="eyebrow">CATALOGUE</span><h2>Product categories</h2><p>Categories describe what a product is. Click a category to manage its subcategories.</p></div></div><div className="panel-body">{content}</div></section>;
  }

  return (
    <>
      <button className="button button-secondary" type="button" onClick={() => { setOpen(true); setError(""); setNotice(""); }}>
        Manage categories & subcategories
      </button>
      {open && (
        <Modal
          title="Product categories"
          subtitle="Categories describe what a product is. Click a category to manage its subcategories."
          onClose={() => { setOpen(false); resetForm(); }}
          wide
        >
          {content}
        </Modal>
      )}
    </>
  );
}
