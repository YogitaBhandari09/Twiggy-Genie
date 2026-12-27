import type {
  CartState,
  EvalProfile,
  GroupCartState,
  GreetingResponse,
  OrderState,
  RecommendedDish,
  SSEEvent,
} from "./types";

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

export async function fetchGreeting(token: string): Promise<GreetingResponse> {
  const res = await fetch(`${API_BASE}/api/chat/greeting`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { meal_window: "", weather: null, greeting: "Hey! What would you like to eat today?" };
  return (await res.json()) as GreetingResponse;
}

export async function fetchRestaurants(token: string, city?: string): Promise<Array<{ id: string; name: string; is_open: boolean }>> {
  const res = await fetch(`${API_BASE}/api/restaurants${city ? `?city=${encodeURIComponent(city)}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  return (await res.json()) as Array<{ id: string; name: string; is_open: boolean }>;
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

/** ---------- Group Ordering API ---------- */

export async function createGroup(token: string, restaurantId: string): Promise<{
  group_id: string;
  restaurant_id: string;
  share_path: string;
  expires_at: string;
  status: string;
}> {
  const res = await fetch(`${API_BASE}/api/group/create`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ restaurant_id: restaurantId }),
  });
  if (!res.ok) throw new Error(`Create group failed (HTTP ${res.status})`);
  return (await res.json()) as {
    group_id: string;
    restaurant_id: string;
    share_path: string;
    expires_at: string;
    status: string;
  };
}

export async function joinGroup(token: string, groupId: string): Promise<{
  status: string;
  group_id: string;
  share_path: string;
}> {
  const res = await fetch(`${API_BASE}/api/group/join`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ group_id: groupId }),
  });
  if (!res.ok) throw new Error(`Join group failed (HTTP ${res.status})`);
  return (await res.json()) as { status: string; group_id: string; share_path: string };
}

export async function addGroupItem(token: string, groupId: string, dishId: string, quantity: number): Promise<void> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/items`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ dish_id: dishId, quantity }),
  });
  if (!res.ok) throw new Error(`Add group item failed (HTTP ${res.status})`);
}

export async function removeGroupItem(token: string, groupId: string, dishId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/items/${dishId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Remove group item failed (HTTP ${res.status})`);
}

export async function leaveGroup(token: string, groupId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/leave`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Leave group failed (HTTP ${res.status})`);
}

export async function getGroupCart(token: string, groupId: string): Promise<GroupCartState> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/cart`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Get group cart failed (HTTP ${res.status})`);
  return (await res.json()) as GroupCartState;
}

export async function previewGroupOrder(token: string, groupId: string): Promise<{
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{ dish_id: string; name: string; user_id: string; quantity: number; unit_price: number; line_total: number }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
  high_value_confirmed: boolean;
  expires_at: string;
}> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/preview`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Preview group order failed (HTTP ${res.status})`);
  return (await res.json()) as any;
}

export async function placeGroupOrder(token: string, groupId: string, confirmationId: string): Promise<any> {
  const res = await fetch(`${API_BASE}/api/group/${groupId}/place`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ confirmation_id: confirmationId }),
  });
  if (!res.ok) throw new Error(`Place group order failed (HTTP ${res.status})`);
  return await res.json();
}

export async function fetchRecommendations(token: string): Promise<RecommendedDish[]> {
  const res = await fetch(`${API_BASE}/api/recommendations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  return (await res.json()) as RecommendedDish[];
}