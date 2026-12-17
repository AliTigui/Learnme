import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Block, Product, ProductCategory, SubBlock } from "../types/stock";
import { imageUrl, stockApi } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { localized } from "../../../shared/localizer";
import SearchSelect from "./SearchSelect";

interface ProductFormModalProps {
  open: boolean;
  product: Product | null;
  blocks: Block[];
  subblocks: SubBlock[];
  categories: ProductCategory[];
  saving: boolean;
  onClose: () => void;
  onSave: (formData: FormData) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export default function ProductFormModal({
  open,
  product,
  blocks,
  subblocks,
  categories,
  saving,
  onClose,
  onSave,
  onRefresh,
}: ProductFormModalProps) {
  const { lang } = useI18n();
  const [initialQuantity, setInitialQuantity] = useState("0");
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [reference, setReference] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [subcategoryId, setSubcategoryId] = useState("");
  const [blockId, setBlockId] = useState("");
  const [subblockId, setSubblockId] = useState("");
  const [coordinate, setCoordinate] = useState("0");
  const [price, setPrice] = useState("0.00");
  const [summary, setSummary] = useState("");
  const [summaryAr, setSummaryAr] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [note, setNote] = useState("");
  const [noteAr, setNoteAr] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [formError, setFormError] = useState("");

  const topCategories = useMemo(() => categories.filter((c) => !c.parent), [categories]);
  const availableSubcategories = useMemo(
    () => categories.filter((c) => String(c.parent) === categoryId),
    [categories, categoryId]
  );
  const availableSubblocks = useMemo(
    () => subblocks.filter((item) => String(item.block) === blockId),
    [subblocks, blockId]
  );

  const blockOptions = useMemo(() => blocks.map((item) => ({
    value: String(item.id),
    label: localized(item, "name", lang),
    hint: `${item.subblock_count} subblock${item.subblock_count === 1 ? "" : "s"}`,
  })), [blocks, lang]);

  const subblockOptions = useMemo(() => availableSubblocks.map((item) => ({
    value: String(item.id),
    label: localized(item, "name", lang),
    hint: `${item.product_count} product${item.product_count === 1 ? "" : "s"}`,
  })), [availableSubblocks, lang]);

  const categoryOptions = useMemo(() => [
    { value: "", label: "No category" },
    ...topCategories.map((item) => ({
      value: String(item.id),
      label: localized(item, "name", lang),
      hint: `${item.subcategory_count ?? 0} subcategories`,
    })),
  ], [topCategories, lang]);

  const subcategoryOptions = useMemo(() => [
    { value: "", label: categoryId ? "No subcategory" : "Choose a category first" },
    ...availableSubcategories.map((item) => ({
      value: String(item.id),
      label: localized(item, "name", lang),
      hint: `${item.product_count} product${item.product_count === 1 ? "" : "s"}`,
    })),
  ], [availableSubcategories, categoryId, lang]);

  useEffect(() => {
    if (!open) return;
    const existingSubblock = product ? subblocks.find((item) => item.id === product.subblock) : undefined;
    const productCategory = product?.category ? categories.find((c) => c.id === product.category) : undefined;
    const productSubcategory = product?.subcategory ? categories.find((c) => c.id === product.subcategory) : undefined;
    // If legacy data stored a subcategory as category, normalize.
    const resolvedCategoryId = productSubcategory?.parent
      ? String(productSubcategory.parent)
      : productCategory?.parent
        ? String(productCategory.parent)
        : product?.category ? String(product.category) : "";
    const resolvedSubcategoryId = productSubcategory
      ? String(productSubcategory.id)
      : productCategory?.parent
        ? String(productCategory.id)
        : product?.subcategory ? String(product.subcategory) : "";

    setInitialQuantity("0");
    setName(product?.name ?? "");
    setNameAr(product?.name_ar ?? "");
    setReference(product?.reference ?? "");
    setCategoryId(resolvedCategoryId);
    setSubcategoryId(resolvedSubcategoryId);
    setBlockId(existingSubblock ? String(existingSubblock.block) : "");
    setSubblockId(product ? String(product.subblock) : "");
    setCoordinate(String(product?.coordinate ?? 0));
    setPrice(product?.price ?? "0.00");
    setSummary(product?.summary ?? "");
    setSummaryAr(product?.summary_ar ?? "");
    setDescription(product?.description ?? "");
    setDescriptionAr(product?.description_ar ?? "");
    setNote(product?.note ?? "");
    setNoteAr(product?.note_ar ?? "");
    setImageFile(null);
    setImagePreview(imageUrl(product?.image ?? null));
    setFormError("");
  }, [open, product, subblocks, categories]);

  useEffect(() => {
    if (!imageFile) return;
    const objectUrl = URL.createObjectURL(imageFile);
    setImagePreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageFile]);

  // Keep subcategory valid when category changes.
  useEffect(() => {
    if (!subcategoryId) return;
    const ok = categories.some((c) => String(c.id) === subcategoryId && String(c.parent) === categoryId);
    if (!ok) setSubcategoryId("");
  }, [categoryId, categories, subcategoryId]);

  if (!open) return null;

  async function createBlock(nameValue: string) {
    const created = await stockApi.saveBlock<Block>({ name: nameValue, name_ar: "" });
    await onRefresh();
    return String(created.id);
  }
  async function createSubblock(nameValue: string) {
    if (!blockId) return null;
    const created = await stockApi.saveSubblock<SubBlock>({ name: nameValue, name_ar: "", block: Number(blockId) });
    await onRefresh();
    return String(created.id);
  }
  async function createCategory(nameValue: string) {
    const created = await stockApi.saveCategory<ProductCategory>({ name: nameValue, name_ar: "", parent: null });
    await onRefresh();
    return String(created.id);
  }
  async function createSubcategory(nameValue: string) {
    if (!categoryId) return null;
    const created = await stockApi.saveCategory<ProductCategory>({ name: nameValue, name_ar: "", parent: Number(categoryId) });
    await onRefresh();
    return String(created.id);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    if (!subblockId) { setFormError("Choose a block and a subblock for this product."); return; }
    const formData = new FormData();
    formData.append("name", name.trim());
    formData.append("name_ar", nameAr.trim());
    formData.append("reference", reference.trim());
    formData.append("category", categoryId);
    formData.append("subcategory", subcategoryId);
    formData.append("subblock", subblockId);
    formData.append("coordinate", coordinate || "0");
    if (!product) formData.append("initial_quantity", initialQuantity || "0");
    formData.append("price", price || "0.00");
    formData.append("summary", summary);
    formData.append("summary_ar", summaryAr);
    formData.append("description", description);
    formData.append("description_ar", descriptionAr);
    formData.append("note", note);
    formData.append("note_ar", noteAr);
    if (imageFile) formData.append("image", imageFile);
    try {
      await onSave(formData);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Unable to save this product.");
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
        <div className="modal-header">
          <div>
            <span className="eyebrow">PRODUCT CATALOGUE</span>
            <h2 id="product-modal-title">{product ? "Edit product" : "Add a product"}</h2>
            <p>Keep product details and storage location up to date.</p>
          </div>
          <button className="icon-button modal-close" type="button" onClick={onClose} disabled={saving} aria-label="Close">×</button>
        </div>

        <form onSubmit={handleSubmit} className="product-form">
          <div className="form-layout">
            <div className="form-main-column">
              <div className="form-section">
                <div className="form-section-heading">
                  <span className="section-number">01</span>
                  <div><h3>Product information</h3><p>Core details used to identify the item.</p></div>
                </div>
                <div className="form-grid">
                  <label className="field field-wide">
                    <span>Product name <b>*</b></span>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 24V power supply" required maxLength={200} />
                  </label>
                  <label className="field field-wide" dir="rtl">
                    <span>Arabic name (optional)</span>
                    <input value={nameAr} onChange={(e) => setNameAr(e.target.value)} placeholder="مثال: مزود طاقة 24 فولت" maxLength={200} />
                  </label>
                  <label className="field">
                    <span>Reference / SKU <b>*</b></span>
                    <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. PSU-024" required maxLength={100} />
                  </label>
                  <label className="field">
                    <span>Price</span>
                    <div className="input-with-suffix">
                      <input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
                      <span> DZD</span>
                    </div>
                  </label>

                  <label className="field">
                    <span>Category (optional)</span>
                    <SearchSelect label="Product category" value={categoryId} onChange={(v) => { setCategoryId(v); setSubcategoryId(""); }} options={categoryOptions} placeholder="No category" onCreate={createCategory} createLabel="Add category" />
                  </label>
                  <label className="field">
                    <span>Subcategory (optional)</span>
                    <SearchSelect label="Product subcategory" value={subcategoryId} onChange={setSubcategoryId} options={subcategoryOptions} placeholder={categoryId ? "No subcategory" : "Choose a category first"} disabled={!categoryId} onCreate={categoryId ? createSubcategory : undefined} createLabel="Add subcategory" />
                  </label>

                  <label className="field">
                    <span>Block <b>*</b></span>
                    <SearchSelect label="Storage block" value={blockId} onChange={(value) => { setBlockId(value); setSubblockId(""); }} options={blockOptions} placeholder="Select a block" onCreate={createBlock} createLabel="Add block" />
                  </label>
                  <label className="field">
                    <span>Subblock <b>*</b></span>
                    <SearchSelect label="Storage subblock" value={subblockId} onChange={setSubblockId} options={subblockOptions} placeholder={blockId ? "Select a subblock" : "Choose a block first"} disabled={!blockId} onCreate={blockId ? createSubblock : undefined} createLabel="Add subblock" />
                  </label>

                  <label className="field">
                    <span>Coordinate / shelf number</span>
                    <input type="number" min="0" step="1" value={coordinate} onChange={(e) => setCoordinate(e.target.value)} />
                  </label>
                  {!product && (
                    <label className="field">
                      <span>Initial quantity</span>
                      <input type="number" min="0" step="1" value={initialQuantity} onChange={(e) => setInitialQuantity(e.target.value)} placeholder="Enter initial stock" />
                    </label>
                  )}
                </div>
              </div>

              <div className="form-section">
                <div className="form-section-heading">
                  <span className="section-number">02</span>
                  <div><h3>Description & notes</h3><p>Summary appears on product cards. Full description appears on the product page.</p></div>
                </div>
                <label className="field">
                  <span>Summary (short)</span>
                  <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="A short line shown on the store card..." maxLength={280} />
                </label>
                <label className="field field-spaced" dir="rtl">
                  <span>Arabic summary (optional)</span>
                  <textarea rows={2} value={summaryAr} onChange={(e) => setSummaryAr(e.target.value)} placeholder="ملخص قصير يظهر في بطاقة المنتج..." maxLength={280} />
                </label>
                <label className="field field-spaced">
                  <span>Full description</span>
                  <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Full details, specifications and usage..." />
                </label>
                <label className="field field-spaced" dir="rtl">
                  <span>Arabic full description (optional)</span>
                  <textarea rows={4} value={descriptionAr} onChange={(e) => setDescriptionAr(e.target.value)} placeholder="الوصف الكامل والمواصفات والاستخدام..." />
                </label>
                <label className="field field-spaced">
                  <span>Internal note</span>
                  <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional internal notes..." />
                </label>
                <label className="field field-spaced" dir="rtl">
                  <span>Arabic internal note (optional)</span>
                  <textarea rows={2} value={noteAr} onChange={(e) => setNoteAr(e.target.value)} placeholder="ملاحظات داخلية اختيارية..." />
                </label>
              </div>
            </div>

            <aside className="form-side-column">
              <div className="image-upload-card">
                <div className="form-section-heading compact-heading">
                  <span className="section-number">03</span>
                  <div><h3>Product image</h3><p>Upload a clear product photo.</p></div>
                </div>
                <label className="image-dropzone">
                  {imagePreview ? <img className="image-preview" src={imagePreview} alt="Product preview" /> : <span className="upload-placeholder"><span className="upload-symbol">↑</span><strong>Choose an image</strong><small>PNG, JPG or WEBP</small></span>}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setImageFile(e.target.files?.[0] ?? null)} />
                </label>
                {imageFile && <p className="selected-file">{imageFile.name}</p>}
                {product?.image && !imageFile && <p className="selected-file">Current image · choose another to replace it</p>}
              </div>

              <div className="stock-readonly-card">
                <span className="stock-card-label">CURRENT STOCK</span>
                <strong>{product ? product.quantity : 0}</strong>
                <p>Stock quantity is changed through stock movements, not by editing product details.</p>
              </div>
            </aside>
          </div>

          {formError && <div className="form-error" role="alert">{formError}</div>}

          <div className="modal-footer">
            <span className="required-hint"><b>*</b> Required fields</span>
            <div className="footer-actions">
              <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancel</button>
              <button className="button button-primary" type="submit" disabled={saving}>
                {saving ? "Saving..." : product ? "Save changes" : "Create product"}
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
