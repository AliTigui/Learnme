import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import ProductFormModal from "./components/ProductFormModal";
import ProductCategories from "./components/ProductCategories";
import Locations from "./components/Locations";
import SearchSelect from "./components/SearchSelect";
import { useI18n } from "./lib/i18n";
import { SiteHeader, SiteFooter } from "../../shared/SiteChrome";
import { getAccount } from "../../shared/account";
import { currentLanguage, localized, translate } from "../../shared/localizer";
import { imageUrl, stockApi } from "./lib/api";
import type { ApiPage, Block, Product, ProductCategory, SubBlock } from "./types/stock";
import "./App.css";

function formatPrice(value: string | number): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  const arabic = currentLanguage() === "ar";
  return new Intl.NumberFormat(arabic ? "ar-DZ" : currentLanguage() === "fr" ? "fr-DZ" : "en-DZ", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount) + (arabic ? " د.ج" : " DZD");
}

function StockWorkspace() {
  const { lang } = useI18n();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [subblocks, setSubblocks] = useState<SubBlock[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<number | null>(null);
  const [selectedSubblock, setSelectedSubblock] = useState<number | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const [selectedSubcategory, setSelectedSubcategory] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [directoryError, setDirectoryError] = useState("");
  const [productError, setProductError] = useState("");
  const [notice, setNotice] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState("0");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustError, setAdjustError] = useState("");

  const selectedBlockData = blocks.find((block) => block.id === selectedBlock) ?? null;
  const selectedSubblockData = subblocks.find((item) => item.id === selectedSubblock) ?? null;
  const topCategories = categories.filter((item) => !item.parent);
  const selectedCategoryData = categories.find((item) => item.id === selectedCategory) ?? null;
  const selectedSubcategoryData = categories.find((item) => item.id === selectedSubcategory) ?? null;
  const availableSubcategories = categories.filter((item) => item.parent === selectedCategory);
  const categoryFilterOptions = [
    { value: "", label: "All categories" },
    ...topCategories.map((item) => ({
      value: String(item.id),
      label: localized(item, "name", lang),
      hint: `${item.product_count} product${item.product_count === 1 ? "" : "s"}`,
    })),
  ];
  const subcategoryFilterOptions = [
    { value: "", label: selectedCategory ? "All subcategories" : "Choose a category first" },
    ...availableSubcategories.map((item) => ({
      value: String(item.id),
      label: localized(item, "name", lang),
      hint: `${item.product_count} product${item.product_count === 1 ? "" : "s"}`,
    })),
  ];
  

  const loadDirectory = useCallback(async () => {
    setDirectoryError("");
    try {
      const [blockPage, subblockPage, categoryPage] = await Promise.all([
        stockApi.getAll<Block>("/blocks/"),
        stockApi.getAll<SubBlock>("/subblocks/"),
        stockApi.getAll<ProductCategory>("/product-categories/"),
      ]);
      setBlocks(blockPage);
      setSubblocks(subblockPage);
      setCategories(categoryPage);
      setSelectedBlock(current => blockPage.some(item => item.id === current) ? current : null);
      setSelectedSubblock(current => subblockPage.some(item => item.id === current) ? current : null);
      setSelectedCategory(current => categoryPage.some(item => item.id === current) ? current : null);
    } catch (error) {
      setDirectoryError(error instanceof Error ? error.message : "Could not load stock locations.");
      throw error;
    }
  }, []);

  useEffect(() => {
    void loadDirectory().catch(() => undefined);
  }, [loadDirectory]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setProductError("");
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (selectedBlock !== null) params.set("block", String(selectedBlock));
      if (selectedSubblock !== null) params.set("subblock", String(selectedSubblock));
      if (selectedCategory !== null) params.set("category", String(selectedCategory));
      if (selectedSubcategory !== null) params.set("subcategory", String(selectedSubcategory));
      params.set("ordering", "name");

      try {
        const query = params.toString();
        const page = await stockApi.getList<Product>(`/products/${query ? `?${query}` : ""}`, controller.signal);
        setProducts(page.items);
        setTotalProducts(page.count);
        setNextPage(page.next);
      } catch (error) {
        if (!controller.signal.aborted) {
          setProductError(error instanceof Error ? error.message : "Could not load products.");
          setProducts([]);
          setTotalProducts(0);
          setNextPage(null);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, search.trim() ? 300 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, selectedBlock, selectedSubblock, selectedCategory, selectedSubcategory]);

  const lowStockCount = products.filter((product) => product.quantity > 0 && product.quantity <= 5).length;
  const outOfStockCount = products.filter((product) => product.quantity === 0).length;

  function chooseBlock(blockId: number | null) {
    // Clicking the selected block again collapses it and clears the filter.
    const next = blockId !== null && selectedBlock === blockId ? null : blockId;
    setSelectedBlock(next);
    setSelectedSubblock(null);
  }

  function startCreate() {
    setEditingProduct(null);
    setModalOpen(true);
  }

  function startEdit(product: Product) {
    setEditingProduct(product);
    setModalOpen(true);
  }

  async function saveProduct(formData: FormData) {
    setSaving(true);
    try {
      if (editingProduct) {
        await stockApi.updateProduct(editingProduct.id, formData);
        setNotice("Product details updated.");
      } else {
        await stockApi.createProduct(formData);
        setNotice("Product created successfully.");
      }
      setModalOpen(false);
      setEditingProduct(null);
      await refreshProducts();
      window.setTimeout(() => setNotice(""), 3500);
    } finally {
      setSaving(false);
    }
  }

  async function refreshProducts() {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (selectedBlock !== null) params.set("block", String(selectedBlock));
    if (selectedSubblock !== null) params.set("subblock", String(selectedSubblock));
    if (selectedCategory !== null) params.set("category", String(selectedCategory));
    if (selectedSubcategory !== null) params.set("subcategory", String(selectedSubcategory));
    params.set("ordering", "name");
    const query = params.toString();
    const page = await stockApi.getList<Product>(`/products/${query ? `?${query}` : ""}`);
    setProducts(page.items);
    setTotalProducts(page.count);
    setNextPage(page.next);
  }

  async function deleteProduct(product: Product) {
    const confirmed = window.confirm(
      `Delete “${localized(product, "name", lang)}” (${product.reference})? Products with stock history may not be deletable.`
    );
    if (!confirmed) return;

    try {
      await stockApi.deleteProduct(product.id);
      setNotice("Product deleted.");
      await refreshProducts();
      window.setTimeout(() => setNotice(""), 3500);
    } catch (error) {
      setProductError(error instanceof Error ? error.message : "Could not delete this product.");
    }
  }

  function openAdjust(product: Product) {
    setAdjustProduct(product);
    setAdjustQty(String(product.quantity));
    setAdjustNote("");
    setAdjustError("");
  }

  async function saveAdjust(event: FormEvent) {
    event.preventDefault();
    if (!adjustProduct) return;
    const quantity = Number(adjustQty);
    if (!Number.isInteger(quantity) || quantity < 0) {
      setAdjustError("Quantity must be a whole number (0 or more).");
      return;
    }
    setAdjustSaving(true);
    setAdjustError("");
    try {
      await stockApi.createStockUpdate({
        product_id: adjustProduct.id,
        action_type: "ADJUSTMENT",
        quantity,
        note: adjustNote.trim() || "Manual stock correction from dashboard",
      });
      setNotice(`Stock updated for ${localized(adjustProduct, "name", lang)}.`);
      setAdjustProduct(null);
      await refreshProducts();
      window.setTimeout(() => setNotice(""), 3500);
    } catch (error) {
      setAdjustError(error instanceof Error ? error.message : "Could not update stock quantity.");
    } finally {
      setAdjustSaving(false);
    }
  }

  async function loadMore() {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const page: ApiPage<Product> = await stockApi.getPage<Product>(nextPage);
      setProducts((current) => [...current, ...page.items]);
      setNextPage(page.next);
    } catch (error) {
      setProductError(error instanceof Error ? error.message : "Could not load more products.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="stock-app-shell">
      <aside className="sidebar">
        <div className="sidebar-section-label">WORKSPACE</div>
        <button className="sidebar-link sidebar-link-active" type="button">
          <span className="nav-icon">▦</span> Stock overview
        </button>

        <div className="sidebar-section-label">OTHER WORKSPACES</div>
        <nav className="workspace-nav" aria-label="Other workspaces">
          <a className="sidebar-link" href="/store/?workspace=1">Store</a>
          <a className="sidebar-link" href="/courses/?workspace=1">Courses</a>
          <a className="sidebar-link" href="/management/"><span className="nav-icon">✓</span> Management</a>
        </nav>
        <div className="sidebar-section-heading">
          <span>LOCATIONS</span>
          <span className="count-pill">{blocks.length}</span>
        </div>
        <nav className="location-nav" aria-label="Stock locations">
          <button
            className={`location-link ${selectedBlock === null ? "location-link-selected" : ""}`}
            type="button"
            onClick={() => chooseBlock(null)}
          >
            <span className="location-icon">▤</span>
            <span>All products</span>
          </button>
          {blocks.map((block) => {
            const blockSubblocks = subblocks.filter((item) => item.block === block.id);
            const isSelected = selectedBlock === block.id;
            return (
              <div className="location-group" key={block.id}>
                <button
                  className={`location-link ${isSelected ? "location-link-selected" : ""}`}
                  type="button"
                  onClick={() => chooseBlock(block.id)}
                  aria-expanded={isSelected}
                  aria-controls={`subblocks-${block.id}`}
                >
                  <span className="location-icon">▣</span>
                  <span className="location-name">{localized(block, "name", lang)}</span>
                  <span className="location-chevron">{isSelected ? "⌄" : "›"}</span>
                </button>
                {isSelected && blockSubblocks.length > 0 && (
                  <div className="subblock-nav" id={`subblocks-${block.id}`}>
                    <button
                      type="button"
                      className={`subblock-link ${selectedSubblock === null ? "subblock-link-selected" : ""}`}
                      onClick={() => setSelectedSubblock(null)}
                    >
                      All in {localized(block, "name", lang)}
                    </button>
                    {blockSubblocks.map((subblock) => (
                      <button
                        type="button"
                        key={subblock.id}
                        className={`subblock-link ${selectedSubblock === subblock.id ? "subblock-link-selected" : ""}`}
                        onClick={() => setSelectedSubblock(subblock.id)}
                      >
                        <span className="subblock-dot" />
                        <span>{localized(subblock, "name", lang)}</span>
                        <small>{subblock.product_count}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {!blocks.length && !directoryError && <p className="sidebar-empty">No blocks created yet.</p>}
        </nav>
        {directoryError && <p className="sidebar-error">{directoryError}</p>}

        <div className="sidebar-bottom">
          <div className="sidebar-tip-mark">i</div>
          <div><strong>Stock tip</strong><p>Keep product references unique and product descriptions informative.</p></div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs"><a href="/">Learn Me</a><b>/</b><span>Workspace</span><b>/</b><strong>Stock</strong></div>
        </header>

        <div className="page-content">
          <section className="page-heading">
            <div>
              <span className="eyebrow">INVENTORY MANAGEMENT</span>
              <h1>Stock overview</h1>
              <p>Manage your products and organize your storage locations.</p>
            </div>
            <button className="button button-primary add-product-button" type="button" onClick={startCreate}>
              <span className="button-plus">＋</span> Add product
            </button>
          </section>

          <section className="summary-grid" aria-label="Product summary">
            <div className="summary-card summary-card-primary">
              <div className="summary-topline"><span>PRODUCTS IN VIEW</span><span className="summary-icon">▤</span></div>
              <strong>{totalProducts.toLocaleString()}</strong>
              <small>{selectedSubblockData ? localized(selectedSubblockData, "name", lang) : selectedBlockData ? localized(selectedBlockData, "name", lang) : "Across all stock locations"}</small>
            </div>
            <div className="summary-card">
              <div className="summary-topline"><span>LOW STOCK</span><span className="summary-icon summary-icon-amber">⌁</span></div>
              <strong>{lowStockCount}</strong>
              <small>1–5 units · loaded records</small>
            </div>
            <div className="summary-card">
              <div className="summary-topline"><span>OUT OF STOCK</span><span className="summary-icon summary-icon-red">○</span></div>
              <strong>{outOfStockCount}</strong>
              <small>0 units · loaded records</small>
            </div>
            <div className="summary-card">
              <div className="summary-topline"><span>LOCATIONS</span><span className="summary-icon summary-icon-violet">⌖</span></div>
              <strong>{blocks.length}<em> / {subblocks.length}</em></strong>
              <small>Blocks / subblocks</small>
            </div>
          </section>

          <div className="manager-toolbar">
            <Locations blocks={blocks} subblocks={subblocks} refresh={loadDirectory} />
            <ProductCategories categories={categories} refresh={loadDirectory} />
          </div>
          {blocks.length > 0 && (
            <section className="storage-panel" aria-label="Storage map">
              <div className="storage-head">
                <div>
                  <span className="eyebrow">STORAGE MAP</span>
                  <h2>Browse by location</h2>
                  <p>Open a block to see its subblocks. Click the same block again to close it.</p>
                </div>
                <button type="button" className="storage-reset" onClick={() => chooseBlock(null)} disabled={selectedBlock === null}>
                  Reset filter
                </button>
              </div>
              <div className="storage-grid">
                {blocks.map((block) => {
                  const blockSubblocks = subblocks.filter((item) => item.block === block.id);
                  const isSelected = selectedBlock === block.id;
                  return (
                    <article className={`storage-card ${isSelected ? "storage-card-active" : ""}`} key={block.id}>
                      <button
                        type="button"
                        className="storage-card-head"
                        onClick={() => chooseBlock(block.id)}
                        aria-expanded={isSelected}
                        aria-controls={`storage-subblocks-${block.id}`}
                      >
                        <span className="storage-card-icon">▣</span>
                        <span className="storage-card-copy">
                          <strong>{localized(block, "name", lang)}</strong>
                          <small>{blockSubblocks.length} subblock{blockSubblocks.length === 1 ? "" : "s"}</small>
                        </span>
                        <span className="storage-card-toggle" aria-hidden="true">{isSelected ? "−" : "+"}</span>
                      </button>
                      {isSelected && (
                        <div className="storage-subblocks" id={`storage-subblocks-${block.id}`}>
                          <button
                            type="button"
                            className={`storage-subblock ${selectedSubblock === null ? "storage-subblock-active" : ""}`}
                            onClick={() => setSelectedSubblock(null)}
                          >
                            <span>All in {localized(block, "name", lang)}</span>
                          </button>
                          {blockSubblocks.length === 0 && <p className="storage-empty">No subblocks yet.</p>}
                          {blockSubblocks.map((subblock) => (
                            <button
                              type="button"
                              key={subblock.id}
                              className={`storage-subblock ${selectedSubblock === subblock.id ? "storage-subblock-active" : ""}`}
                              onClick={() => setSelectedSubblock(subblock.id)}
                            >
                              <span>{localized(subblock, "name", lang)}</span>
                              <small>{subblock.product_count}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          <section className="catalog-panel">
            <div className="catalog-heading">
              <div>
                <div className="catalog-title-line">
                  <h2>Product catalogue</h2>
                  <span className="result-count">{totalProducts} {totalProducts === 1 ? "item" : "items"}</span>
                </div>
                <p>
                  {selectedSubblockData
                    ? `${selectedBlockData ? localized(selectedBlockData, "name", lang) : localized(selectedSubblockData, "block_name", lang)} / ${localized(selectedSubblockData, "name", lang)}`
                    : selectedBlockData
                      ? `All products stored in ${localized(selectedBlockData, "name", lang)}`
                      : "Browse and manage every product in your inventory"}
                </p>
              </div>
              <div className="catalog-tools">
                <SearchSelect
                  label="Filter products by category"
                  value={selectedCategory === null ? "" : String(selectedCategory)}
                  onChange={(value) => { setSelectedCategory(value ? Number(value) : null); setSelectedSubcategory(null); }}
                  options={categoryFilterOptions}
                  placeholder="All categories"
                />
                <SearchSelect
                  label="Filter products by subcategory"
                  value={selectedSubcategory === null ? "" : String(selectedSubcategory)}
                  onChange={(value) => setSelectedSubcategory(value ? Number(value) : null)}
                  options={subcategoryFilterOptions}
                  placeholder={selectedCategory ? "All subcategories" : "Choose category first"}
                  disabled={!selectedCategory}
                />
                <label className="search-box">
                  <span className="search-icon">⌕</span>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search products, descriptions, references..."
                    aria-label="Search products"
                  />
                  {search && <button type="button" className="clear-search" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
                </label>
              </div>
            </div>

            <div className="filter-bar">
              <div className="filter-context">
                <span className="filter-label">LOCATION</span>
                <button type="button" className={`filter-chip ${selectedBlock === null ? "filter-chip-active" : ""}`} onClick={() => chooseBlock(null)}>All stock</button>
                {selectedBlockData && <><span className="filter-divider">/</span><span className="filter-current">{localized(selectedBlockData, "name", lang)}</span></>}
                {selectedSubblockData && <><span className="filter-divider">/</span><span className="filter-current">{localized(selectedSubblockData, "name", lang)}</span></>}
                {selectedCategoryData && <><span className="filter-divider">·</span><span className="filter-label">CATEGORY</span><span className="filter-current">{localized(selectedCategoryData, "name", lang)}</span></>}
                {selectedSubcategoryData && <><span className="filter-divider">/</span><span className="filter-current">{localized(selectedSubcategoryData, "name", lang)}</span></>}
              </div>
              <span className="filter-hint">Search includes product names, references, categories, descriptions and notes</span>
            </div>

            {notice && <div className="notice-banner" role="status"><span>✓</span>{notice}<button type="button" onClick={() => setNotice("")}>×</button></div>}
            {productError && <div className="error-banner" role="alert"><span>!</span><div>{productError}</div><button type="button" onClick={() => setProductError("")}>Dismiss</button></div>}

            <div className="table-wrap">
              <table className="product-table">
                <thead>
                  <tr>
                    <th>PRODUCT</th>
                    <th>REFERENCE</th>
                    <th>STORAGE LOCATION</th>
                    <th>CATEGORY</th>
                    <th>QUANTITY</th>
                    <th>PRICE</th>
                    <th className="actions-heading">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={7}><div className="table-state"><span className="spinner" />Loading products...</div></td></tr>
                  ) : products.length === 0 ? (
                    <tr><td colSpan={7}>
                      <div className="empty-state">
                        <h3>{search ? "No matching products" : "No products here yet"}</h3>
                        <p>{search ? "Try another product name, reference or search term." : "Add your first product or choose another stock location."}</p>
                        {!search && <button type="button" className="button button-primary button-small" onClick={startCreate}>＋ Add product</button>}
                      </div>
                    </td></tr>
                  ) : products.map((product) => {
                    const src = imageUrl(product.image);
                    return (
                      <tr key={product.id}>
                        <td>
                          <div className="product-identity">
                            {src && <img className="product-thumbnail" src={src} alt="" />}
                            <div className="product-name-cell"><strong>{localized(product, "name", lang)}</strong><span>{localized(product, "summary", lang) || localized(product, "description", lang) || "No description added"}</span></div>
                          </div>
                        </td>
                        <td><span className="reference-code">{product.reference}</span></td>
                        <td>
                          <div className="location-cell"><strong>{localized(product, "block_name", lang) || "—"}</strong><span>{localized(product, "subblock_name", lang) || "No subblock"}{product.coordinate ? ` · Shelf ${product.coordinate}` : ""}</span></div>
                        </td>
                        <td>
                          {product.category_name || product.subcategory_name ? (
                            <div className="category-cell">
                              <span className="category-badge">{localized(product, "category_name", lang) || localized(product, "subcategory_name", lang)}</span>
                              {product.subcategory_name && product.category_name && <small>{localized(product, "subcategory_name", lang)}</small>}
                            </div>
                          ) : <span className="category-badge category-badge-empty">Uncategorised</span>}
                        </td>
                        <td>
                          <span className={`quantity-badge ${product.quantity === 0 ? "quantity-empty" : product.quantity <= 5 ? "quantity-low" : "quantity-good"}`}>
                            <i />{product.quantity} <small>{product.quantity === 1 ? "unit" : "units"}</small>
                          </span>
                        </td>
                        <td><span className="price-value">{formatPrice(product.price)}</span></td>
                        <td>
                          <div className="row-actions">
                            <button className="row-action" type="button" onClick={() => openAdjust(product)} aria-label={`Adjust stock for ${localized(product, "name", lang)}`} title="Adjust stock quantity">±</button>
                            <button className="row-action" type="button" onClick={() => startEdit(product)} aria-label={`Edit ${localized(product, "name", lang)}`} title="Edit product">✎</button>
                            <button className="row-action row-action-danger" type="button" onClick={() => void deleteProduct(product)} aria-label={`Delete ${localized(product, "name", lang)}`} title="Delete product">⌫</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="table-footer">
              <span>Showing <strong>{products.length}</strong> of <strong>{totalProducts}</strong> products</span>
              {nextPage && <button className="button button-secondary button-small" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading..." : "Load more products"} <span>↓</span></button>}
            </div>
          </section>

        </div>
      </main>

      <ProductFormModal
        open={modalOpen}
        product={editingProduct}
        blocks={blocks}
        subblocks={subblocks}
        categories={categories}
        saving={saving}
        onClose={() => { if (!saving) setModalOpen(false); }}
        onSave={saveProduct}
        onRefresh={loadDirectory}
      />

      {adjustProduct && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !adjustSaving) setAdjustProduct(null); }}>
        <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="adjust-stock-title" style={{ maxWidth: 520 }}>
          <div className="modal-header">
            <div>
              <p className="eyebrow">QUICK STOCK FIX</p>
              <h2 id="adjust-stock-title">Adjust stock quantity</h2>
              <p className="modal-subtitle">{localized(adjustProduct, "name", lang)} · {adjustProduct.reference}</p>
            </div>
            <button className="icon-button modal-close" type="button" onClick={() => setAdjustProduct(null)} disabled={adjustSaving} aria-label="Close">×</button>
          </div>
          <form className="modal-form" onSubmit={saveAdjust}>
            <div className="form-grid">
              <label className="field">
                <span>Current quantity</span>
                <input value={String(adjustProduct.quantity)} disabled readOnly />
              </label>
              <label className="field">
                <span>New quantity</span>
                <input type="number" min={0} step={1} value={adjustQty} onChange={(e) => setAdjustQty(e.target.value)} required />
              </label>
              <label className="field field-span-2">
                <span>Reason / note <small>(optional)</small></span>
                <input value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} placeholder="e.g. Damaged item, inventory count correction..." maxLength={255} />
              </label>
            </div>
            <p className="field-hint" style={{ marginTop: 10 }}>This creates a stock adjustment record (quick fix). Normal stock changes should still come from purchases/sales.</p>
            {adjustError && <p className="form-error" role="alert">{adjustError}</p>}
            <div className="modal-footer">
              <button type="button" className="button button-secondary" onClick={() => setAdjustProduct(null)} disabled={adjustSaving}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={adjustSaving}>{adjustSaving ? "Saving..." : "Save quantity"}</button>
            </div>
          </form>
        </section>
      </div>}
    </div>
  );
}

export default function App() {
  const { lang, setLanguage } = useI18n();
  const [access, setAccess] = useState<"loading" | "staff" | "denied">("loading");
  useEffect(() => {
    let active = true;
    void getAccount().then(account => { if (active) setAccess(account.is_staff ? "staff" : "denied"); })
      .catch(() => { if (active) setAccess("denied"); });
    return () => { active = false; };
  }, []);
  return <div className="lm-workspace-shell" id="top">
    <SiteHeader current="stock" lang={lang} onLanguage={setLanguage} staff={access === "staff"} />
    <div id="main-content">{access === "staff" ? <StockWorkspace /> : <section className="lm-page-intro" data-no-translate>
      <h1>{lang === "ar" ? "المخزون" : "Stock"}</h1>
      <p>{translate(access === "loading" ? "Loading your workspace…" : "This workspace is available to staff members.", lang)}</p>
      {access === "denied" && <a className="button button-primary" href="/courses/?signin=1">{translate("Sign in", lang)}</a>}
    </section>}</div>
    <SiteFooter lang={lang} />
  </div>;
}
