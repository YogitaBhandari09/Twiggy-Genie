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
  showConfirmButtons?: boolean;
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

// ---------- Phase 7 Extras ----------

export interface OrderItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
}

export interface OrderHistoryItem {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  placed_at: string;
  cancelled_at: string | null;
  items: OrderItem[];
}

export interface ReorderResult {
  cart: CartState;
  added: string[];
  skipped: Array<{ dish_id: string; name: string; reason: string }>;
}

export interface FavoriteItem {
  id: string;
  kind: "restaurant" | "dish" | string;
  target_id: string;
  name: string;
  subtitle?: string | null;
  is_open?: boolean | null;
}

export interface RecFilters {
  cuisine?: string;
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  max_spice?: number;
  veg_only?: boolean;
  q?: string;
}

export type ToastKind = "info" | "success" | "error";

// ---------- Group Ordering Types ----------

export interface GroupParticipantInfo {
  user_id: string;
  display_name: string;
  joined_at: string;
  items: GroupCartItemInfo[];
  subtotal: number;
}

export interface GroupCartItemInfo {
  dish_id: string;
  name: string;
  veg_type: string;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  added_by_user_id: string;
}

export interface GroupCartState {
  group_id: string;
  restaurant_id: string;
  restaurant_name: string | null;
  status: string;
  is_owner: boolean;
  owner_id: string;
  participants: GroupParticipantInfo[];
  item_groups: GroupParticipantInfo[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  expires_at: string;
}

export interface WeatherContext {
  city: string;
  condition: string;
  description: string;
  temperature_c: number;
  humidity: number;
  hint: string;
}

export interface GreetingResponse {
  meal_window: string;
  weather: WeatherContext | null;
  greeting: string;
}

export interface RecommendedDish {
  dish_id: string;
  name: string;
  restaurant_id?: string;
  restaurant_name: string;
  cuisine?: string;
  price: number;
  rating: number;
  spice_level?: number;
  veg_type?: string;
  jain_friendly?: boolean;
  allergens?: string[];
  eta_minutes?: number;
  order_count?: number;
  last_quantity?: number;
}