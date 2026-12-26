import { useState } from "react";
import type { ToolTraceItem } from "../types";

export function ToolTrace({ items }: { items: ToolTraceItem[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (items.length === 0) return null;

  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {items.map((item) => {
        const isOpen = expandedId === item.id;
        const badgeColor =
          item.status === "running"
            ? "border-blue-200 bg-blue-50 text-blue-700"
            : item.status === "error"
            ? "border-red-200 bg-red-50 text-red-700"
            : "border-emerald-200 bg-emerald-50 text-emerald-800";

        return (
          <div key={item.id} className={isOpen ? "w-full" : ""}>
            <button
              type="button"
              onClick={() => setExpandedId(isOpen ? null : item.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition ${badgeColor}`}
            >
              <span>
                {item.status === "running" ? "⏳" : item.status === "error" ? "⛔" : "✓"}
              </span>
              <span className="font-semibold">{item.tool}</span>
              {item.latencyMs !== undefined && (
                <span className="opacity-75">{Math.round(item.latencyMs)}ms</span>
              )}
              <span className="opacity-60">{isOpen ? "▲" : "▼"}</span>
            </button>

            {isOpen && (
              <div className="mt-1.5 space-y-2 rounded-lg border border-stone-200 bg-stone-900 p-3 font-mono text-[11px] text-stone-100">
                <div>
                  <div className="mb-1 text-stone-400">args</div>
                  <pre className="overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(item.args, null, 2)}
                  </pre>
                </div>
                {item.result && (
                  <div>
                    <div className="mb-1 text-stone-400">
                      result ({item.status === "error" ? "guardrail/error" : "ok"})
                    </div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-emerald-200">
                      {JSON.stringify(item.result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}