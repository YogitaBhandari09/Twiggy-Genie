import type { CartState, EvalProfile, OrderState, SSEEvent } from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

export async function fetchEvalToken(profile: EvalProfile): Promise<string> {
  const res = await fetch(`${API_BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    throw new Error(`Failed to create eval token (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { token: string };
  return data.token;
}

export async function fetchGreeting(token: string): Promise<string> {
  const res = await fetch(`${API_BASE}/api/chat/greeting`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return "Hey! What would you like to eat today?";
  const data = (await res.json()) as { greeting: string };
  return data.greeting;
}

export async function fetchCart(token: string): Promise<CartState> {
  const res = await fetch(`${API_BASE}/api/cart`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { items: [], total: 0 };
  return (await res.json()) as CartState;
}

export async function fetchOrder(token: string, orderId: string): Promise<OrderState | null> {
  const res = await fetch(`${API_BASE}/api/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as OrderState;
}

/**
 * Streams POST /api/chat Server-Sent Events using fetch + ReadableStream
 * (native EventSource only supports GET requests).
 */
export async function streamChat(
  token: string,
  message: string,
  sessionId: string,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message, session_id: sessionId }),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "Request failed");
    throw new Error(`Chat API error (${res.status}): ${errText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;
        try {
          onEvent(JSON.parse(jsonStr) as SSEEvent);
        } catch {
          // Ignore malformed keepalive chunks
        }
      }
    }
  }
}