export const SPEECH_LANG = 'en-IN';

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognizerLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognizerFactory = () => SpeechRecognizerLike;

type SpeechRecognitionConstructor = new () => SpeechRecognizerLike;

interface SpeechWindow {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export function getSpeechRecognizerFactory(): SpeechRecognizerFactory | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as unknown as SpeechWindow;
  const Ctor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  return Ctor ? () => new Ctor() : null;
}

/** Web Speech transcripts are capped at 200 chars to match the question field. */
export function finalTranscript(event: SpeechRecognitionEventLike): string {
  let text = '';
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const result = event.results[i];
    text += result?.[0]?.transcript ?? '';
  }
  return text.trim().slice(0, 200);
}

export function speechErrorMessage(code: string): string | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow access in your browser settings and try again.';
    case 'no-speech':
      return 'No speech was detected. Try again.';
    case 'audio-capture':
      return 'No microphone was found. Type your question instead.';
    case 'network':
      return 'Voice recognition is unavailable right now. Type your question instead.';
    case 'aborted':
    case 'interrupted':
      return null;
    default:
      return 'Voice input failed. Type your question or try again.';
  }
}

export interface VoiceInputCallbacks {
  onTranscript: (transcript: string) => void;
  onListeningChange: (listening: boolean) => void;
  onError: (message: string | null) => void;
}

/** Wraps a SpeechRecognition instance; the caller decides when to submit. */
export class VoiceInput {
  private recognizer: SpeechRecognizerLike | null = null;
  private listening = false;

  constructor(
    private readonly createRecognizer: SpeechRecognizerFactory,
    private readonly callbacks: VoiceInputCallbacks,
  ) {}

  get isListening(): boolean {
    return this.listening;
  }

  start(): void {
    if (this.listening) return;
    let recognizer: SpeechRecognizerLike;
    try {
      recognizer = this.createRecognizer();
    } catch {
      this.callbacks.onError('Voice input is unavailable. Type your question instead.');
      return;
    }

    recognizer.lang = SPEECH_LANG;
    recognizer.continuous = false;
    recognizer.interimResults = false;
    recognizer.maxAlternatives = 1;
    this.recognizer = recognizer;
    this.listening = true;
    this.callbacks.onError(null);
    this.callbacks.onListeningChange(true);

    recognizer.onresult = (event) => {
      const transcript = finalTranscript(event);
      if (transcript) this.callbacks.onTranscript(transcript);
    };
    recognizer.onerror = (event) => {
      const message = speechErrorMessage(event.error);
      if (message) this.callbacks.onError(message);
      this.finish();
    };
    recognizer.onend = () => {
      if (this.recognizer !== recognizer) return;
      this.recognizer = null;
      this.listening = false;
      this.callbacks.onListeningChange(false);
    };

    try {
      recognizer.start();
    } catch (error) {
      this.listening = false;
      this.recognizer = null;
      this.callbacks.onListeningChange(false);
      this.callbacks.onError(
        error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
          ? speechErrorMessage('not-allowed')
          : 'Could not start voice input. Type your question instead.',
      );
    }
  }

  stop(): void {
    try {
      this.recognizer?.stop();
    } catch {
      this.finish();
    }
  }

  dispose(): void {
    const recognizer = this.recognizer;
    this.recognizer = null;
    this.listening = false;
    if (!recognizer) return;
    recognizer.onresult = null;
    recognizer.onerror = null;
    recognizer.onend = null;
    try {
      recognizer.abort();
    } catch {
      // Nothing to clean up.
    }
  }

  private finish(): void {
    this.recognizer = null;
    this.listening = false;
    this.callbacks.onListeningChange(false);
  }
}
