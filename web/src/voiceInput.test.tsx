import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskPanel, VoiceButton } from './FanPanels';
import {
  finalTranscript,
  getSpeechRecognizerFactory,
  SPEECH_LANG,
  speechErrorMessage,
  VoiceInput,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionResultLike,
  type SpeechRecognizerLike,
} from './voiceInput';

class MockRecognizer implements SpeechRecognizerLike {
  lang = '';
  continuous = true;
  interimResults = true;
  maxAlternatives = 5;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  startError: Error | null = null;

  start() {
    this.started += 1;
    if (this.startError) throw this.startError;
  }

  stop() {
    this.stopped += 1;
  }

  abort() {
    this.aborted += 1;
  }

  emitTranscript(text: string) {
    const result: SpeechRecognitionResultLike = {
      isFinal: true,
      length: 1,
      0: { transcript: text },
    };
    this.onresult?.({ resultIndex: 0, results: [result] });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitEnd() {
    this.onend?.();
  }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('Ask voice input with a mocked recognizer', () => {
  it('detects browser support and hides the mic when unsupported', () => {
    expect(getSpeechRecognizerFactory()).toBeNull();
    const unsupported = renderToStaticMarkup(
      <AskPanel session={null} onRequestAuth={() => {}} />,
    );
    expect(unsupported).not.toContain('button-voice');

    (globalThis as { window?: unknown }).window = {};
    expect(getSpeechRecognizerFactory()).toBeNull();

    (globalThis as { window?: unknown }).window = {
      webkitSpeechRecognition: MockRecognizer,
    };
    expect(getSpeechRecognizerFactory()).not.toBeNull();

    (globalThis as { window?: unknown }).window = {
      SpeechRecognition: MockRecognizer,
    };
    const supported = renderToStaticMarkup(
      <AskPanel session={{ token: 't', user: { id: '1', email: 'a@b.c', name: 'A', role: 'fan' } }} onRequestAuth={() => {}} />,
    );
    expect(supported).toContain('aria-label="Speak your question"');
    expect(supported).toContain('aria-pressed="false"');
  });

  it('configures en-IN, reports listening and fills the transcript without submitting', () => {
    const recognizer = new MockRecognizer();
    const onTranscript = vi.fn();
    const onListeningChange = vi.fn();
    const onError = vi.fn();
    const voice = new VoiceInput(() => recognizer, { onTranscript, onListeningChange, onError });

    voice.start();
    expect(recognizer.lang).toBe(SPEECH_LANG);
    expect(SPEECH_LANG).toBe('en-IN');
    expect(recognizer.continuous).toBe(false);
    expect(recognizer.interimResults).toBe(false);
    expect(voice.isListening).toBe(true);
    expect(onListeningChange).toHaveBeenLastCalledWith(true);

    recognizer.emitTranscript('How many runs did Aarav Mehta score?');
    expect(onTranscript).toHaveBeenCalledWith('How many runs did Aarav Mehta score?');
    expect(finalTranscript({ resultIndex: 0, results: [{
      isFinal: true, length: 1, 0: { transcript: '  What is the score?  ' },
    }] })).toBe('What is the score?');

    voice.stop();
    expect(recognizer.stopped).toBe(1);

    recognizer.emitEnd();
    expect(voice.isListening).toBe(false);
    expect(onListeningChange).toHaveBeenLastCalledWith(false);
  });

  it('handles denied permission and synchronous start failures', () => {
    const recognizer = new MockRecognizer();
    const onError = vi.fn();
    const onListeningChange = vi.fn();
    const voice = new VoiceInput(() => recognizer, {
      onTranscript: vi.fn(),
      onListeningChange,
      onError,
    });

    voice.start();
    recognizer.emitError('not-allowed');
    recognizer.emitEnd();
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('permission was denied'));
    expect(voice.isListening).toBe(false);

    const denied = new DOMException('denied', 'NotAllowedError');
    const throwing = new MockRecognizer();
    throwing.startError = denied;
    const voice2 = new VoiceInput(() => throwing, {
      onTranscript: vi.fn(),
      onListeningChange,
      onError,
    });
    voice2.start();
    expect(voice2.isListening).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('permission was denied'));
  });

  it('handles no speech and cleans up on dispose', () => {
    const recognizer = new MockRecognizer();
    const onError = vi.fn();
    const voice = new VoiceInput(() => recognizer, {
      onTranscript: vi.fn(),
      onListeningChange: vi.fn(),
      onError,
    });

    voice.start();
    recognizer.emitError('no-speech');
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('No speech was detected'));
    expect(voice.isListening).toBe(false);
    expect(speechErrorMessage('aborted')).toBeNull();

    voice.start();
    expect(recognizer.started).toBe(2);
    voice.dispose();
    expect(recognizer.aborted).toBe(1);
    expect(recognizer.onresult).toBeNull();
    expect(voice.isListening).toBe(false);
  });

  it('exposes accessible labels and listening state on the mic button', () => {
    const idle = renderToStaticMarkup(<VoiceButton listening={false} onToggle={() => {}} />);
    expect(idle).toContain('aria-label="Speak your question"');
    expect(idle).toContain('aria-pressed="false"');
    expect(idle).toContain('Use microphone');
    expect(idle).not.toContain('role="status"');

    const listening = renderToStaticMarkup(<VoiceButton listening onToggle={() => {}} />);
    expect(listening).toContain('aria-label="Stop listening"');
    expect(listening).toContain('aria-pressed="true"');
    expect(listening).toContain('role="status"');
    expect(listening).toContain('Listening');
  });
});
