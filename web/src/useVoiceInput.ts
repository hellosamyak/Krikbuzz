import { useCallback, useEffect, useRef, useState } from 'react';
import { getSpeechRecognizerFactory, VoiceInput } from './voiceInput';

export function useVoiceInput(onTranscript: (transcript: string) => void) {
  const [supported] = useState(() => getSpeechRecognizerFactory() !== null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<VoiceInput | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    const factory = getSpeechRecognizerFactory();
    if (!factory) return;
    const controller = new VoiceInput(factory, {
      onTranscript: (transcript) => onTranscriptRef.current(transcript),
      onListeningChange: setListening,
      onError: setError,
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const toggle = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (controller.isListening) controller.stop();
    else controller.start();
  }, []);

  return { supported, listening, error, toggle };
}
