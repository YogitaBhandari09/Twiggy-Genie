import { useEffect, useState } from "react";
import type { LanguagePreference } from "../greeting";
import type { DietType, EvalProfile, WeatherContext } from "../types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "shellfish", "soy", "tree_nut", "egg"];
const DIETS: DietType[] = ["veg", "jain", "eggetarian", "nonveg"];
const LANGUAGES: LanguagePreference[] = ["English", "Hinglish", "Hindi"];

interface Props {
  profile: EvalProfile;
  loading: boolean;
  onApply: (next: EvalProfile) => void;
  weather: WeatherContext | null;
  language: LanguagePreference;
  onLanguageChange: (next: LanguagePreference) => void;
  voiceOutputEnabled: boolean;
  onToggleVoiceOutput: () => void;
}

export function ProfileBar({
  profile,
  loading,
  onApply,
  weather,
  language,
  onLanguageChange,
  voiceOutputEnabled,
  onToggleVoiceOutput,
}: Props) {
  const [draft, setDraft] = useState<EvalProfile>(profile);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const toggleAllergen = (a: string) => {
    setDraft((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a],
    }));
  };

  const applyAndClose = () => {
    onApply(draft);
    setOpen(false);
  };

  return (
    <div className="border-b border-orange-100 bg-white shadow-sm">
      <div className="mx-auto flex min-h-[64px] max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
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
          aria-expanded={open}
          aria-label="Open profile and settings"
          className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50/70 px-3 py-1.5 text-xs font-semibold text-orange-800 shadow-sm transition hover:border-orange-400 hover:bg-orange-100"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>{open ? "Close Settings" : "Profile / Settings"}</span>
        </button>
      </div>

      {open && (
        <div className="border-t border-stone-200 bg-stone-50 px-4 py-4">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 md:grid-cols-3">
            {/* 1. Profile */}
            <section className="rounded-xl border border-stone-200 bg-white p-3.5">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-500">
                Profile
              </h2>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-xs font-medium text-stone-600">
                  City / Location
                  <select
                    value={draft.city}
                    onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-stone-600">
                  Diet
                  <select
                    value={draft.diet}
                    onChange={(e) => setDraft({ ...draft, diet: e.target.value as DietType })}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="mt-2.5 block text-xs font-medium text-stone-600">
                Budget (₹)
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={draft.budget}
                  onChange={(e) => setDraft({ ...draft, budget: Number(e.target.value) || 500 })}
                  className="mt-1 block w-32 rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm"
                />
              </label>
              <div className="mt-2.5 text-xs font-medium text-stone-600">
                Allergens
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                    const active = draft.allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-2 py-0.5 text-[11px] ${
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
                onClick={applyAndClose}
                className="mt-3.5 w-full rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
              >
                {loading ? "Applying..." : "Apply Profile"}
              </button>
            </section>

            {/* 2. Preferences */}
            <section className="rounded-xl border border-stone-200 bg-white p-3.5">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-500">
                Preferences
              </h2>
              <div className="text-xs font-medium text-stone-600">Language</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Language preference">
                {LANGUAGES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => onLanguageChange(option)}
                    aria-pressed={language === option}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      language === option
                        ? "border-orange-500 bg-orange-50 text-orange-700"
                        : "border-stone-300 bg-white text-stone-600 hover:bg-stone-100"
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-stone-400">
                Sets your greeting language and voice locale. Typed English always gets an English reply.
              </p>

              <div className="mt-4 text-xs font-medium text-stone-600">Voice replies</div>
              <button
                type="button"
                onClick={onToggleVoiceOutput}
                aria-pressed={voiceOutputEnabled}
                className={`mt-1.5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  voiceOutputEnabled
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-stone-300 bg-stone-50 text-stone-500"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${voiceOutputEnabled ? "bg-emerald-500" : "bg-stone-400"}`} />
                {voiceOutputEnabled ? "Voice on" : "Voice off"}
              </button>
              <p className="mt-2 text-[11px] leading-relaxed text-stone-400">
                Voice replies play only after mic-initiated turns. Use Replay on any reply to hear it once.
              </p>
            </section>

            {/* 3. Developer / Evaluation */}
            <section className="rounded-xl border border-stone-200 bg-white p-3.5">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-500">
                Developer / Evaluation
              </h2>
              <button
                type="button"
                disabled={loading}
                onClick={applyAndClose}
                className="w-full rounded-lg border border-stone-300 bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {loading ? "Generating..." : "Generate Test Token"}
              </button>
              <p className="mt-2.5 text-[11px] leading-relaxed text-amber-800">
                Starts a fresh isolated evaluation session. Your current chat, cart, and order status will be reset.
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
