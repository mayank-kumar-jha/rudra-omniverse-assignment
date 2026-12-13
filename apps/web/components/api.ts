export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: "POST" | "PATCH"; data?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { method, data, signal } = options;
  const response = await fetch("/api" + path, {
    method, signal, cache: "no-store",
    ...(method ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data ?? {}) } : {}),
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json();
  if (!response.ok) {
    const detail = payload.details?.[0];
    throw new ApiError(response.status, detail ? [detail.field, detail.message].filter(Boolean).join(" · ") : payload.error);
  }
  return payload as T;
}

export const explain = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";
