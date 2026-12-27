/**
 * Turns an assistant markdown reply into a short, natural phrase for TTS.
 * Pure frontend helper: no network calls, no LLM tokens, no side effects.
 * The full reply always stays in the chat bubble.
 */
const MAX_CHARS = 140;
const MAX_WORDS = 20;

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function clamp(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_CHARS && wordCount(clean) <= MAX_WORDS && /[.!?]$/.test(clean)) {
    return clean;
  }

  const words = clean.split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (const word of words) {
    const next = length + (kept.length ? 1 : 0) + word.length;
    if (kept.length >= MAX_WORDS || next > MAX_CHARS) break;
    kept.push(word);
    length = next;
  }

  if (kept.length === 0) return clean.slice(0, MAX_CHARS).trim();
  let result = kept.join(" ").replace(/[,;:\s]+$/, "");
  if (!/[.!?]$/.test(result)) result += ".";
  return result;
}

export function toSpokenSummary(markdownText: string): string {
  if (!markdownText || !markdownText.trim()) return "";

  const cleaned = markdownText
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
    .replace(/<\/?untrusted_restaurant_data>/gi, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+•◦]|\d+[.)])\s+/gm, "")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/\*/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:R\d{3}|D\d{4}|(?:conf|grp|ord|usr|u|m|s)_[A-Za-z0-9_-]+)\b/g, " ")
    .replace(/\s*[—–]{1,}\s*/g, ", ")
    .replace(/[|[\]{}<>\/?]/g, " ")
    .replace(/\s+at\s+(?=[,.;]|$)/gi, " ")
    .replace(/\b(at|for|with|of|in|to|from|by)\s*(?=[,.;:]|$)/gi, "")
    .replace(/[,;]\s*[,;]+/g, ",")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  // Split on sentence-ending punctuation followed by whitespace, so decimals
  // like "4.5" stay inside their sentence.
  const sentences = cleaned
    .replace(/([.!?])\s+/g, "$1\n")
    .split("\n")
    .map((s) => s.trim().replace(/[,;:\s]+$/, ""))
    .filter(Boolean);

  let chosen = "";
  for (const sentence of sentences.slice(0, 2)) {
    const candidate = chosen ? `${chosen} ${sentence}` : sentence;
    if (wordCount(candidate) <= MAX_WORDS && candidate.length <= MAX_CHARS) {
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
