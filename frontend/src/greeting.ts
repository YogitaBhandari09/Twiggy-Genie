import type { GreetingResponse } from "./types";

export type LanguagePreference = "English" | "Hinglish" | "Hindi";

export const LANGUAGE_TO_VOICE: Record<LanguagePreference, "en-IN" | "hi-IN" | "en-US"> = {
  English: "en-IN",
  Hinglish: "en-US",
  Hindi: "hi-IN",
};

const ENGLISH_BY_WINDOW: Record<string, string> = {
  breakfast: "Hey foodie! What are you craving for breakfast today?",
  lunch: "Hey foodie! What are you craving for lunch today?",
  "chai-time": "Hey foodie! What are you craving for chai-time today?",
  dinner: "Hey foodie! What are you craving for dinner tonight?",
  "late-night": "Hey foodie! What are you craving for a late-night bite?",
};

const DEFAULT_ENGLISH = "Hey foodie! What are you craving today?";
const HINGLISH_GREETING = "Namaste! Aaj kya khane ka mood hai?";

function localMealWindow(): string {
  const hour = new Date(
    Date.now() + (5.5 * 60 + new Date().getTimezoneOffset()) * 60_000
  ).getUTCHours();
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "chai-time";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late-night";
}

/**
 * Builds a natural, identity-free greeting from the backend's meal window.
 * Never reuses the raw backend greeting string (which contains "Eval User <hex>",
 * profile metadata, and weather text already shown in the header).
 */
export function naturalGreeting(
  response: GreetingResponse | null,
  language: LanguagePreference
): string {
  if (language !== "English") return HINGLISH_GREETING;
  const windowKey = response?.meal_window?.trim().toLowerCase() || localMealWindow();
  return ENGLISH_BY_WINDOW[windowKey] ?? DEFAULT_ENGLISH;
}

/** Defensive scrub so no internal identities ever leak into the main chat view. */
export function scrubInternalIdentity(text: string): string {
  return text
    .replace(/Eval User\s+[0-9a-f]{6,}/gi, "foodie")
    .replace(/\beval_[0-9a-f]{6,}@twiggy\.local\b/gi, "")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "")
    .replace(/\bweb_\d{6,}\b/g, "")
    .replace(/\b(?:usr|sess|session|conf|grp|ord)_[A-Za-z0-9_-]{4,}\b/g, "")
    .replace(/\b[0-9a-f]{12,}\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
