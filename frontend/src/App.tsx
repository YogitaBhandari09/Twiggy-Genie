import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchCart,
  fetchEvalToken,
  fetchGreeting,
  fetchOrder,
  fetchRecommendations,
  streamChat,
} from "./api";
import { CartSidebar } from "./components/CartSidebar";
import { DishCard } from "./components/DishCard";
import { GroupPanel } from "./components/GroupPanel";
import { ProfileBar } from "./components/ProfileBar";
import { ToolTrace } from "./components/ToolTrace";
import VoiceControl, { LANG_OPTIONS } from "./components/VoiceControl";
import type {
  CartState,
  ChatMessage,
  EvalProfile,
  GreetingResponse,
  OrderState,
  RecommendedDish,
  ToolTraceItem,
} from "./types";

const DEFAULT_PROFILE: EvalProfile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

const STARTER_PROMPTS = [
  "kuch spicy veg dikhao under 350 rupees, jaldi chahiye",
  "Suggest a high-rated South Indian option",
  "What is in my cart right now?",
];

function SimpleMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const renderBold = (line: string) =>
    line.split(/(\*\*.*?\*\*)/g).map((part, idx) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={idx} className="font-semibold text-stone-900">
          {part.slice(2, -2)}
        </strong>
      ) : (
        <span key={idx}>{part}</span>
      )
    );

  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {lines.map((line, i) => {
        if (line.trim().startsWith("- ") || line.trim().startsWith("* ")) {
          return (
            <div key={i} className="flex gap-2 pl-2">
              <span className="text-orange-500">•</span>
              <span>{renderBold(line.trim().slice(2))}</span>
            </div>
          );
        }
        if (!line.trim()) return <div key={i} className="h-1" />;
        return <p key={i}>{renderBold(line)}</p>;
      })}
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
  const [sidebarTab, setSidebarTab] = useState<"cart" | "group" | "tracking">("cart");
  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<any>(null);
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN" | "en-US">("en-IN");

  const initSession = async (nextProfile: EvalProfile) => {
    setInitializing(true);
    setMessages([]);
    setCart({ items: [], total: 0 });
    setOrder(null);
    setGreeting(null);
    setRecsLoaded(false);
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
          text: g.greeting,
          traces: [],
        },
      ]);
      // Load personalized recommendations (real catalogue data)
      try {
        const recs = await fetchRecommendations(freshToken);
        setRecommendations(recs);
      } catch {
        /* non-fatal */
      }
      setRecsLoaded(true);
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

  // Poll active order status so the live tracker updates through the simulator stages
  useEffect(() => {
    if (!token || !order || ["DELIVERED", "CANCELLED"].includes(order.status)) return;
    const timer = setInterval(async () => {
      const latest = await fetchOrder(token, order.id);
      if (latest) setOrder(latest);
    }, 4000);
    return () => clearInterval(timer);
  }, [token, order]);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || !token || sending) return;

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
              return { ...m, traces: updated };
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
        } else if (event.type === "done") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: event.message || m.text, totalLatencyMs: event.total_latency_ms }
                : m
            )
          );
          void fetchCart(token).then(setCart);
          // Speak the assistant reply in the selected language
          if (event.message && voiceRef.current) {
            voiceRef.current.speak(event.message, voiceLang);
          }
        } else if (event.type === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: event.message, isError: true }
                : m
            )
          );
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
  };

  const addDishToCart = async (dishId: string) => {
    if (!token) return;
    try {
      await fetch(`${import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000"}`.replace(/\/+$/, "") + `/api/cart/items`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
      });
      void fetchCart(token).then(setCart);
    } catch {
      /* non-fatal; UI reflects on next cart fetch */
    }
  };

  const weatherPill = greeting?.weather
    ? `${greeting.weather.description}, ${greeting.weather.temperature_c}°C`
    : null;

  return (
    <div className="flex min-h-screen flex-col mobile-no-overflow">
      {/* Header */}
      <header className="border-b border-stone-200 bg-white sticky top-0 z-20">
        <ProfileBar
          profile={profile}
          loading={initializing}
          onApply={initSession}
          weather={greeting?.weather ?? null}
        />
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-4 lg:flex-row">
        {/* Chat column */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
          {/* Recommended for you */}
          <div className="border-b border-stone-100 bg-white/80 backdrop-blur sticky top-0 px-4 pt-3 pb-2 z-10">
            <h3 className="text-xs font-semibold text-stone-900 flex items-center gap-1.5">
              <span className="text-orange-500">*</span> Recommended for you
            </h3>
            <div className="flex gap-2 overflow-x-auto py-1 scrollbar-hide">
              {recsLoaded ? recommendations.length === 0 ? (
                <p className="text-xs text-stone-400">No matching dishes right now.</p>
              ) : (
                recommendations.map((d) => (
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
                  />
                ))
              ) : (
                <div className="flex gap-2">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="dish-card">
                      <div className="dish-card-img">
                        <div className="skeleton w-full h-full rounded-full" />
                      </div>
                      <div className="skeleton-title"></div>
                      <div className="skeleton-text w-1/2 mt-1"></div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Streaming Chat */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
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
              return (
                <div key={msg.id} className={`flex flex-col ${align}`}>
                  {msg.role === "assistant" && <ToolTrace items={msg.traces} />}
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${bubble}`}
                    role="log"
                    aria-live="polite"
                    aria-label={msg.role === "user" ? "User message" : "Assistant message"}
                  >
                    {msg.role === "user" ? (
                      <p className="text-sm">{msg.text}</p>
                    ) : msg.text ? (
                      <SimpleMarkdown text={msg.text} />
                    ) : (
                      <span className="text-xs text-stone-400">Thinking via MCP tools...</span>
                    )}
                  </div>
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
                  className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700 hover:border-saffron-400 hover:text-orange-700"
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
            className="flex gap-2 border-t border-stone-200 p-3"
          >
            <div className="flex-1 flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={initializing || sending || !token}
                placeholder="Ask in English or Hinglish... (e.g., spicy veg under ₹300)"
                className="flex-1 rounded-xl border border-stone-300 px-3.5 py-2 text-sm outline-none focus:border-orange-500"
                aria-label="Chat input"
              />
              <VoiceControl
                ref={voiceRef}
                onResult={(text: string) => {
                  setInput(text);
                  inputRef.current?.focus();
                }}
                disabled={initializing || sending || !token}
                lang={voiceLang}
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[10px] text-stone-500 flex items-center gap-1">
                <span>Voice:</span>
                <select
                  value={voiceLang}
                  onChange={(e) => setVoiceLang(e.target.value as "en-IN" | "hi-IN" | "en-US")}
                  className="rounded-md border border-stone-300 bg-white px-1.5 py-1 text-[10px] outline-none"
                >
                  {[
                    { value: "en-IN" as const, label: "English" },
                    { value: "hi-IN" as const, label: "Hindi" },
                    { value: "en-US" as const, label: "Hinglish" },
                  ].map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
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

        {/* Right sidebar: Cart / Group / Tracking */}
        <div className="lg:w-72 lg:shrink-0 flex flex-col gap-4">
          <div className="flex gap-1 border-b border-stone-200 pb-1">
            <button
              type="button"
              onClick={() => setSidebarTab("cart")}
              className={`flex-1 py-2 text-xs font-medium transition border-b-2 ${
                sidebarTab === "cart"
                  ? "border-orange-500 text-orange-700 bg-orange-50"
                  : "border-transparent text-stone-500 hover:text-stone-700 hover:bg-stone-50"
              }`}
            >
              Cart
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("group")}
              className={`flex-1 py-2 text-xs font-medium transition border-b-2 ${
                sidebarTab === "group"
                  ? "border-orange-500 text-orange-700 bg-orange-50"
                  : "border-transparent text-stone-500 hover:text-stone-700 hover:bg-stone-50"
              }`}
            >
              Group
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("tracking")}
              className={`flex-1 py-2 text-xs font-medium transition border-b-2 ${
                sidebarTab === "tracking"
                  ? "border-orange-500 text-orange-700 bg-orange-50"
                  : "border-transparent text-stone-500 hover:text-stone-700 hover:bg-stone-50"
              }`}
            >
              Tracking
            </button>
          </div>
          {sidebarTab === "cart" && <CartSidebar cart={cart} order={order} />}
          {sidebarTab === "group" && (
            <GroupPanel
              token={token}
              groupId={groupIdFromUrl}
              cartRestaurantId={cart.restaurant_id ?? null}
              cartRestaurantName={cart.restaurant_name ?? null}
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
                  {order.status}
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
                <span className="text-stone-400 text-xs">*</span>
              </div>
              <p className="text-xs text-stone-500">No active order. Place one to track it live.</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
