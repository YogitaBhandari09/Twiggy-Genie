import { useState, useEffect, useRef } from "react";
import type {
  GroupCartState,
  GroupCartItemInfo,
  GroupParticipantInfo,
} from "../types";
import {
  addGroupItem,
  createGroup,
  getGroupCart,
  joinGroup,
  leaveGroup,
  placeGroupOrder,
  previewGroupOrder,
  removeGroupItem,
} from "../api";

interface Props {
  token: string;
  groupId?: string | null;
  cartRestaurantId: string | null;
  cartRestaurantName: string | null;
  onGroupPlaced?: () => void;
  openRestaurants?: Array<{ id: string; name: string }>;
}

const GROUP_CODE_PREFIX = "grp_";

function friendlyGroupError(err: any, action: string): string {
  const status = err?.status;
  const body = err?.message || "";
  // Our api layer throws `X failed (HTTP N)`. Extract the status code.
  const m = body.match(/HTTP (\d{3})/);
  const code = m ? Number(m[1]) : status;
  switch (code) {
    case 404:
      if (action === "join") {
        "Group code not found.";
      }
      return "Group not found. Please check the code and try again.";
    case 409:
      return "This group is not open for joining right now.";
    case 410:
      return "This group has expired and can no longer be joined.";
    case 403:
      return "You are not a participant in this group.";
    case 400:
      return "That item can't be added to the group (it may violate your diet or allergens).";
    default:
      return `${action} failed. Please try again.`;
  }
}

export function GroupPanel({
  token,
  groupId,
  cartRestaurantId,
  cartRestaurantName,
  onGroupPlaced,
  openRestaurants = [],
}: Props) {
  const [activeGroupId, setActiveGroupId] = useState<string | null>(groupId ?? null);
  const [groupCart, setGroupCart] = useState<GroupCartState | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [createLoading, setCreateLoading] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [itemLoading, setItemLoading] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{
    confirmation_id: string;
    total: number;
    requires_high_value_confirm: boolean;
    items: Array<{ dish_id: string; name: string; user_id: string; quantity: number; line_total: number }>;
  } | null>(null);
  const [placeLoading, setPlaceLoading] = useState(false);
  const [highValueAck, setHighValueAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyConfirm, setCopyConfirm] = useState(false);
  const [selectedRestaurant, setSelectedRestaurant] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Clear error when user starts typing
  const clearError = () => setError(null);

  // Load group cart when group id changes
  useEffect(() => {
    if (!activeGroupId || !token) {
      setGroupCart(null);
      setPreview(null);
      return;
    }
    void loadGroupCart();
    // Near-real-time refresh: poll every 4s while a group is active
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(() => void loadGroupCart(), 4000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [activeGroupId, token]);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const loadGroupCart = async () => {
    try {
      const data = await getGroupCart(token, activeGroupId!);
      setGroupCart(data);
      setError(null);
    } catch (err: any) {
      setGroupCart(null);
      setError(friendlyGroupError(err, "Load group"));
    }
  };

  const handleCreateGroup = async () => {
    if (!selectedRestaurant) {
      setError("Please pick a restaurant for the group.");
      return;
    }
    setCreateLoading(true);
    setError(null);
    try {
      const data = await createGroup(token, selectedRestaurant);
      setActiveGroupId(data.group_id);
      setSelectedRestaurant(null);
      setGroupCart(null);
      setPreview(null);
    } catch (err: any) {
      setError(friendlyGroupError(err, "Create group"));
    } finally {
      setCreateLoading(false);
    }
  };

  const handleJoinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim();
    if (!code) return;
    setJoinLoading(true);
    setError(null);
    try {
      await joinGroup(token, code);
      setJoinCode("");
      setActiveGroupId(code);
      setGroupCart(null);
      setPreview(null);
    } catch (err: any) {
      setError(friendlyGroupError(err, "Join group"));
    } finally {
      setJoinLoading(false);
    }
  };

  const handleAddItem = async (dishId: string, dishName: string) => {
    if (!activeGroupId) return;
    setItemLoading((prev) => new Set([...prev, dishId]));
    try {
      await addGroupItem(token, activeGroupId, dishId, 1);
      await loadGroupCart();
    } catch (err: any) {
      setError(friendlyGroupError(err, "Add item"));
    } finally {
      setItemLoading((prev) => {
        const next = new Set(prev);
        next.delete(dishId);
        return next;
      });
    }
  };

  const handleChangeQuantity = async (dishId: string, delta: number) => {
    if (!activeGroupId) return;
    // Quantity 0 with delta -1 => remove
    const targetQty = delta === -1 ? 0 : 1;
    if (targetQty === 0) {
      await handleRemoveItem(dishId);
      return;
    }
    setItemLoading((prev) => new Set([...prev, dishId]));
    try {
      await addGroupItem(token, activeGroupId, dishId, 1);
      await loadGroupCart();
    } catch (err: any) {
      setError(friendlyGroupError(err, "Update quantity"));
    } finally {
      setItemLoading((prev) => {
        const next = new Set(prev);
        next.delete(dishId);
        return next;
      });
    }
  };

  const handleRemoveItem = async (dishId: string) => {
    if (!activeGroupId) return;
    try {
      await removeGroupItem(token, activeGroupId, dishId);
      await loadGroupCart();
    } catch (err: any) {
      setError(friendlyGroupError(err, "Remove item"));
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroupId) return;
    if (!window.confirm("Leave this group? Your items will be removed.")) return;
    try {
      await leaveGroup(token, activeGroupId);
      setActiveGroupId(null);
      setGroupCart(null);
      setPreview(null);
    } catch (err: any) {
      setError(friendlyGroupError(err, "Leave group"));
    }
  };

  const handlePreview = async () => {
    if (!activeGroupId) return;
    setError(null);
    try {
      const data = await previewGroupOrder(token, activeGroupId);
      setHighValueAck(false);
      setPreview({
        confirmation_id: data.confirmation_id,
        total: data.total,
        requires_high_value_confirm: data.requires_high_value_confirm,
        items: data.items,
      });
    } catch (err: any) {
      setError(friendlyGroupError(err, "Preview order"));
    }
  };

  const handleConfirmAndPlace = async () => {
    if (!preview || !activeGroupId) return;
    if (preview.requires_high_value_confirm && !highValueAck) {
      setError("Please tick the high-value confirmation box (orders above ₹2,000) before placing.");
      return;
    }
    setPlaceLoading(true);
    setError(null);
    try {
      let confirmationId = preview.confirmation_id;
      if (preview.requires_high_value_confirm && highValueAck) {
        // Explicit secondary confirmation: re-preview with the owner's acknowledgement.
        const confirmed = await previewGroupOrder(token, activeGroupId, true);
        confirmationId = confirmed.confirmation_id;
      }
      await placeGroupOrder(token, activeGroupId, confirmationId);
      setPreview(null);
      setGroupCart(null);
      setHighValueAck(false);
      onGroupPlaced?.();
    } catch (err: any) {
      setError(friendlyGroupError(err, "Place order"));
    } finally {
      setPlaceLoading(false);
    }
  };

  const handleCopyLink = () => {
    if (!activeGroupId) return;
    navigator.clipboard.writeText(window.location.origin + "/?group=" + activeGroupId);
    setCopyConfirm(true);
    setTimeout(() => setCopyConfirm(false), 1500);
  };

  const expiresAtStr = groupCart?.expires_at;
  const expiresAt = expiresAtStr ? new Date(expiresAtStr).getTime() : null;
  const now = Date.now();
  const minsLeft = expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 60000)) : 0;
  const isExpired = expiresAt ? expiresAt <= now : false;

  // ---------- Not in a group ----------
  if (!activeGroupId) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <span className="text-orange-500">👥</span> Group Order
          </h2>
        </div>
        <p className="text-xs text-stone-500">
          Create a shared group cart and let friends add dishes. One owner places the final order.
        </p>

        <div className="space-y-3">
          {/* Create group: pick any open restaurant — no cart item required */}
          <div className="border border-stone-200 rounded-lg p-3 space-y-2">
            <label className="text-xs font-medium text-stone-600 block">Create Group Order</label>
            {openRestaurants.length === 0 ? (
              <p className="text-xs text-stone-400">No open restaurants available right now.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {openRestaurants.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    disabled={createLoading}
                    onClick={() => {
                      setSelectedRestaurant(r.id);
                      setError(null);
                    }}
                    className={`rounded-md border px-2.5 py-1.5 text-xs transition ${
                      selectedRestaurant === r.id
                        ? "bg-orange-100 border-orange-300 text-orange-700 font-semibold"
                        : "bg-white border-stone-300 text-stone-600 hover:border-stone-400"
                    }`}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            )}
            {selectedRestaurant && (
              <p className="text-xs text-stone-400">
                Selected: {openRestaurants.find((r) => r.id === selectedRestaurant)?.name}
              </p>
            )}
            <button
              type="button"
              disabled={createLoading || !selectedRestaurant || openRestaurants.length === 0}
              onClick={handleCreateGroup}
              className={`w-full rounded-lg border px-3 py-2 text-sm font-medium text-left transition ${createLoading ? "opacity-50 cursor-not-allowed" : "bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100"}`}
            >
              {createLoading ? "Creating…" : `Create Group Order`}
            </button>
          </div>

          <div className="border border-stone-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-stone-600">Join by Code</label>
              <span className="text-[10px] text-stone-400">{GROUP_CODE_PREFIX}…</span>
            </div>
            <form onSubmit={handleJoinGroup} className="flex gap-1">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  clearError();
                }}
                placeholder="grp_abcd1234"
                disabled={joinLoading}
                className="flex-1 rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm focus:border-orange-500 outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={joinLoading || !joinCode.trim()}
                className="rounded-md bg-stone-100 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-200 disabled:opacity-50"
              >
                Join
              </button>
            </form>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
      </div>
    );
  }

  // ---------- In a group ----------
  const isOwner = groupCart?.is_owner ?? false;
  const participants = groupCart?.participants ?? [];
  const totalParticipants = participants.length;
  const restaurantName = groupCart?.restaurant_name || "Group active";

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <span className="text-orange-500">👥</span> Group Order
          </h2>
          <span className={`text-[10px] px-1.5 py-0.5 rounded ${isOwner ? "bg-emerald-100 text-emerald-700" : "bg-stone-100 text-stone-600"}`}>
            {isOwner ? "Owner" : "Participant"}
          </span>
        </div>
        {isExpired ? (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700">
            Expired
          </span>
        ) : (
          <span className={`text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600`}>
            {minsLeft} min left
          </span>
        )}
      </div>

      <p className="text-xs text-stone-500">
        Restaurant: {restaurantName}{" · "}
        {totalParticipants} participant{totalParticipants === 1 ? "" : "s"}
      </p>

      {/* Participant items list */}
      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
        {participants.length === 0 && (
          <p className="text-xs text-stone-400 text-center">No items yet. Add dishes to build the group cart.</p>
        )}
        {participants.map((p) => (
          <div key={p.user_id} className="space-y-1">
            <div className="flex items-center justify-between text-xs font-medium text-stone-700">
              <div className="flex items-center gap-1.5">
                <span className={`font-bold ${isOwner && p.user_id === groupCart?.owner_id ? "text-orange-600" : "text-stone-900"}`}>
                  {p.display_name || "You"}
                </span>
                <span className="text-stone-400">• ₹{p.subtotal}</span>
              </div>
              {p.items.length === 0 && <span className="text-stone-400">(empty)</span>}
            </div>
            <ul className="space-y-0.5 pl-1">
              {p.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={itemLoading.has(item.dish_id)}
                      onClick={() => void handleChangeQuantity(item.dish_id, -1)}
                      className="p-0 rounded hover:bg-stone-100 text-stone-400"
                      title="Decrease quantity"
                      aria-label={`Decrease ${item.name} quantity`}
                    >
                      −
                    </button>
                    <span className="text-stone-500">{item.quantity}×</span>
                    <button
                      type="button"
                      disabled={itemLoading.has(item.dish_id)}
                      onClick={() => void handleChangeQuantity(item.dish_id, +1)}
                      className="p-0 rounded hover:bg-stone-100 text-stone-400"
                      title="Increase quantity"
                      aria-label={`Increase ${item.name} quantity`}
                    >
                      +
                    </button>
                    <span className="text-stone-700 truncate max-w-[130px]">{item.name}</span>
                  </div>
                  <span className="font-medium text-stone-800">₹{item.line_total}</span>
                  <button
                    type="button"
                    disabled={itemLoading.has(item.dish_id)}
                    onClick={() => void handleRemoveItem(item.dish_id)}
                    className="p-0.5 text-stone-400 hover:text-red-500"
                    title="Remove"
                    aria-label={`Remove ${item.name}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="border-t border-stone-100 pt-2 space-y-1">
        <div className="flex justify-between text-xs text-stone-600">
          <span>Combined Total</span>
          <span className="font-semibold text-stone-900">₹{groupCart?.total ?? 0}</span>
        </div>
        <div className="flex justify-between text-[10px] text-stone-400">
          <span>Expires</span>
          <span>
            {isExpired ? "Expired" : new Date(groupCart?.expires_at || 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
      </div>

      {/* Owner controls */}
      {isOwner && !isExpired && (
        <div className="space-y-2 pt-2 border-t border-stone-100">
          {preview ? (
            <>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs">
                <p className="font-semibold text-amber-900">Confirm & Place Group Order</p>
                <p className="text-amber-800">
                  Total ₹{preview.total} for {preview.items.length} item{preview.items.length === 1 ? "" : "s"} across participants.
                  {preview.requires_high_value_confirm && (
                    <span className="font-bold block mt-0.5"> High-value order (₹2,000+) — owner confirmation required.</span>
                  )}
                </p>
                {preview.requires_high_value_confirm && (
                  <label className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-900">
                    <input
                      type="checkbox"
                      checked={highValueAck}
                      onChange={(e) => setHighValueAck(e.target.checked)}
                      className="h-3 w-3 accent-orange-500"
                    />
                    I explicitly confirm this high-value order above ₹2,000
                  </label>
                )}
                <button
                  type="button"
                  disabled={placeLoading || (preview.requires_high_value_confirm && !highValueAck)}
                  onClick={handleConfirmAndPlace}
                  className="mt-2 w-full rounded-lg bg-orange-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {placeLoading ? "Placing…" : "Confirm & Place Order"}
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={handlePreview}
              className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Preview Group Order (Owner)
            </button>
          )}
        </div>
      )}

      {!isOwner && !isExpired && (
        <div className="pt-2 border-t border-stone-100 rounded-lg bg-stone-50 p-2 text-xs text-stone-500">
          Waiting for owner to preview and place the group order.
        </div>
      )}

      {isExpired && (
        <div className="pt-2 border-t border-stone-100 rounded-lg bg-red-50 p-2 text-xs text-red-600">
          This group has expired. No further changes can be made.
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-stone-100">
        <button
          type="button"
          disabled={isExpired}
          onClick={handleLeaveGroup}
          className="text-xs text-stone-500 hover:text-red-600 underline disabled:opacity-50"
        >
          Leave Group
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!activeGroupId || isExpired}
            onClick={handleCopyLink}
            className="rounded-md border border-stone-200 bg-white px-2 py-1 text-[10px] font-medium text-stone-600 hover:bg-stone-50 disabled:opacity-50"
          >
            {copyConfirm ? "Copied!" : "Copy Link"}
          </button>
        </div>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
