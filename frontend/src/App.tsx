import { useEffect, useRef, useState } from "react";
import { fetchCart, fetchEvalToken, fetchGreeting, fetchOrder, streamChat } from "./api";
import { CartSidebar } from "./components/CartSidebar";
import { ProfileBar } from "./components/ProfileBar";
import { ToolTrace } from "./components/ToolTrace";
import type { CartState, ChatMessage, EvalProfile, OrderState, ToolTraceItem } from "./types";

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
  const bottomRef = useRef<HTMLDivElement>(null);

  const initSession = async (nextProfile: EvalProfile) => {
    setInitializing(true);
    setMessages([]);
    setCart({ items: [], total: 0 });
    setOrder(null);
    const newSession = `web_${Date.now()}`;
    setSessionId(newSession);

    try {
      const freshToken = await fetchEvalToken(nextProfile);
      setToken(freshToken);
      setProfile(nextProfile);
      const greeting = await fetchGreeting(freshToken);
      setMessages([
        {
          id: "greeting",
          role: "assistant",
          text: greeting,
          traces: [],
        },
      ]);
    } catch (err) {
      setMessages([
        {
          id: "init-err",
          role: "assistant",
          text: `Could not connect to backend at http://127.0.0.1:8000 — make sure uvicorn is running. (${err instanceof Error ? err.message : String(err)})`,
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

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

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

  return (
    <div className="flex min-h-screen flex-col">
      <ProfileBar profile={profile} loading={initializing} onApply={initSession} />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 p-4 lg:flex-row">
        {/* Streaming Chat Column */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                {msg.role === "assistant" && <ToolTrace items={msg.traces} />}
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${
                    msg.role === "user"
                      ? "bg-orange-500 text-white"
                      : msg.isError
                      ? "border border-red-200 bg-red-50 text-red-800"
                      : "bg-stone-100 text-stone-800"
                  }`}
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
            ))}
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
                  className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700 hover:border-orange-400 hover:text-orange-600"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex gap-2 border-t border-stone-200 p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={initializing || sending || !token}
              placeholder="Ask in English or Hinglish... (e.g., spicy veg under ₹300)"
              className="flex-1 rounded-xl border border-stone-300 px-3.5 py-2 text-sm outline-none focus:border-orange-500"
            />
            <button
              type="submit"
              disabled={initializing || sending || !token || !input.trim()}
              className="rounded-xl bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {sending ? "..." : "Send"}
            </button>
          </form>
        </section>

        {/* Live Cart & Order Tracker */}
        <CartSidebar cart={cart} order={order} />
      </main>
    </div>
  );
}