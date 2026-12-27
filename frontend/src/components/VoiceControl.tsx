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

interface VoiceRef {
  speak: (text: string, lang?: LangCode) => void;
  stop: () => void;
}

interface Props {
  onResult: (text: string) => void;
  disabled?: boolean;
  lang?: LangCode;
}

const VoiceControl = forwardRef<VoiceRef, Props>(
  ({ onResult, disabled = false, lang = "en-IN" }, ref) => {
    const [listening, setListening] = useState(false);
    const [supported, setSupported] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [voiceSupported, setVoiceSupported] = useState<boolean | null>(null);
    const [speaking, setSpeaking] = useState(false);

    const recognitionRef = useRef<any>(null);
    const synthRef = useRef<any>(null);

    useImperativeHandle(ref, () => ({
      speak: (text: string, speakLang?: LangCode) => {
        speakText(text, speakLang ?? lang);
      },
      stop: stopSpeaking,
    }));

    // Detect Web Speech API availability
    useEffect(() => {
      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;
      setSupported(!!SpeechRecognition);
      setVoiceSupported(!!(window as any).speechSynthesis);
      if (!SpeechRecognition) {
        setError("Voice not supported in this browser — typing still works.");
      }
    }, []);

    const stopListening = useCallback(() => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          /* ignore */
        }
        recognitionRef.current = null;
      }
      setListening(false);
    }, []);

    const stopSpeaking = useCallback(() => {
      if (synthRef.current) {
        try {
          synthRef.current.cancel();
        } catch {
          /* ignore */
        }
      }
      setSpeaking(false);
    }, []);

    // Cleanup on unmount
    useEffect(() => {
      return () => {
        stopListening();
        stopSpeaking();
      };
    }, [stopListening, stopSpeaking]);

    const startListening = useCallback(() => {
      if (disabled || listening) return;
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) return;

      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = lang;

      recognition.onstart = () => {
        setListening(true);
        setError(null);
      };

      recognition.onresult = (event: any) => {
        let finalText = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalText += transcript;
          }
        }
        if (finalText.trim()) {
          onResult(finalText.trim());
        }
      };

      recognition.onerror = (event: any) => {
        const err = event.error;
        if (err === "not-allowed" || err === "service-not-allowed") {
          setError("Microphone permission denied — type instead.");
        } else if (err === "no-speech") {
          setError("No speech detected — try again.");
        } else if (err === "audio-capture") {
          setError("No microphone found — type instead.");
        } else {
          setError(`Voice error: ${err}`);
        }
        stopListening();
      };

      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };

      try {
        recognition.start();
      } catch {
        setListening(false);
        setError("Could not start voice input — type instead.");
      }
    }, [disabled, listening, lang, onResult, stopListening]);

    // Text-to-speech
    const speakText = useCallback(
      (text: string, speakLang: LangCode) => {
        if (!voiceSupported || !text) return;
        const synth = (window as any).speechSynthesis;
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = speakLang;
        utterance.rate = 1.0;
        utterance.volume = 1.0;
        const voices = synth.getVoices() || [];
        const match = voices.find(
          (v: any) => v.lang && v.lang.startsWith(speakLang.slice(0, 2)),
        );
        if (match) utterance.voice = match;
        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        utterance.onerror = () => setSpeaking(false);
        synth.speak(utterance);
        synthRef.current = synth;
      },
      [voiceSupported],
    );

    const micClass = listening
      ? "bg-red-100 text-red-700 animate-pulse border border-red-200"
      : disabled || !supported
      ? "bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed"
      : "bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200";
    const speakerClass = speaking
      ? "bg-orange-100 text-orange-700 border border-orange-200"
      : disabled || !voiceSupported
      ? "bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed"
      : "bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200";

    const handleClick = () => {
      if (listening) {
        stopListening();
      } else {
        startListening();
      }
    };

    if (supported === false) {
      return (
        <span className="text-[10px] text-stone-400">voice unavailable</span>
      );
    }

    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={disabled || !supported}
          onClick={handleClick}
          aria-label={listening ? "Stop listening" : "Start voice input"}
          title={listening ? "Listening…" : "Hold to speak"}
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
          disabled={disabled || !voiceSupported}
          onClick={() => {
            // speak is triggered imperatively by parent via ref
          }}
          aria-label="Speak reply"
          title="Speak assistant reply"
          className={`rounded-full px-3 py-1.5 text-xs transition ${speakerClass}`}
        >
          {speaking ? "* Speaking…" : "*"}
        </button>

        <label className="text-[10px] text-stone-500 flex items-center gap-1">
          <span>Lang:</span>
          <select
            value={lang}
            onChange={() => {
              // language is controlled by parent via lang prop
            }}
            disabled
            className="rounded-md border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] outline-none"
          >
            {LANG_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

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
