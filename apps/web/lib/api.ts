import "server-only";
import { config } from "./config";

// The web server's only way to talk to the Twiggy API. Runs on the server, so the API's tokens and
// URL never reach the browser, and the browser never needs CORS.

export type ApiResult = { ok: true; status: number; data: unknown } | { ok: false; status: number; error: ApiError };
export type ApiError = { error: string; message: string; issues?: Array<{ path: string; message: string }> };

export async function apiFetch(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${config().API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store", // per-user data: never cache
    });
  } catch {
    return { ok: false, status: 503, error: { error: "api_unreachable", message: "The Twiggy API is not reachable. Is it running?" } };
  }

  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data };
  const error = isApiError(data) ? data : { error: "http_error", message: `The API answered ${res.status}` };
  return { ok: false, status: res.status, error };
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === "object" && value !== null && "error" in value && "message" in value;
}
