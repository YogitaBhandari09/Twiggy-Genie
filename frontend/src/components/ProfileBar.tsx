import { useState } from "react";
import type { DietType, EvalProfile, WeatherContext } from "../types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "shellfish", "soy", "tree_nut", "egg"];
const DIETS: DietType[] = ["veg", "jain", "eggetarian", "nonveg"];

interface Props {
  profile: EvalProfile;
  loading: boolean;
  onApply: (next: EvalProfile) => void;
  weather: WeatherContext | null;
}

export function ProfileBar({ profile, loading, onApply, weather }: Props) {
  const [draft, setDraft] = useState<EvalProfile>(profile);
  const [open, setOpen] = useState(false);

  const toggleAllergen = (a: string) => {
    setDraft((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a],
    }));
  };

  return (
    <div className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500 font-bold text-white">
            T
          </span>
          <span className="font-semibold text-stone-900">Twiggy Genie</span>
          <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">
            {profile.diet.toUpperCase()}
          </span>
          <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-600">
            {profile.city} · ₹{profile.budget}
          </span>
          {profile.allergens.length > 0 && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
              No {profile.allergens.join(", ")}
            </span>
          )}
          {weather && (
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
              🌤️ {weather.temperature_c}°C · {weather.description}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg border border-stone-300 px-3 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
        >
          {open ? "Close Profile" : "Edit Profile / New Token"}
        </button>
      </div>

      {open && (
        <div className="border-t border-stone-200 bg-stone-50 px-4 py-3">
          <div className="mx-auto flex max-w-6xl flex-wrap items-end gap-4">
            <label className="text-xs font-medium text-stone-600">
              Diet
              <select
                value={draft.diet}
                onChange={(e) => setDraft({ ...draft, diet: e.target.value as DietType })}
                className="mt-1 block rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-stone-600">
              City
              <select
                value={draft.city}
                onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                className="mt-1 block rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-stone-600">
              Budget (₹)
              <input
                type="number"
                min={100}
                step={50}
                value={draft.budget}
                onChange={(e) => setDraft({ ...draft, budget: Number(e.target.value) || 500 })}
                className="mt-1 block w-28 rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
              />
            </label>

            <div className="text-xs font-medium text-stone-600">
              Allergens
              <div className="mt-1 flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => {
                  const active = draft.allergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${
                        active
                          ? "border-amber-500 bg-amber-100 font-semibold text-amber-900"
                          : "border-stone-300 bg-white text-stone-600 hover:bg-stone-100"
                      }`}
                    >
                      {a}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => {
                onApply(draft);
                setOpen(false);
              }}
              className="rounded-lg bg-orange-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {loading ? "Applying..." : "Apply & Start Fresh Session"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}