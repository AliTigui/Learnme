import type { ApiPage } from "../types/stock";

const API_ROOT = (import.meta.env.VITE_STOCK_API_ROOT || "/stock/api").replace(/\/$/, "");

function getCookie(name: string): string | null {
  const cookie = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null;
}

function getErrorMessage(data: unknown, fallback: string): string {
  if (typeof data === "string" && data.trim()) return data;
  if (data && typeof data === "object") {
    const entries = Object.entries(data as Record<string, unknown>);
    const messages = entries.flatMap(([field, value]) => {
      const values = Array.isArray(value) ? value : [value];
      return values.map((message) => {
        const text = typeof message === "string" ? message : JSON.stringify(message);
        return field === "detail" || field === "non_field_errors" ? text : `${field}: ${text}`;
      });
    });
    if (messages.length) return messages.join("\n");
  }
  return fallback;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");

  if (method !== "GET" && method !== "HEAD") {
    const csrfToken = getCookie("csrftoken");
    if (csrfToken) headers.set("X-CSRFToken", csrfToken);
  }

  const response = await fetch(url, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
  });

  const raw = await response.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        getErrorMessage(data, "You are not authorized. Sign in and try again.")
      );
    }
    throw new Error(getErrorMessage(data, `Request failed (${response.status}).`));
  }

  return data as T;
}

function normalizePage<T>(data: unknown): ApiPage<T> {
  if (Array.isArray(data)) {
    return { items: data as T[], count: data.length, next: null, previous: null };
  }

  if (data && typeof data === "object" && Array.isArray((data as { results?: unknown }).results)) {
    const page = data as { results: T[]; count?: number; next?: string | null; previous?: string | null };
    return {
      items: page.results,
      count: page.count ?? page.results.length,
      next: page.next ?? null,
      previous: page.previous ?? null,
    };
  }

  return { items: [], count: 0, next: null, previous: null };
}

export const stockApi = {
  async getAll<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = `${API_ROOT}${path}`;
    while (next) {
      const page: ApiPage<T> = normalizePage<T>(await request<unknown>(next));
      items.push(...page.items);
      next = page.next;
    }
    return items;
  },
  saveLocation<T>(path: string, data: Record<string, unknown>, id?: number): Promise<T> {
    return request<T>(`${API_ROOT}/${path}/${id ? `${id}/` : ""}`, {
      method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
  },
  deleteLocation(path: string, id: number) {
    return request(`${API_ROOT}/${path}/${id}/`, { method: "DELETE" });
  },
  saveCategory<T>(data: Record<string, unknown>, id?: number): Promise<T> {
    return request<T>(`${API_ROOT}/product-categories/${id ? `${id}/` : ""}`, {
      method: id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  },
  saveSubblock<T>(data: Record<string, unknown>, id?: number): Promise<T> {
    return this.saveLocation<T>("subblocks", data, id);
  },
  saveBlock<T>(data: Record<string, unknown>, id?: number): Promise<T> {
    return this.saveLocation<T>("blocks", data, id);
  },
  deleteCategory(id: number) {
    return request(`${API_ROOT}/product-categories/${id}/`, { method: "DELETE" });
  },
  async getList<T>(path: string, signal?: AbortSignal): Promise<ApiPage<T>> {
    const data = await request<unknown>(`${API_ROOT}${path}`, { signal });
    return normalizePage<T>(data);
  },

  async getPage<T>(url: string): Promise<ApiPage<T>> {
    return normalizePage<T>(await request<unknown>(url));
  },

  createProduct(formData: FormData) {
    return request(`${API_ROOT}/products/`, { method: "POST", body: formData });
  },

  updateProduct(id: number, formData: FormData) {
    return request(`${API_ROOT}/products/${id}/`, { method: "PATCH", body: formData });
  },

  deleteProduct(id: number) {
    return request(`${API_ROOT}/products/${id}/`, { method: "DELETE" });
  },

  createStockUpdate(data: { product_id: number; action_type: "IN" | "OUT" | "ADJUSTMENT"; quantity: number; note?: string }) {
    return request(`${API_ROOT}/stock-updates/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  },
};

export function imageUrl(image: string | null): string | null {
  if (!image) return null;
  if (/^(https?:)?\/\//i.test(image) || image.startsWith("data:")) return image;
  return image.startsWith("/") ? image : `/${image}`;
}
