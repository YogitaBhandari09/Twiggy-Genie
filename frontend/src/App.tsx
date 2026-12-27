import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addCartItem,
  addFavorite,
  deleteCartItem,
  fetchCart,
  fetchEvalToken,
  fetchFavorites,
  fetchGreeting,
  fetchOrder,
  fetchRecommendations,
  fetchRestaurants,
  removeFavorite,
  streamChat,
  updateCartItem,
} from "./api";
import { CartSidebar } from "./components/CartSidebar";
import { DishCard } from "./components/DishCard";
import { GroupPanel } from "./components/GroupPanel";
import { OrderHistoryPanel } from "./components/OrderHistoryPanel";
import { ProfileBar } from "./components/ProfileBar";
import { ToolTrace } from "./components/ToolTrace";
import VoiceControl from "./components/VoiceControl";
import type { VoiceRef } from "./components/VoiceControl";
import {
  LANGUAGE_TO_VOICE,
  naturalGreeting,
  scrubInternalIdentity,
  type LanguagePreference,
} from "./greeting";
import { toSpokenSummary } from "./voiceSummary";
import type {
  CartState,
  ChatMessage,
  EvalProfile,
  FavoriteItem,
  GreetingResponse,
  OrderState,
  RecFilters,
  RecommendedDish,
  ToastKind,
  ToolTraceItem,
} from "./types";

const DEFAULT_PROFILE: EvalProfile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

const STARTER_PROMPTS = [
  "Find lunch under ₹300",
  "Something spicy",
  "Best veg nearby",
  "Jain-friendly options",
  "Suitable for today's weather",
  "Order my usual",
];

type SidebarTab = "cart" | "group" | "tracking" | "orders";

const SIDEBAR_TABS: Array<{ id: SidebarTab; label: string }> = [
  { id: "cart", label: "Cart" },
  { id: "group", label: "Group" },
  { id: "tracking", label: "Track" },
  { id: "orders", label: "Orders" },
];

/** Round-robin across restaurants (preferring unseen cuisines) so the default
 *  unfiltered row never shows several identical Chinese cards side by side. */
function diversifyRecommendations(recs: RecommendedDish[]): RecommendedDish[] {
  if (recs.length <= 1) return recs;
  const byRestaurant = new Map<string, RecommendedDish[]>();
  for (const d of recs) {
    const key = d.restaurant_name || d.restaurant_id || d.dish_id;
    const list = byRestaurant.get(key) ?? [];
    list.push(d);
    byRestaurant.set(key, list);
  }
  const pools = [...byRestaurant.values()];
  const chosen: RecommendedDish[] = [];
  const used = new Set<string>();
  const seenCuisines = new Set<string>();

  while (chosen.length < recs.length) {
    let addedThisRound = false;
    for (const pool of pools) {
      if (chosen.length >= recs.length) break;
      const first = pool.find((d) => !used.has(d.dish_id));
      if (!first) continue;
      const pick =
        pool.find(
          (d) =>
            !used.has(d.dish_id) &&
            !seenCuisines.has((d.cuisine || "").toLowerCase())
        ) ?? first;
      used.add(pick.dish_id);
      chosen.push(pick);
      seenCuisines.add((pick.cuisine || "").toLowerCase());
      addedThisRound = true;
    }
    if (!addedThisRound) break;
  }
  return chosen;
}

/** Insert safe visual breaks in replies where the model ran list items or a
 *  trailing follow-up question together on one line (also fixes cached replies). */
function normalizeMessageText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/([^\s\n])[ \t]+(?=\d{1,2}\.\s+[A-Za-z*])/g, "$1\n")
    .replace(
      /([^\s\n])[ \t]+((?:Would you like|Would you also like|Kya main|Kya aap|Shall I|Do you want|Want me to)\b)/gi,
      "$1\n$2"
    );
}

type MessageBlock =
  | { kind: "text"; lines: string[] }
  | { kind: "list"; items: Array<{ marker: string; text: string }> };

function parseMessageBlocks(text: string): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  let current: MessageBlock | null = null;
  for (const raw of normalizeMessageText(text).split("\n")) {
    const line = raw.trim();
    if (!line) {
      current = null; // blank line = clean vertical paragraph gap
      continue;
    }
    const listMatch = line.match(/^(\d{1,2}[.)]|[-*•])\s+(.*)$/);
    if (listMatch) {
      if (current?.kind === "list") {
        current.items.push({ marker: listMatch[1], text: listMatch[2] });
      } else {
        current = { kind: "list", items: [{ marker: listMatch[1], text: listMatch[2] }] };
        blocks.push(current);
      }
    } else if (current?.kind === "text") {
      current.lines.push(line);
    } else {
      current = { kind: "text", lines: [line] };
      blocks.push(current);
    }
  }
  return blocks;
}

/** Renders assistant markdown with safe React elements only (no innerHTML). */
function SimpleMarkdown({ text }: { text: string }) {
  const renderInline = (line: string) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
        <strong key={idx} className="font-semibold text-stone-900">
          {part.slice(2, -2)}
        </strong>
      ) : (
        <span key={idx}>{part}</span>
      )
    );

  const blocks = parseMessageBlocks(text);
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {blocks.map((block, i) =>
        block.kind === "list" ? (
          <ul key={i} className="space-y-1.5">
            {block.items.map((item, j) => {
              const bullet = /^[-*•]$/.test(item.marker);
              return (
                <li key={j} className="chat-list-row">
                  <span className="mt-0.5 min-w-[1.1rem] shrink-0 text-xs font-semibold text-orange-600">
                    {bullet ? "•" : item.marker}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{renderInline(item.text)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-line break-words">
            {renderInline(block.lines.join("\n"))}
          </p>
        )
      )}
    </div>
  );
}

export default function App() {
  const [profile, setProfile] = useState<EvalProfile>(DEFAULT_PROFILE);
  const [token, setToken] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>(() => `web_${Date.now()}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [initializing, setInitializing] = useState(true);
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartState>({ items: [], total: 0 });
  const [order, setOrder] = useState<OrderState | null>(null);
  const [groupIdFromUrl, setGroupIdFromUrl] = useState<string | null>(null);
  const [greeting, setGreeting] = useState<GreetingResponse | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendedDish[]>([]);
  const [recsLoaded, setRecsLoaded] = useState(false);
  const [recsLoading, setRecsLoading] = useState(false);
  const [recsCollapsed, setRecsCollapsed] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [openRestaurants, setOpenRestaurants] = useState<Array<{ id: string; name: string; is_open: boolean }>>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("cart");
  const [cartBusy, setCartBusy] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [toast, setToast] = useState<{ id: number; message: string; kind: ToastKind } | null>(null);

  // Advanced discovery filters
  const [cuisineFilter, setCuisineFilter] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [maxSpice, setMaxSpice] = useState("");
  const [minRating, setMinRating] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [vegOnly, setVegOnly] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<VoiceRef | null>(null);
  const toastTimer = useRef<number | null>(null);
  const lastOrderStatusRef = useRef<{ id: string; status: string } | null>(null);
  const lastSpokenMessageIdRef = useRef<string | null>(null);
  const [language, setLanguage] = useState<LanguagePreference>("English");
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(true);
  const voiceLang = LANGUAGE_TO_VOICE[language];

  const showToast = useCallback((message: string, kind: ToastKind = "info") => {
    setToast({ id: Date.now(), message, kind });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const initSession = async (nextProfile: EvalProfile) => {
    voiceRef.current?.cancelPending();
    voiceRef.current?.stop();
    setInitializing(true);
    setMessages([]);
    setCart({ items: [], total: 0 });
    setOrder(null);
    setGreeting(null);
    setFavorites([]);
    setRecsLoaded(false);
    setRecommendations([]);
    lastOrderStatusRef.current = null;
    lastSpokenMessageIdRef.current = null;
    const newSession = `web_${Date.now()}`;
    setSessionId(newSession);

    try {
      const freshToken = await fetchEvalToken(nextProfile);
      setToken(freshToken);
      setProfile(nextProfile);
      const g = await fetchGreeting(freshToken);
      setGreeting(g);
      setMessages([
        {
          id: "greeting",
          role: "assistant",
          text: naturalGreeting(g, language),
          traces: [],
        },
      ]);
    } catch (err) {
      setMessages([
        {
          id: "init-err",
          role: "assistant",
          text: `Could not connect to backend — make sure uvicorn is running. (${err instanceof Error ? err.message : String(err)})`,
          traces: [],
          isError: true,
        },
      ]);
    } finally {
      setInitializing(false);
    }
  };

  useEffect(() => {
    void initSession(DEFAULT_PROFILE);
  }, []);

  // Read ?group= URL param on load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const g = params.get("group");
    if (g) setGroupIdFromUrl(g);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Keyboard shortcut: "/" focuses chat input when not inside an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target as HTMLElement).closest("input, textarea, select")) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const recFilters = useMemo<RecFilters>(
    () => ({
      cuisine: cuisineFilter.trim() || undefined,
      max_price: maxPrice ? Number(maxPrice) : undefined,
      max_spice: maxSpice !== "" ? Number(maxSpice) : undefined,
      min_rating: minRating !== "" ? Number(minRating) : undefined,
      max_eta: maxEta !== "" ? Number(maxEta) : undefined,
      veg_only: vegOnly || undefined,
    }),
    [cuisineFilter, maxPrice, maxSpice, minRating, maxEta, vegOnly]
  );

  // Load filtered recommendations whenever token or filters change
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setRecsLoading(true);
    fetchRecommendations(token, recFilters)
      .then((recs) => {
        if (!cancelled) setRecommendations(recs);
      })
      .catch(() => {
        if (!cancelled) setRecommendations([]);
      })
      .finally(() => {
        if (!cancelled) {
          setRecsLoading(false);
          setRecsLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, recFilters]);

  // Load favorites for the active user
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchFavorites(token)
      .then((favs) => {
        if (!cancelled) setFavorites(favs);
      })
      .catch(() => {
        /* non-fatal */
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Load open restaurants in the active city for the group-order picker
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchRestaurants(token, profile.city)
      .then((rests) => {
        if (!cancelled) setOpenRestaurants(rests.filter((r) => r.is_open));
      })
      .catch(() => {
        if (!cancelled) setOpenRestaurants([]);
      });
    return () => {
      cancelled = true;
    };
  }, [token, profile.city]);

  // Poll active order status so the live tracker updates through the simulator stages
  const activeOrderId = order?.id;
  const activeOrderStatus = order?.status;
  useEffect(() => {
    if (!token || !activeOrderId || ["DELIVERED", "CANCELLED"].includes(activeOrderStatus ?? "")) return;
    const timer = setInterval(async () => {
      const latest = await fetchOrder(token, activeOrderId);
      if (latest) setOrder(latest);
    }, 4000);
    return () => clearInterval(timer);
  }, [token, activeOrderId, activeOrderStatus]);

  // Toast on order status transitions + refresh order history
  useEffect(() => {
    if (!order) return;
    const prev = lastOrderStatusRef.current;
    if (!prev || prev.id !== order.id) {
      lastOrderStatusRef.current = { id: order.id, status: order.status };
      setHistoryVersion((v) => v + 1);
      return;
    }
    if (prev.status !== order.status) {
      lastOrderStatusRef.current = { id: order.id, status: order.status };
      const latestEvent = order.events && order.events.length > 0 ? order.events[order.events.length - 1] : null;
      const note = latestEvent?.note ? ` - ${latestEvent.note}` : "";
      showToast(
        `Order ${order.status.replace(/_/g, " ")}${note}`,
        order.status === "CANCELLED" ? "error" : "success"
      );
      setHistoryVersion((v) => v + 1);
    }
  }, [order, showToast]);

  const toggleFavorite = async (kind: "restaurant" | "dish", targetId: string) => {
    if (!token) return;
    const existing = favorites.find((f) => f.kind === kind && f.target_id === targetId);
    try {
      if (existing) {
        await removeFavorite(token, kind, targetId);
        setFavorites((prev) => prev.filter((f) => !(f.kind === kind && f.target_id === targetId)));
        showToast("Removed from favorites", "info");
      } else {
        const fav = await addFavorite(token, kind, targetId);
        setFavorites((prev) => [fav, ...prev.filter((f) => !(f.kind === kind && f.target_id === targetId))]);
        showToast("Saved to favorites", "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update favorites", "error");
    }
  };

  const sendMessage = async (rawText: string, initiatedByVoice = false) => {
    const text = rawText.trim();
    if (!text || !token || sending) return;

    // Never allow two spoken replies to overlap between turns.
    voiceRef.current?.stop();
    lastSpokenMessageIdRef.current = null;

    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now()}`;
    setInput("");
    setSending(true);

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text, traces: [] },
      { id: assistantMsgId, role: "assistant", text: "", traces: [] },
    ]);

    try {
      await streamChat(token, text, sessionId, (event) => {
        if (event.type === "tool_call") {
          const item: ToolTraceItem = {
            id: `${event.tool}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            tool: event.tool,
            args: event.args,
            status: "running",
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, traces: [...m.traces, item] } : m
            )
          );
        } else if (event.type === "tool_result") {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantMsgId) return m;
              const updated = [...m.traces];
              for (let i = updated.length - 1; i >= 0; i--) {
                if (updated[i].tool === event.tool && updated[i].status === "running") {
                  updated[i] = {
                    ...updated[i],
                    status: event.is_error ? "error" : "ok",
                    latencyMs: event.latency_ms,
                    result: event.result,
                  };
                  break;
                }
              }
              const showConfirmButtons =
                event.tool === "preview_order" && !event.is_error
                  ? true
                  : event.tool === "place_order"
                  ? false
                  : m.showConfirmButtons;
              return { ...m, traces: updated, showConfirmButtons };
            })
          );
        } else if (event.type === "token") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, text: m.text + event.text } : m
            )
          );
        } else if (event.type === "cart_updated") {
          setCart(event.cart);
        } else if (event.type === "order_updated") {
          setOrder(event.order);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, showConfirmButtons: false } : m
            )
          );
        } else if (event.type === "done") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: event.message || m.text, totalLatencyMs: event.total_latency_ms }
                : m
            )
          );
          void fetchCart(token).then(setCart);
          // Only voice-initiated turns speak, and only once the reply is complete.
          // lastSpokenMessageIdRef guards against StrictMode / re-render double-speaking.
          if (
            initiatedByVoice &&
            voiceOutputEnabled &&
            event.message &&
            voiceRef.current &&
            lastSpokenMessageIdRef.current !== assistantMsgId
          ) {
            lastSpokenMessageIdRef.current = assistantMsgId;
            const summary = toSpokenSummary(event.message);
            if (summary) voiceRef.current.speak(summary, voiceLang);
          }
        } else if (event.type === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: event.message, isError: true }
                : m
            )
          );
          showToast(event.message, "error");
        }
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: `Stream error: ${err instanceof Error ? err.message : String(err)}`,
                isError: true,
              }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleGroupPlaced = () => {
    setOrder(null);
    setGroupIdFromUrl(null);
    window.history.replaceState({}, document.title, window.location.pathname);
    setHistoryVersion((v) => v + 1);
  };

  const handleCartOrderPlaced = (placed: OrderState) => {
    setOrder(placed);
    setHistoryVersion((v) => v + 1);
    setSidebarTab("tracking");
    if (token) void fetchCart(token).then(setCart).catch(() => setCart({ items: [], total: 0 }));
    showToast("Order placed — tracking live status", "success");
  };

  const addDishToCart = async (dishId: string): Promise<boolean> => {
    if (!token) return false;
    try {
      const next = await addCartItem(token, dishId, 1);
      setCart(next);
      showToast("Added to cart", "success");
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add item", "error");
      return false;
    }
  };

  const handleQuantityChange = async (dishId: string, quantity: number) => {
    if (!token || cartBusy) return;
    setCartBusy(dishId);
    try {
      const next = await updateCartItem(token, dishId, quantity);
      setCart(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update quantity", "error");
    } finally {
      setCartBusy(null);
    }
  };

  const handleRemoveFromCart = async (dishId: string) => {
    if (!token || cartBusy) return;
    setCartBusy(dishId);
    try {
      const next = await deleteCartItem(token, dishId);
      setCart(next);
      showToast("Item removed from cart", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not remove item", "error");
    } finally {
      setCartBusy(null);
    }
  };

  const clearFilters = () => {
    setCuisineFilter("");
    setMaxPrice("");
    setMaxSpice("");
    setMinRating("");
    setMaxEta("");
    setVegOnly(false);
  };

  const hasActiveFilters =
    cuisineFilter.trim() !== "" ||
    maxPrice !== "" ||
    maxSpice !== "" ||
    minRating !== "" ||
    maxEta !== "" ||
    vegOnly;

  const favoriteDishIds = useMemo(
    () => new Set(favorites.filter((f) => f.kind === "dish").map((f) => f.target_id)),
    [favorites]
  );

  // Only interleave in the default unfiltered view; explicit filters keep the server order.
  const visibleRecommendations = useMemo(
    () => (hasActiveFilters ? recommendations : diversifyRecommendations(recommendations)),
    [hasActiveFilters, recommendations]
  );

  const tabClass = (tab: SidebarTab) =>
    `flex-1 py-2 text-[11px] font-medium transition border-b-2 ${
      sidebarTab === tab
        ? "border-orange-500 text-orange-700 bg-orange-50"
        : "border-transparent text-stone-500 hover:text-stone-700 hover:bg-stone-50"
    }`;

  const lastAssistantId = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && m.text && !m.isError)?.id;

  const toastClass =
    toast?.kind === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : toast?.kind === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : "border-stone-200 bg-white text-stone-800";

  return (
    <div className="flex min-h-screen flex-col mobile-no-overflow">
      {/* Header */}
      <header className="border-b border-stone-200 bg-white sticky top-0 z-20">
        <ProfileBar
          profile={profile}
          loading={initializing}
          onApply={initSession}
          weather={greeting?.weather ?? null}
          language={language}
          onLanguageChange={setLanguage}
          voiceOutputEnabled={voiceOutputEnabled}
          onToggleVoiceOutput={() => {
            setVoiceOutputEnabled((enabled) => !enabled);
            voiceRef.current?.stop();
          }}
        />
      </header>

      {/* In-app toast for order status / cart / favorites */}
      {toast && (
        <div
          className="fixed bottom-4 right-4 z-50 max-w-xs rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg"
          role="status"
          aria-live="polite"
        >
          <div className={`flex items-start gap-2 ${toastClass} rounded-xl`}>
            <span className="flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[11px] opacity-60 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              x
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-3 p-3 lg:h-[calc(100vh-64px)] lg:min-h-0 lg:flex-row lg:p-4">
        {/* Chat column: hero hierarchy above the fold */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-orange-200 bg-white shadow-md">
          <div className="h-1 w-full shrink-0 bg-gradient-to-r from-orange-500 via-amber-400 to-rose-400" />
          {/* Crisp chat header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-orange-100 bg-gradient-to-r from-orange-50/80 to-white px-4 py-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500 text-sm font-bold text-white shadow-sm">
                ✦
              </span>
              <div>
                <h2 className="text-sm font-bold leading-tight text-stone-900">Genie AI Assistant</h2>
                <p className="text-[11px] leading-tight text-stone-500">
                  Ask in English, Hinglish, or tap the mic
                </p>
              </div>
            </div>
            <span className="hidden rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-700 sm:inline-flex">
              MCP-powered
            </span>
          </div>

          {/* Recommended for you — one compact horizontal row */}
          <div className="shrink-0 border-b border-orange-100 bg-stone-50/60 px-4 pt-2 pb-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-stone-900 flex items-center gap-1.5">
                <span className="text-orange-500">✦</span> Recommended for you
              </h3>
              <div className="flex items-center gap-1.5">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="rounded-md px-1.5 py-0.5 text-[10px] text-orange-600 hover:bg-orange-50"
                  >
                    Clear filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRecsCollapsed((v) => !v)}
                  aria-expanded={!recsCollapsed}
                  className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-medium text-stone-600 transition hover:border-orange-300 hover:text-orange-700"
                >
                  {recsCollapsed ? "Show" : "Hide"}
                </button>
              </div>
            </div>
            {!recsCollapsed && (
              <>
            {/* Advanced discovery filters — one compact row */}
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto py-1.5" role="group" aria-label="Filter recommendations">
              <input
                type="text"
                value={cuisineFilter}
                onChange={(e) => setCuisineFilter(e.target.value)}
                placeholder="Cuisine"
                className="w-20 rounded-md border border-stone-200 px-1.5 py-0.5 text-[10px] outline-none focus:border-orange-400"
                aria-label="Filter by cuisine"
              />
              <select
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] outline-none focus:border-orange-400"
                aria-label="Filter by maximum price"
              >
                <option value="">Any price</option>
                <option value="200">Under ₹200</option>
                <option value="300">Under ₹300</option>
                <option value="500">Under ₹500</option>
              </select>
              <select
                value={maxSpice}
                onChange={(e) => setMaxSpice(e.target.value)}
                className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] outline-none focus:border-orange-400"
                aria-label="Filter by spice level"
              >
                <option value="">Any spice</option>
                <option value="2">Mild</option>
                <option value="3">Medium</option>
                <option value="4">Spicy</option>
              </select>
              <select
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
                className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] outline-none focus:border-orange-400"
                aria-label="Filter by minimum rating"
              >
                <option value="">Any rating</option>
                <option value="4">4.0+</option>
                <option value="4.5">4.5+</option>
              </select>
              <select
                value={maxEta}
                onChange={(e) => setMaxEta(e.target.value)}
                className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] outline-none focus:border-orange-400"
                aria-label="Filter by maximum ETA"
              >
                <option value="">Any ETA</option>
                <option value="30">Under 30 min</option>
                <option value="45">Under 45 min</option>
              </select>
              <label className="flex items-center gap-1 text-[10px] text-stone-600">
                <input
                  type="checkbox"
                  checked={vegOnly}
                  onChange={(e) => setVegOnly(e.target.checked)}
                  className="h-3 w-3 accent-orange-500"
                />
                Veg only
              </label>
            </div>
            <div className="flex flex-nowrap gap-3 overflow-x-auto pb-2">
              {recsLoading || !recsLoaded ? (
                [1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="dish-card flex w-56 shrink-0 flex-col">
                    <div className="dish-card-img">
                      <div className="skeleton h-full w-full rounded-lg" />
                    </div>
                    <div className="skeleton-title mt-2"></div>
                    <div className="skeleton-text mt-1 w-1/2"></div>
                    <div className="skeleton mt-auto h-7 w-full rounded-lg"></div>
                  </div>
                ))
              ) : visibleRecommendations.length === 0 ? (
                <p className="py-2 text-xs text-stone-400">
                  No matching dishes right now{hasActiveFilters ? " — try clearing filters." : "."}
                </p>
              ) : (
                visibleRecommendations.map((d) => (
                  <DishCard
                    key={d.dish_id}
                    dish={{
                      dish_id: d.dish_id,
                      name: d.name,
                      restaurant_name: d.restaurant_name,
                      cuisine: d.cuisine,
                      price: d.price,
                      rating: d.rating,
                      spice_level: d.spice_level,
                      veg_type: d.veg_type,
                      jain_friendly: d.jain_friendly,
                      allergens: d.allergens,
                      eta_minutes: d.eta_minutes,
                    }}
                    onAdd={addDishToCart}
                    isFavorite={favoriteDishIds.has(d.dish_id)}
                    onToggleFavorite={(dishId) => void toggleFavorite("dish", dishId)}
                  />
                ))
              )}
            </div>
              </>
            )}
          </div>

          {/* Streaming Chat */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {initializing && (
              <div className="flex flex-col items-center justify-center py-10 text-stone-400">
                <div className="animate-pulse rounded-full h-8 w-8 bg-stone-200 mb-2" />
                <span className="text-xs">Initializing Genie…</span>
              </div>
            )}
            {messages.map((msg) => {
              const bubble =
                msg.role === "user"
                  ? "bg-orange-500 text-white"
                  : msg.isError
                  ? "border border-red-200 bg-red-50 text-red-800"
                  : "bg-stone-100 text-stone-800";
              const align = msg.role === "user" ? "items-end" : "items-start";
              const visibleText =
                msg.id === "greeting"
                  ? naturalGreeting(greeting, language)
                  : msg.role === "assistant"
                  ? scrubInternalIdentity(msg.text)
                  : msg.text;
              const canReplay =
                msg.role === "assistant" && msg.id === lastAssistantId && !msg.isError && !!visibleText;
              return (
                <div key={msg.id} className={`flex flex-col ${align}`}>
                  {msg.role === "assistant" && <ToolTrace items={msg.traces} />}
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2 sm:max-w-[85%] ${bubble}`}
                    role="log"
                    aria-live="polite"
                    aria-label={msg.role === "user" ? "User message" : "Assistant message"}
                  >
                    {msg.role === "user" ? (
                      <p className="text-sm">{visibleText}</p>
                    ) : visibleText ? (
                      <SimpleMarkdown text={visibleText} />
                    ) : (
                      <span className="text-xs text-stone-400">Thinking via MCP tools...</span>
                    )}
                  </div>
                  {msg.role === "assistant" && msg.showConfirmButtons && !sending && (
                    <div className="mt-1.5 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void sendMessage("Yes, place the order")}
                        className="rounded-full bg-orange-500 px-3 py-1 text-xs font-semibold text-white hover:bg-orange-600"
                      >
                        Yes, place order
                      </button>
                      <button
                        type="button"
                        onClick={() => void sendMessage("No, don't place it")}
                        className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        No, cancel
                      </button>
                    </div>
                  )}
                  {canReplay && (
                    <button
                      type="button"
                      onClick={() => {
                        const summary = toSpokenSummary(visibleText);
                        if (summary) voiceRef.current?.speak(summary, voiceLang, true);
                      }}
                      aria-label="Replay last reply"
                      title="Replay spoken summary"
                      className="mt-1 inline-flex items-center gap-1 self-start rounded-full px-1.5 py-0.5 text-[10px] font-medium text-stone-400 hover:bg-stone-100 hover:text-orange-600"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                      Replay
                    </button>
                  )}
                  {msg.totalLatencyMs !== undefined && (
                    <span className="mt-1 px-1 text-[10px] text-stone-400">
                      {(msg.totalLatencyMs / 1000).toFixed(1)}s · {msg.traces.length} tool call
                      {msg.traces.length === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          {/* Quick Starter Chips */}
          {messages.length <= 1 && !initializing && (
            <div className="flex flex-wrap gap-1.5 border-t border-stone-100 bg-stone-50 px-4 py-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700 hover:border-orange-400 hover:text-orange-700"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex shrink-0 gap-2 border-t border-orange-100 bg-orange-50/30 p-3"
          >
            <div className="flex-1 flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => {
                  voiceRef.current?.cancelPending();
                  setInput(e.target.value);
                }}
                disabled={initializing || sending || !token}
                placeholder="Ask in English or Hinglish... (e.g., spicy veg under ₹300)"
                className="flex-1 rounded-xl border border-orange-200 bg-white px-3.5 py-2.5 text-sm shadow-sm outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                aria-label="Chat input"
              />
              <VoiceControl
                ref={voiceRef}
                onResult={(text: string, autoSend = false) => {
                  if (autoSend) {
                    void sendMessage(text, true);
                  } else {
                    setInput(text);
                    inputRef.current?.focus();
                  }
                }}
                disabled={initializing || sending || !token}
                lang={voiceLang}
                voiceOutputEnabled={voiceOutputEnabled}
                onToggleVoiceOutput={() => {
                  setVoiceOutputEnabled((enabled) => !enabled);
                  voiceRef.current?.stop();
                }}
              />
            </div>
            <button
              type="submit"
              disabled={initializing || sending || !token || !input.trim()}
              className="bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50 disabled:hover:bg-orange-500"
              aria-label="Send message"
            >
              {sending ? "…" : "Send"}
            </button>
          </form>
        </section>

        {/* Right sidebar: Cart / Group / Tracking / Orders */}
        <div className="flex flex-col gap-3 lg:min-h-0 lg:w-72 lg:shrink-0 lg:overflow-y-auto">
          <div className="flex gap-1 border-b border-stone-200 pb-1" role="tablist" aria-label="Order panels">
            {SIDEBAR_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={sidebarTab === tab.id}
                onClick={() => setSidebarTab(tab.id)}
                className={tabClass(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {sidebarTab === "cart" && (
            <CartSidebar
              cart={cart}
              order={order}
              budget={profile.budget}
              busyDishId={cartBusy}
              token={token}
              onQuantityChange={(dishId, qty) => void handleQuantityChange(dishId, qty)}
              onRemove={(dishId) => void handleRemoveFromCart(dishId)}
              onOrderPlaced={handleCartOrderPlaced}
            />
          )}
          {sidebarTab === "group" && (
            <GroupPanel
              token={token}
              groupId={groupIdFromUrl}
              cartRestaurantId={cart.restaurant_id ?? null}
              cartRestaurantName={cart.restaurant_name ?? null}
              openRestaurants={openRestaurants}
              onGroupPlaced={handleGroupPlaced}
            />
          )}
          {sidebarTab === "tracking" && order && (
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-stone-900">Order Tracking</h2>
              <p className="mb-3 font-mono text-[11px] text-stone-400">ID: {order.id}</p>
              <div className="text-center">
                <span
                  className={order.status === "CANCELLED"
                    ? "rounded-full px-2 py-0.5 text-[11px] font-semibold bg-red-100 text-red-700"
                    : order.status === "DELIVERED"
                    ? "rounded-full px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-800"
                    : "rounded-full px-2 py-0.5 text-[11px] font-semibold bg-stone-100 text-stone-600"}
                >
                  {order.status.replace(/_/g, " ")}
                </span>
              </div>
              {order.status !== "CANCELLED" && (
                <ol className="mt-4 flex flex-col items-center gap-2 relative">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-stone-200 -z-10" />
                  {["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].map(
                    (step, idx) => {
                      const done = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].indexOf(order.status) >= idx;
                      const circleClass = `relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 ${
                        done ? "border-emerald-500 bg-emerald-500" : "border-stone-300 bg-white"
                      }`;
                      const textClass = `text-[11px] font-medium ${
                        done ? "text-stone-900" : "text-stone-400"
                      }`;
                      return (
                        <div key={step} className="flex items-center gap-3 w-full max-w-xs">
                          <div className={circleClass}>
                            {done ? "*" : (
                              <span className="text-[10px] text-stone-400">{idx + 1}</span>
                            )}
                          </div>
                          <div className={textClass}>
                            {step.replace(/_/g, " ")}
                          </div>
                        </div>
                      );
                    }
                  )}
                </ol>
              )}
              {order.status !== "CANCELLED" && order.status !== "DELIVERED" && (
                <p className="mt-2 text-xs text-stone-400">
                  Your order is being prepared. We'll update you as it moves.
                </p>
              )}
            </div>
          )}
          {sidebarTab === "tracking" && !order && (
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm flex flex-col items-center justify-center py-10 text-center">
              <div className="w-10 h-10 rounded-full bg-stone-100 flex items-center justify-center mb-2">
                <span className="text-stone-400 text-xs font-semibold">Track</span>
              </div>
              <p className="text-xs text-stone-500">No active order. Place one to track it live.</p>
            </div>
          )}
          {sidebarTab === "orders" && (
            <OrderHistoryPanel
              token={token}
              favorites={favorites}
              onToggleFavorite={(kind, targetId) => void toggleFavorite(kind, targetId)}
              onCartUpdated={setCart}
              onToast={showToast}
              refreshKey={String(historyVersion)}
            />
          )}
        </div>
      </main>
    </div>
  );
}
