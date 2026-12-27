import { useState, useEffect } from "react";
import type { GroupCartState, GroupCartItemInfo, GroupParticipantInfo } from "../types";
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
}

export function GroupPanel({
  token,
  groupId,
  cartRestaurantId,
  cartRestaurantName,
  onGroupPlaced,
}: Props) {
  const [activeGroupId, setActiveGroupId] = useState<string | null>(groupId ?? null);
  const [groupCart, setGroupCart] = useState<GroupCartState | null>(null);
  const [joinCode, setJoinCode] = useState("");
  [createGroup];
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
  const [error, setError] = useState<string | null>(null);
  const [copyConfirm, setCopyConfirm] = useState(false);

  // Load group cart when group id changes
  useEffect(() => {
    if (!activeGroupId || !token) {
      setGroupCart(null);
      setPreview(null);
      return;
    }
    void loadGroupCart();
  }, [activeGroupId, token]);

  const loadGroupCart = async () => {
    try {
      const data = await getGroupCart(token, activeGroupId!);
      setGroupCart(data);
      setError(null);
    } catch (err: any) {
      setGroupCart(null);
      setError(err.message);
    }
  };

  const handleCreateGroup = async () => {
    if (!cartRestaurantId) {
      setError("No restaurant selected. Add an item to your cart first.");
      return;
    }
    setCreateLoading(true);
    setError(null);
    try {
      const data = await createGroup(token, cartRestaurantId);
      setActiveGroupId(data.group_id);
      setGroupCart(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreateLoading(false);
    }
  };

  const handleJoinGroup = async () => {
    const code = joinCode.trim();
    if (!code) return;
    setJoinLoading(true);
    setError(null);
    try {
      await joinGroup(token, code);
      setJoinCode("");
      setActiveGroupId(code);
      setGroupCart(null);
    } catch (err: any) {
      setError(err.message);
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
      setError(err.message);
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
      setError(err.message);
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroupId) return;
    try {
      await leaveGroup(token, activeGroupId);
      setActiveGroupId(null);
      setGroupCart(null);
      setPreview(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handlePreview = async () => {
    if (!activeGroupId) return;
    try {
      const data = await previewGroupOrder(token, activeGroupId);
      setPreview({
        confirmation_id: data.confirmation_id,
        total: data.total,
        requires_high_value_confirm: data.requires_high_value_confirm,
        items: data.items,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleConfirmAndPlace = async () => {
    if (!preview || !activeGroupId) return;
    setPlaceLoading(true);
    try {
      await placeGroupOrder(token, activeGroupId, preview.confirmation_id);
      setPreview(null);
      setGroupCart(null);
      onGroupPlaced?.();
    } catch (err: any) {
      setError(err.message);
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

  if (!activeGroupId) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-3">
        <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
          <span className="text-orange-500">👥</span> Group Order
        </h2>
        <p className="text-xs text-stone-500">
          Create a shared group cart and let friends add dishes. One owner places the final order.
        </p>

        <div className="space-y-2">
          <button
            type="button"
            disabled={createLoading || !cartRestaurantId}
            onClick={handleCreateGroup}
            className={`w-full rounded-lg border px-3 py-2 text-sm font-medium text-left transition ${createLoading ? "opacity-50 cursor-not-allowed" : "bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100"}`}
          >
            {createLoading ? "Creating..." : `Create Group Order${cartRestaurantId ? ` from ${cartRestaurantName}` : ""}`}
          </button>
          {!cartRestaurantId && (
            <p className="text-xs text-stone-400">Add an item to your cart first to create a group.</p>
          )}

          <div className="border border-stone-200 rounded-lg p-2">
            <label className="text-xs font-medium text-stone-600 block mb-1">Join by Code</label>
            <div className="flex gap-1">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="grp_...."
                className="flex-1 rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm focus:border-orange-500 outline-none"
              />
              <button
                type="button"
                disabled={joinLoading || !joinCode.trim()}
                onClick={handleJoinGroup}
                className="rounded-md bg-stone-100 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-200 disabled:opacity-50"
              >
                Join
              </button>
            </div>
          </div>
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }

  const isOwner = groupCart?.is_owner ?? false;
  const participants = groupCart?.participants ?? [];
  const totalParticipants = participants.length;

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
          <span className="text-orange-500">👥</span> Group Order
        </h2>
        <span className={`text-[10px] px-1.5 py-0.5 rounded ${isOwner ? "bg-emerald-100 text-emerald-700" : "bg-stone-100 text-stone-600"}`}>
          {isOwner ? "Owner" : "Participant"}
        </span>
      </div>

      <p className="text-xs text-stone-500">
        {groupCart?.restaurant_name ? `Restaurant: {groupCart.restaurant_name}` : "Group active"}
        {totalParticipants > 0 ? ` · ${totalParticipants} participant${totalParticipants === 1 ? "" : "s"}` : ""}
      </p>

      {/* Participant items list */}
      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
        {participants.length === 0 && (
          <p className="text-xs text-stone-400 text-center">No items yet. Add dishes to build the group cart.</p>
        )}
        {participants.map((p) => (
          <div key={p.user_id} className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-stone-700">
              <span className={`font-bold ${isOwner ? "text-orange-600" : "text-stone-900"}`}>
                {p.display_name}
              </span>
              <span className="text-stone-400">• ₹{p.subtotal}</span>
              {p.items.length === 0 && <span className="text-stone-400">(empty)</span>}
            </div>
            <ul className="space-y-0.5 pl-2">
              {p.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1">
                    <span className="text-stone-500">{item.quantity}×</span>
                    <span className="text-stone-700 truncate max-w-[120px]">{item.name}</span>
                  </div>
                  <span className="font-medium text-stone-800">₹{item.line_total}</span>
                  <button
                    type="button"
                    disabled={itemLoading.has(item.dish_id)}
                    onClick={() => void handleRemoveItem(item.dish_id)}
                    className="p-0.5 text-stone-400 hover:text-red-500"
                    title="Remove"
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
          <span>{new Date(groupCart?.expires_at || 0).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
        </div>
      </div>

      {/* Owner controls */}
      {isOwner && (
        <div className="space-y-2 pt-2 border-t border-stone-100">
          {preview ? (
            <>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs">
                <p className="font-semibold text-amber-900">Confirm &amp; Place Group Order</p>
                <p className="text-amber-800">
                  Total ₹{preview.total} for {preview.items.length} item{preview.items.length === 1 ? "" : "s"} across participants.
                  {preview.requires_high_value_confirm && (
                    <span className="font-bold"> High-value order (₹2,000+) — owner confirmation required.</span>
                  )}
                </p>
                <button
                  type="button"
                  disabled={placeLoading}
                  onClick={handleConfirmAndPlace}
                  className="mt-2 w-full rounded-lg bg-orange-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {placeLoading ? "Placing..." : "Confirm &amp; Place Order"}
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

      {!isOwner && (
        <div className="pt-2 border-t border-stone-100 rounded-lg bg-stone-50 p-2 text-xs text-stone-500">
          Waiting for owner to preview and place the group order.
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-stone-100">
        <button
          type="button"
          onClick={handleLeaveGroup}
          className="text-xs text-stone-500 hover:text-red-600 underline"
        >
          Leave Group
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopyLink}
            className="rounded-md border border-stone-200 bg-white px-2 py-1 text-[10px] font-medium text-stone-600 hover:bg-stone-50"
          >
            {copyConfirm ? "Copied!" : "Copy Link"}
          </button>
        </div>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
