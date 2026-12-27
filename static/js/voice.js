// Unified Voice Input helper:
// 1. Native Android Capacitor plugin (@capacitor-community/speech-recognition)
// 2. Web Speech API (Chrome / Edge / Safari / mobile browser)

function getNativeSpeech() {
  return window.Capacitor?.Plugins?.SpeechRecognition || null;
}

function getWebSpeechCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isVoiceSupported() {
  return Boolean(getNativeSpeech() || getWebSpeechCtor());
}

export async function listenForPhrase({ onStart = () => {}, onEnd = () => {}, onResult = () => {}, onError = () => {} } = {}) {
  const native = getNativeSpeech();
  if (native && window.Capacitor?.isNativePlatform?.()) {
    try {
      const avail = await native.available();
      if (!avail?.available) {
        onError('Speech recognition is not available on this device. Install Google app / Speech Services.');
        return;
      }
      const perm = await native.checkPermissions();
      if (perm?.speechRecognition !== 'granted') {
        const req = await native.requestPermissions();
        if (req?.speechRecognition !== 'granted') {
          onError('Microphone permission is required for voice logging.');
          return;
        }
      }
      onStart();
      const res = await native.start({
        language: 'en-US',
        maxResults: 1,
        prompt: 'Speak your habit, e.g. "ran 5km in 28m"',
        partialResults: false,
        popup: true,
      });
      const text = res?.matches?.[0]?.trim();
      if (text) onResult(text);
      else onError('Did not catch anything — try again.');
    } catch (e) {
      const msg = String(e?.message || e || '');
      if (!/cancel/i.test(msg)) onError(msg || 'Voice input failed. Try again.');
    } finally {
      onEnd();
    }
    return;
  }

  const SR = getWebSpeechCtor();
  if (SR) {
    try {
      const recog = new SR();
      recog.lang = 'en-US';
      recog.interimResults = false;
      recog.maxAlternatives = 1;
      onStart();
      recog.onresult = (ev) => {
        const text = ev.results?.[0]?.[0]?.transcript?.trim();
        if (text) onResult(text);
      };
      recog.onerror = (ev) => {
        if (ev.error === 'not-allowed') onError('Microphone permission blocked in browser settings.');
        else if (ev.error !== 'aborted') onError('Voice input unavailable — try Chrome/Edge or the Android app.');
      };
      recog.onend = () => onEnd();
      recog.start();
    } catch {
      onEnd();
      onError('Could not start microphone.');
    }
    return;
  }

  onError('Voice input needs Chrome, Edge, Safari, or the latest Android APK.');
}
