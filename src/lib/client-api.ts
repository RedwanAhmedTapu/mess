export class ClientApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

interface Envelope<T> {
  success: boolean;
  message: string;
  data?: T;
  error?: { code: string; details?: unknown };
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ClientApiError("Network error. Check your connection and try again.", 0, "NETWORK");
  }
  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    /* non-json */
  }
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth")) {
    window.location.href = "/login?expired=1";
  }
  if (!res.ok || !json?.success) {
    const details = json?.error?.details;
    const first = Array.isArray(details) && details[0] ? `: ${(details[0] as { message?: string }).message ?? ""}` : "";
    throw new ClientApiError((json?.message ?? "Request failed") + first, res.status, json?.error?.code, details);
  }
  return json.data as T;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
