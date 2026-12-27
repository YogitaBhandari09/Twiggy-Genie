/**
 * Turns an assistant markdown reply into a short, natural phrase for TTS.
 * Pure frontend helper: no network calls, no LLM tokens, no side effects.
 * The full reply always stays in the chat bubble.
 */
const MAX_CHARS = 180;

function ensureTerminal(text: string): string {
  const clean = text.trim();
  if (!clean) return "";
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

/** Cap cleanly at MAX_CHARS on a full sentence or word boundary (never mid-word). */
function clamp(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_CHARS) return ensureTerminal(clean);

  const windowText = clean.slice(0, MAX_CHARS);
  const sentenceBoundary = Math.max(
    windowText.lastIndexOf(". "),
    windowText.lastIndexOf("! "),
    windowText.lastIndexOf("? ")
  );
  if (sentenceBoundary >= Math.floor(MAX_CHARS * 0.55)) {
    return ensureTerminal(windowText.slice(0, sentenceBoundary + 1).trim());
  }

  const lastSpace = windowText.lastIndexOf(" ");
  const cut = lastSpace > Math.floor(MAX_CHARS * 0.5) ? windowText.slice(0, lastSpace) : windowText;
  return ensureTerminal(cut.replace(/[,;:\s]+$/, ""));
}

export function toSpokenSummary(markdownText: string): string {
  if (!markdownText || !markdownText.trim()) return "";

  const cleaned = markdownText
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
    .replace(/<\/?untrusted_restaurant_data>/gi, " ")
    .replace(/\b(?:R\d{3}|D\d{4}|(?:conf|grp|ord|usr|u|m|s)_[A-Za-z0-9_-]+)\b/g, " ")
    // Speech-friendly conversions before markdown/punctuation stripping.
    .replace(/₹\s?(\d[\d,]*(?:\.\d+)?)/g, (_m, n: string) => `${n.replace(/,/g, "")} rupees`)
    .replace(/~\s?(\d+)\s?(?:mins?|minutes?)\b/gi, "about $1 minutes")
    .replace(/(\d+(?:\.\d+)?)\s*\/\s*(\d+)\b/g, "$1 out of $2")
    .replace(/\b(\d+)\s?(?:mins?|minutes?)\b/gi, "$1 minutes")
    .replace(/\b(\d+)\s?(?:hrs?|hours?)\b/gi, "$1 hours")
    .replace(/[`*_~#>]/g, " ")
    // Strip bullets and list numbers (inline or line-start) without touching decimals like 4.5.
    .replace(/(^|[\s.;:])(?:[-*+•◦]|\d{1,2}[.)])(?=\s+[A-Za-z*])/g, "$1")
    .replace(/[—–\-()|/]/g, " ")
    .replace(/\s+at\s+(?=[,.;]|$)/gi, " ")
    .replace(/\b(at|for|with|of|in|to|from|by)\s*(?=[,.;:]|$)/gi, "")
    .replace(/[,;]\s*[,;]+/g, ",")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  // Split on sentence-ending punctuation followed by whitespace so decimals
  // like "4.5" stay inside their sentence.
  const sentences = cleaned
    .replace(/([.!?])\s+/g, "$1\n")
    .split("\n")
    .map((s) => s.trim().replace(/[,;:\s]+$/, ""))
    .filter(Boolean);

  let chosen = "";
  for (const sentence of sentences.slice(0, 2)) {
    const candidate = chosen ? `${chosen} ${sentence}` : sentence;
    if (candidate.length <= MAX_CHARS) {
      chosen = candidate;
    } else if (!chosen) {
      chosen = clamp(sentence);
      break;
    } else {
      break;
    }
  }

  return clamp(chosen || cleaned);
}
