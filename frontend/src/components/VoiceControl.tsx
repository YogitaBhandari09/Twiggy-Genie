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

function pickVoice(
  voices: SpeechSynthesisVoice[],
  speakLang: LangCode
): SpeechSynthesisVoice | undefined {
  const target = speakLang.toLowerCase().replace("_", "-");
  const language = target.slice(0, 2);
  const exact = voices.find((v) => (v.lang || "").toLowerCase().replace("_", "-") === target);
  if (exact) return exact;
  const sameLanguage = voices.filter((v) =>
    (v.lang || "").toLowerCase().replace("_", "-").startsWith(language)
  );
  // Prefer local service voices for instant, offline playback.
  return (
    sameLanguage.find((v) => v.localService && /india|^in\b/i.test(v.lang)) ||
    sameLanguage.find((v) => v.localService) ||
    sameLanguage[0]
  );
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

    const stopSpeaking = useCallback(() => {
      // Invalidate any utterance waiting on voices, then clear the browser queue.
      speechSeqRef.current += 1;
      const synth = (window as any).speechSynthesis;
      if (synth) {
        try {
          synth.cancel();
        } catch {
          /* ignore */
        }
      }
      setSpeaking(false);
    }, []);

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

        const seq = ++speechSeqRef.current;
        // Cancel stale speech only right before starting a new utterance.
        try {
          synth.cancel();
        } catch {
          /* ignore */
        }
        setSpeaking(false);

        const doSpeak = () => {
          if (seq !== speechSeqRef.current) return;
          try {
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = speakLang;
            utterance.rate = 1.0;
            utterance.volume = 1.0;
            const voice = pickVoice(voicesRef.current, speakLang);
            if (voice) utterance.voice = voice;
            utterance.onstart = () => {
              if (seq === speechSeqRef.current) setSpeaking(true);
            };
            utterance.onend = () => {
              if (seq === speechSeqRef.current) setSpeaking(false);
            };
            utterance.onerror = () => {
              if (seq === speechSeqRef.current) setSpeaking(false);
            };
            synthRef.current = synth;
            synth.speak(utterance);
          } catch {
            setSpeaking(false);
          }
        };

        const existing = synth.getVoices?.() || [];
        if (existing.length) {
          voicesRef.current = existing;
          doSpeak();
          return;
        }

        // Voices are loaded asynchronously in Chrome/Edge: wait for voiceschanged
        // (with a short fallback) so we pick en-IN / hi-IN / en-US reliably.
        let timer: number | null = null;
        const onVoices = () => {
          if (timer !== null) window.clearTimeout(timer);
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
        timer = window.setTimeout(onVoices, 350);
      },
      [voiceSupported]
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
