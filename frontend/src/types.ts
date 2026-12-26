export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export interface EvalProfile {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}

export interface ToolTraceItem {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: "running" | "ok" | "error";
  latencyMs?: number;
  result?: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  traces: ToolTraceItem[];
  isError?: boolean;
  totalLatencyMs?: number;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: string;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface CartState {
  restaurant_id?: string | null;
  restaurant_name?: string | null;
  items: CartItem[];
  subtotal?: number;
  delivery_fee?: number;
  taxes?: number;
  total: number;
  eta_minutes?: number | null;
}

export interface OrderState {
  id: string;
  restaurant_id?: string;
  status: string;
  total: number;
  eta_minutes?: number;
  events?: Array<{ status: string; note: string; created_at: string }>;
}

export type SSEEvent =
  | { type: "tool_call"; tool: string; args: Record<string, unknown> }
  | {
      type: "tool_result";
      tool: string;
      latency_ms: number;
      is_error: boolean;
      result: Record<string, unknown>;
    }
  | { type: "token"; text: string }
  | { type: "cart_updated"; cart: CartState }
  | { type: "order_updated"; order: OrderState }
  | {
      type: "done";
      session_id: string;
      message: string;
      tool_calls_count: number;
      total_latency_ms: number;
    }
  | { type: "error"; message: string };