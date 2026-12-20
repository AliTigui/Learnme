import type { ApiPage } from "../types/formations";

const API_ROOT = (import.meta.env.VITE_FORMATIONS_API_ROOT || "/courses/api").replace(/\/$/, "");
const TOKEN_URL = import.meta.env.VITE_TOKEN_URL || "/api/token/";
const REFRESH_URL = import.meta.env.VITE_REFRESH_TOKEN_URL || "/api/token/refresh/";

function readCookie(name: string): string | null {
  const part = document.cookie.split(";").map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : null;
}

function accessToken(): string | null {
  return localStorage.getItem("access") || localStorage.getItem("access_token");
}

function messageFrom(data: unknown, fallback: string): string {
  if (typeof data === "string" && data.trim()) return data;
  if (data && typeof data === "object") {
    const messages = Object.entries(data as Record<string, unknown>).flatMap(([key, value]) => {
      const values = Array.isArray(value) ? value : [value];
      return values.map((item) => {
        const message = typeof item === "string" ? item : JSON.stringify(item);
        return key === "detail" || key === "non_field_errors" ? message : `${key}: ${message}`;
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

  const token = accessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readCookie("csrftoken");
    if (csrf) headers.set("X-CSRFToken", csrf);
  }

  const send = () => fetch(url, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
  });

  let response = await send();
  const refreshToken = localStorage.getItem("refresh");
  if (response.status === 401 && refreshToken && url !== TOKEN_URL && url !== REFRESH_URL) {
    try {
      const refreshed = await fetch(REFRESH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ refresh: refreshToken }),
      });
      if (refreshed.ok) {
        const tokenData = await refreshed.json() as { access?: string; refresh?: string };
        if (tokenData.access) {
          localStorage.setItem("access", tokenData.access);
          if (tokenData.refresh) localStorage.setItem("refresh", tokenData.refresh);
          headers.set("Authorization", `Bearer ${tokenData.access}`);
          response = await send();
        }
      } else {
        localStorage.removeItem("access");
        localStorage.removeItem("refresh");
      }
    } catch {
      // Keep the original API error if token refresh itself is unavailable.
    }
  }

  const raw = await response.text();
  let data: unknown = null;
  if (raw) {
    try { data = JSON.parse(raw); } catch { data = raw; }
  }

  if (!response.ok) {
    const fallback = response.status === 401 || response.status === 403
      ? "You are not authorized to perform this action. Please sign in and try again."
      : `Request failed (${response.status}).`;
    throw new Error(messageFrom(data, fallback));
  }

  return data as T;
}

function normalizePage<T>(data: unknown): ApiPage<T> {
  if (Array.isArray(data)) return { items: data as T[], count: data.length, next: null, previous: null };
  if (data && typeof data === "object" && Array.isArray((data as { results?: unknown }).results)) {
    const page = data as { results: T[]; count?: number; next?: string | null; previous?: string | null };
    return { items: page.results, count: page.count ?? page.results.length, next: page.next ?? null, previous: page.previous ?? null };
  }
  return { items: [], count: 0, next: null, previous: null };
}

function withQuery(path: string, params?: Record<string, string | number | undefined | null>): string {
  if (!params) return `${API_ROOT}${path}`;
  const url = new URL(`${API_ROOT}${path}`, window.location.origin);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).length) url.searchParams.set(key, String(value));
  });
  return /^https?:\/\//i.test(API_ROOT) ? url.toString() : url.pathname + url.search;
}

export const api = {
  root: API_ROOT,
  async get<T>(path: string, params?: Record<string, string | number | undefined | null>): Promise<T> {
    return request<T>(withQuery(path, params));
  },
  async list<T>(path: string, params?: Record<string, string | number | undefined | null>): Promise<T[]> {
    const firstUrl = withQuery(path, params);
    const first = normalizePage<T>(await request<unknown>(firstUrl));
    const items = [...first.items];
    let next = first.next;
    let pageGuard = 0;
    while (next && pageGuard < 30) {
      const page = normalizePage<T>(await request<unknown>(next));
      items.push(...page.items);
      next = page.next;
      pageGuard += 1;
    }
    return items;
  },
  getAbsolute<T>(path: string): Promise<T> {
    return request<T>(path);
  },
  postAbsolute<T>(path: string, body: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    return request<T>(path, {
      method: "POST",
      body: isForm ? body : JSON.stringify(body),
      headers: isForm ? undefined : { "Content-Type": "application/json" },
    });
  },
  patchAbsolute<T>(path: string, body: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    return request<T>(path, {
      method: "PATCH",
      body: isForm ? body : JSON.stringify(body),
      headers: isForm ? undefined : { "Content-Type": "application/json" },
    });
  },
  deleteAbsolute(path: string): Promise<void> {
    return request<void>(path, { method: "DELETE" });
  },
  post<T>(path: string, body: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    return request<T>(`${API_ROOT}${path}`, {
      method: "POST",
      body: isForm ? body : JSON.stringify(body),
      headers: isForm ? undefined : { "Content-Type": "application/json" },
    });
  },
  patch<T>(path: string, body: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    return request<T>(`${API_ROOT}${path}`, {
      method: "PATCH",
      body: isForm ? body : JSON.stringify(body),
      headers: isForm ? undefined : { "Content-Type": "application/json" },
    });
  },
  delete(path: string): Promise<void> {
    return request<void>(`${API_ROOT}${path}`, { method: "DELETE" });
  },
  async login(username: string, password: string): Promise<void> {
    const response = await request<{ access?: string; refresh?: string }>(TOKEN_URL, {
      method: "POST",
      body: JSON.stringify({ username, password }),
      headers: { "Content-Type": "application/json" },
    });
    if (!response.access) throw new Error("The token endpoint did not return an access token. Check VITE_TOKEN_URL.");
    localStorage.setItem("access", response.access);
    if (response.refresh) localStorage.setItem("refresh", response.refresh);
    await connectSession();
  },
  logout(): void {
    localStorage.removeItem("access");
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh");
  },
};

export function mediaUrl(value: string | null | undefined): string {
  if (!value) return "";
  if (/^(https?:)?\/\//i.test(value) || value.startsWith("data:")) return value;
  return value.startsWith("/") ? value : `/${value}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
import { connectSession } from "../../../shared/account";
