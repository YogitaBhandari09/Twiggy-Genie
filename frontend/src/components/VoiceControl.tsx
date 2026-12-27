import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

type LangCode = "en-IN" | "hi-IN" | "en-US";

const LANG_OPTIONS: Array<{ value: LangCode; label: string }> = [
  { value: "en-IN", label: "English" },
  { value: "hi-IN", label: "हिन्दी (Hindi)" },
  { value: "en-US", label: "Hinglish" },
];

// Pause after the last recognized word before auto-sending the transcribed turn.
const SILENCE_DEBOUNCE_MS = 1700;

interface VoiceRef {
  speak: (text: string, lang?: LangCode, force?: boolean) => void;
  stop: () => void;
  cancelPending: () => void;
}

// Strong transliterated Hindi/Urdu discourse markers (not generic menu words
// like "Paneer" or "Dosa", which also appear in clean English replies).
const HINGLISH_MARKERS = /\b(?:kya|kaise|hai|hain|haan|nahi|nahin|karo|karna|kare|kar\s?do|kar\s?dun|kar\s?doon|karun|chahiye|mujhe|mere|mera|batao|bataye|dikhao|dikha\s?do|aap|tum|thoda|thodi|bahut|accha|achha|theek|shayad|zaroor|bilkul|abhi|aaj|kal|mein|ko|se|ka|ki|ke|wala|wali|zyada|zada|aur|bhi|dijiye|dido|le\s?lo|sahi|dhanyavaad|shukriya)\b/gi;

/** Detect the language of the actual text to speak rather than trusting the mic locale. */
export function detectSpeechLanguage(text: string, preferred?: LangCode): "hi-IN" | "en-IN" {
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";
  const hits = new Set(text.toLowerCase().match(HINGLISH_MARKERS) || []);
  if (hits.size >= 2) return "hi-IN";
  if (hits.size === 1 && (preferred === "hi-IN" || preferred === "en-US")) return "hi-IN";
  return "en-IN";
}

function voiceLang(voice: SpeechSynthesisVoice): string {
  return (voice.lang || "").toLowerCase().replace("_", "-");
}

/** Higher score = better voice for the detected language.
 *  Natural/Online/Neural > Google > any exact-locale > fallback.
 *  Offline/local system voices lose whenever a Natural/Google voice exists. */
function scoreVoice(voice: SpeechSynthesisVoice, lang: "hi-IN" | "en-IN"): number {
  const vlang = voiceLang(voice);
  const name = voice.name || "";
  const natural = /\b(natural|online|neural)\b/i.test(name);
  const google = /\bgoogle\b/i.test(name);
  const offlinePenalty = voice.localService && !natural && !google ? -5 : 0;

  if (lang === "hi-IN") {
    if (vlang === "hi-in") {
      if (natural) return 100 + (/swara|madhur/i.test(name) ? 2 : 0) + offlinePenalty;
      if (google || /हिन्दी|hindi/i.test(name)) return 90 + offlinePenalty;
      return 70 + offlinePenalty;
    }
    if (vlang.startsWith("hi")) return 60 + offlinePenalty;
    if (vlang === "en-in") return 40 + (natural ? 5 : 0) + offlinePenalty;
    if (vlang.startsWith("en")) return 20 + offlinePenalty;
    return -10;
  }

  // English / en-IN: Natural/Neural en-IN -> Google en-IN/GB/US -> any en-IN -> en-US
  if (vlang === "en-in") {
    if (natural) return 100 + (/neerja/i.test(name) ? 2 : 0) + offlinePenalty;
    if (google) return 90 + offlinePenalty;
    return 60 + offlinePenalty;
  }
  if (google && vlang === "en-gb") return 80 + offlinePenalty;
  if (google && vlang === "en-us") return 78 + offlinePenalty;
  if (google && vlang.startsWith("en")) return 76 + offlinePenalty;
  if (vlang === "en-us") return 40 + (natural ? 5 : 0) + offlinePenalty;
  if (vlang.startsWith("en")) return 20 + offlinePenalty;
  return -10;
}

export function pickVoice(
  voices: SpeechSynthesisVoice[],
  text: string,
  preferred?: LangCode
): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const lang = detectSpeechLanguage(text, preferred);
  const prefix = lang.slice(0, 2);
  return voices
    .filter((v) => voiceLang(v).startsWith(prefix) || voiceLang(v).startsWith("en"))
    .sort((a, b) => scoreVoice(b, lang) - scoreVoice(a, lang))[0];
}

interface Props {
  onResult: (text: string, autoSend?: boolean) => void;
  disabled?: boolean;
  lang?: LangCode;
  voiceOutputEnabled: boolean;
  onToggleVoiceOutput: () => void;
}

const VoiceControl = forwardRef<VoiceRef, Props>(
  (
    {
      onResult,
      disabled = false,
      lang = "en-IN",
      voiceOutputEnabled,
      onToggleVoiceOutput,
    },
    ref
  ) => {
    const [listening, setListening] = useState(false);
    const [supported, setSupported] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [voiceSupported, setVoiceSupported] = useState<boolean | null>(null);
    const [speaking, setSpeaking] = useState(false);

    const recognitionRef = useRef<any>(null);
    const synthRef = useRef<any>(null);
    const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
    const speechSeqRef = useRef(0);
    const speechStartTimerRef = useRef<number | null>(null);
    const speechResumeTimerRef = useRef<number | null>(null);
    const voiceWaitTimerRef = useRef<number | null>(null);
    const silenceTimerRef = useRef<number | null>(null);
    const committedRef = useRef("");
    const interimRef = useRef("");
    const autoSentRef = useRef(false);
    const manualStopRef = useRef(false);
    const onResultRef = useRef(onResult);
    const disabledRef = useRef(disabled);
    const voiceOutputEnabledRef = useRef(voiceOutputEnabled);

    useEffect(() => {
      onResultRef.current = onResult;
      disabledRef.current = disabled;
      voiceOutputEnabledRef.current = voiceOutputEnabled;
    }, [onResult, disabled, voiceOutputEnabled]);

    const clearSilenceTimer = useCallback(() => {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
    }, []);

    const resetTranscript = useCallback(() => {
      clearSilenceTimer();
      committedRef.current = "";
      interimRef.current = "";
      autoSentRef.current = false;
    }, [clearSilenceTimer]);

    const stopListening = useCallback(() => {
      manualStopRef.current = true;
      clearSilenceTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      setListening(false);
    }, [clearSilenceTimer]);

    const cancelPending = useCallback(() => {
      manualStopRef.current = true;
      resetTranscript();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          try {
            recognitionRef.current.stop();
          } catch {
            /* ignore */
          }
        }
        recognitionRef.current = null;
      }
      setListening(false);
    }, [resetTranscript]);

    const clearSpeechTimers = useCallback(() => {
      for (const timer of [speechStartTimerRef, speechResumeTimerRef, voiceWaitTimerRef]) {
        if (timer.current !== null) {
          window.clearTimeout(timer.current);
          timer.current = null;
        }
      }
    }, []);

    const stopSpeaking = useCallback(() => {
      // Invalidate any queued/replay utterance, clear pending timers, then clear the browser queue.
      speechSeqRef.current += 1;
      clearSpeechTimers();
      const synth = (window as any).speechSynthesis;
      if (synth) {
        try {
          synth.cancel();
        } catch {
          /* ignore */
        }
      }
      setSpeaking(false);
    }, [clearSpeechTimers]);

    const autoSendTranscript = useCallback(() => {
      clearSilenceTimer();
      if (autoSentRef.current || manualStopRef.current) return;
      const text = `${committedRef.current} ${interimRef.current}`.trim();
      if (!text) return;
      autoSentRef.current = true;
      committedRef.current = "";
      interimRef.current = "";
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      setListening(false);
      onResultRef.current(text, true);
    }, [clearSilenceTimer]);

    // Detect Web Speech API availability + warm up the TTS voice list
    useEffect(() => {
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;
      setSupported(!!SpeechRecognition);
      const synth = (window as any).speechSynthesis;
      setVoiceSupported(!!synth);
      if (!SpeechRecognition) {
        setError("Voice not supported in this browser — typing still works.");
      }
      if (!synth) return;
      const loadVoices = () => {
        try {
          const list = synth.getVoices?.() || [];
          if (list.length) voicesRef.current = list;
        } catch {
          /* ignore */
        }
      };
      loadVoices();
      try {
        synth.addEventListener?.("voiceschanged", loadVoices);
      } catch {
        /* older browsers may not support this event */
      }
      return () => {
        try {
          synth.removeEventListener?.("voiceschanged", loadVoices);
        } catch {
          /* ignore */
        }
      };
    }, []);

    // Cleanup on unmount: stop listening, clear the debounce timer and cancel speech.
    useEffect(() => {
      return () => {
        cancelPending();
        stopSpeaking();
      };
    }, [cancelPending, stopSpeaking]);

    const startListening = useCallback(() => {
      if (disabledRef.current || listening) return;
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) return;

      // Cancel anything currently being spoken before opening the mic.
      stopSpeaking();
      resetTranscript();
      manualStopRef.current = false;

      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = lang;

      recognition.onstart = () => {
        setListening(true);
        setError(null);
      };

      recognition.onresult = (event: any) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0]?.transcript ?? "";
          if (event.results[i].isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }
        committedRef.current = `${committedRef.current} ${finalChunk}`.trim();
        interimRef.current = interimChunk.trim();
        const visible = `${committedRef.current} ${interimRef.current}`.trim();

        if (visible) {
          onResultRef.current(visible, false);
          clearSilenceTimer();
          silenceTimerRef.current = window.setTimeout(
            autoSendTranscript,
            SILENCE_DEBOUNCE_MS
          );
        }
      };

      recognition.onerror = (event: any) => {
        clearSilenceTimer();
        const err = event.error;
        if (err === "not-allowed" || err === "service-not-allowed") {
          setError("Microphone permission denied — type instead.");
        } else if (err === "no-speech") {
          setError("No speech detected — try again.");
        } else if (err === "audio-capture") {
          setError("No microphone found — type instead.");
        } else if (err !== "aborted" && err !== "no-speech") {
          setError(`Voice error: ${err}`);
        }
        stopListening();
      };

      recognition.onend = () => {
        clearSilenceTimer();
        setListening(false);
        recognitionRef.current = null;
        const text = `${committedRef.current} ${interimRef.current}`.trim();
        if (!manualStopRef.current && !autoSentRef.current && text) {
          // Browser ended the session with a final transcript before the debounce fired.
          autoSentRef.current = true;
          resetTranscript();
          onResultRef.current(text, true);
        } else {
          resetTranscript();
        }
        manualStopRef.current = false;
      };

      try {
        recognition.start();
      } catch {
        resetTranscript();
        setListening(false);
        setError("Could not start voice input — type instead.");
      }
    }, [
      listening,
      lang,
      clearSilenceTimer,
      resetTranscript,
      stopListening,
      stopSpeaking,
      autoSendTranscript,
    ]);

    // Text-to-speech: called only on completed voice turns or explicit Replay.
    const speakText = useCallback(
      (text: string, speakLang: LangCode, force = false) => {
        if (!voiceSupported || (!force && !voiceOutputEnabledRef.current) || !text) return;
        const synth = (window as any).speechSynthesis;
        if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;

        clearSpeechTimers();
        const seq = ++speechSeqRef.current;
        const cancelAt = Date.now();
        // Cancel stale speech only right before starting a new utterance.
        try {
          synth.cancel();
        } catch {
          /* ignore */
        }
        setSpeaking(false);

        // Detect the language of the actual reply text, not just the selected mic locale.
        const detected = detectSpeechLanguage(text, speakLang);
        const finish = () => {
          if (speechResumeTimerRef.current !== null) {
            window.clearTimeout(speechResumeTimerRef.current);
            speechResumeTimerRef.current = null;
          }
          if (seq === speechSeqRef.current) setSpeaking(false);
        };

        // Chromium can clip/stutter the first syllables if speak() runs immediately
        // after cancel(), so wait ~80ms before starting the new utterance.
        const doSpeak = () => {
          if (seq !== speechSeqRef.current) return;
          const waitMs = Math.max(0, 80 - (Date.now() - cancelAt));
          speechStartTimerRef.current = window.setTimeout(() => {
            speechStartTimerRef.current = null;
            if (seq !== speechSeqRef.current) return;
            try {
              const utterance = new SpeechSynthesisUtterance(text);
              const voice = pickVoice(voicesRef.current, text, speakLang);
              utterance.lang = voice?.lang || detected;
              utterance.rate = 0.96;
              utterance.pitch = 1.0;
              utterance.volume = 1.0;
              if (voice) utterance.voice = voice;
              utterance.onstart = () => {
                if (seq === speechSeqRef.current) setSpeaking(true);
              };
              utterance.onend = finish;
              utterance.onerror = finish;
              synthRef.current = synth;
              synth.speak(utterance);
              // Chromium occasionally leaves speechSynthesis paused after cancel().
              speechResumeTimerRef.current = window.setTimeout(() => {
                speechResumeTimerRef.current = null;
                if (seq !== speechSeqRef.current) return;
                try {
                  if (synth.paused === true) synth.resume();
                } catch {
                  /* ignore */
                }
              }, 200);
            } catch {
              finish();
            }
          }, waitMs);
        };

        const existing = synth.getVoices?.() || [];
        if (existing.length) {
          voicesRef.current = existing;
          doSpeak();
          return;
        }

        // Voices are loaded asynchronously in Chrome/Edge: wait for voiceschanged
        // (with a short fallback) so Natural/Google en-IN / hi-IN voices are ready.
        const onVoices = () => {
          if (voiceWaitTimerRef.current !== null) {
            window.clearTimeout(voiceWaitTimerRef.current);
            voiceWaitTimerRef.current = null;
          }
          try {
            synth.removeEventListener?.("voiceschanged", onVoices);
          } catch {
            /* ignore */
          }
          const loaded = synth.getVoices?.() || [];
          if (loaded.length) voicesRef.current = loaded;
          doSpeak();
        };
        try {
          synth.addEventListener?.("voiceschanged", onVoices);
        } catch {
          /* ignore */
        }
        voiceWaitTimerRef.current = window.setTimeout(onVoices, 350);
      },
      [voiceSupported, clearSpeechTimers]
    );

    useImperativeHandle(ref, () => ({
      speak: (text: string, speakLang?: LangCode, force?: boolean) => {
        speakText(text, speakLang ?? lang, force);
      },
      stop: stopSpeaking,
      cancelPending,
    }));

    const micClass = listening
      ? "bg-red-100 text-red-700 animate-pulse border border-red-200"
      : disabled || !supported
      ? "bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed"
      : "bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200";

    const handleClick = () => {
      if (listening) {
        stopListening();
      } else {
        startListening();
      }
    };

    if (supported === false) {
      return <span className="text-[10px] text-stone-400">voice unavailable</span>;
    }

    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={disabled || !supported}
          onClick={handleClick}
          aria-label={listening ? "Stop listening" : "Start voice input"}
          title={listening ? "Listening… pauses auto-send after ~1.7s" : "Click to speak — sends after a short pause"}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${micClass}`}
        >
          {listening ? (
            <span className="flex items-center gap-1">
              <span className="animate-pulse">*</span>
              Listening…
            </span>
          ) : (
            <span className="mr-1">Mic</span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleVoiceOutput}
          aria-pressed={voiceOutputEnabled}
          aria-label={voiceOutputEnabled ? "Mute spoken replies" : "Enable spoken replies"}
          title={voiceOutputEnabled ? "Spoken replies on — click to mute" : "Spoken replies muted — click to enable"}
          className={`rounded-full px-2.5 py-1.5 text-[11px] font-medium border transition ${
            voiceOutputEnabled
              ? "bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200"
              : "bg-stone-50 text-stone-400 border-stone-200 line-through"
          }`}
        >
          Voice {voiceOutputEnabled ? "on" : "off"}
        </button>

        {speaking && (
          <button
            type="button"
            onClick={stopSpeaking}
            aria-label="Stop speaking"
            title="Stop speaking now"
            className="rounded-full bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-orange-600"
          >
            Stop speaking
          </button>
        )}

        {error && (
          <span className="text-[10px] text-red-600" title={error}>
            {error}
          </span>
        )}
      </div>
    );
  }
);

export default VoiceControl;
export { LANG_OPTIONS };
export type { LangCode, VoiceRef };
