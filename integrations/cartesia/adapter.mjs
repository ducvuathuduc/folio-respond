import Cartesia from '@cartesia/cartesia-js';

export const DEFAULT_VOICE_ID = '6ccbfb76-1fc6-48f7-b71d-91ac6298247b';
const languages = new Set(['en', 'fr', 'hi', 'ja', 'es']);
const sampleRate = 24000;
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

class CartesiaVoiceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CartesiaVoiceError';
  }
}

function normalizeLanguage(value) {
  const base = typeof value === 'string' ? value.toLowerCase().split('-')[0] : '';
  if (!languages.has(base)) {
    throw new CartesiaVoiceError('Unsupported language. Choose English, French, Hindi, Japanese, or Spanish.');
  }
  return base;
}

function abortError() {
  return new DOMException('Voice operation cancelled.', 'AbortError');
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError();
}

function safeError(error, signal) {
  if (signal?.aborted) return abortError();
  if (error instanceof CartesiaVoiceError) return error;
  switch (error?.status) {
    case 401:
    case 403:
      return new CartesiaVoiceError('Cartesia access was denied. Check the token expiry and grants.');
    case 402:
    case 429:
      return new CartesiaVoiceError('Cartesia has reached an account or rate limit. Check your plan or retry later.');
    default:
      return new CartesiaVoiceError('Cartesia voice request failed. Try again or continue with text.');
  }
}

export async function connect({ token, voiceId = DEFAULT_VOICE_ID, language = 'en' } = {}) {
  if (globalThis.location && !loopbackHosts.has(globalThis.location.hostname)) {
    throw new CartesiaVoiceError('Cartesia voice is available only on the private local edition.');
  }
  if (typeof token !== 'string' || !token.trim() || /^(sk_|Bearer\s)/i.test(token.trim())) {
    throw new CartesiaVoiceError('Enter a short-lived Cartesia access token.');
  }
  if (typeof voiceId !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(voiceId)) {
    throw new CartesiaVoiceError('Enter a Cartesia voice ID.');
  }
  const defaultLanguage = normalizeLanguage(language);
  const client = new Cartesia({ token: token.trim(), logLevel: 'off', maxRetries: 0, timeout: 45000 });

  return {
    async speak(text, { rate = 1, signal, onWord } = {}) {
      checkAbort(signal);
      if (typeof text !== 'string' || !text.trim() || text.length > 5000) {
        throw new CartesiaVoiceError('Enter between 1 and 5,000 characters of text.');
      }
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.85 || rate > 1.3) {
        throw new CartesiaVoiceError('Choose a speaking rate between 0.85 and 1.3.');
      }
      const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioContext) throw new CartesiaVoiceError('Audio playback is unavailable in this browser.');

      let context;
      try {
        context = new AudioContext();
        // Resume in the same user gesture as the button action, before awaiting synthesis.
        await context.resume();
        checkAbort(signal);
        const stream = await client.tts.generateSSE({
          model_id: 'sonic-3.6',
          voice: { mode: 'id', id: voiceId },
          language: defaultLanguage,
          transcript: text,
          output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: sampleRate },
          generation_config: { speed: rate },
          add_timestamps: true,
        }, { signal });
        const { samples, words } = await collectAudio(stream, signal);
        await playAudio(context, samples, words, onWord, signal);
      } catch (error) {
        throw safeError(error, signal);
      } finally {
        if (context) await context.close().catch(() => {});
      }
    },

    async transcribe(blob, { language = defaultLanguage, signal } = {}) {
      checkAbort(signal);
      const requestLanguage = normalizeLanguage(language);
      await readWav(blob);
      checkAbort(signal);
      try {
        const file = new File([blob], 'recording.wav', { type: 'audio/wav' });
        const result = await client.stt.transcribe({
          file,
          model: 'ink-whisper',
          language: requestLanguage,
        }, { signal });
        return typeof result?.text === 'string' ? result.text.trim() : '';
      } catch (error) {
        throw safeError(error, signal);
      }
    },

    async transcribeLive(blob, { language = defaultLanguage, signal, onTranscript } = {}) {
      checkAbort(signal);
      const requestLanguage = normalizeLanguage(language);
      const pcm = await readWav(blob);
      checkAbort(signal);
      if (pcm.length > 60 * 32000) {
        throw new CartesiaVoiceError('Ink 2 push-to-talk accepts up to 60 seconds. Use batch for a longer recording.');
      }
      try {
        const socket = client.stt.manualFinalize.websocket({
          model: 'ink-2',
          encoding: 'pcm_s16le',
          sample_rate: 16000,
          language: requestLanguage,
        });
        return await streamTranscript(socket, pcm, signal, onTranscript);
      } catch (error) {
        throw safeError(error, signal);
      }
    },
  };
}

async function streamTranscript(socket, pcm, signal, onTranscript) {
  let transcript = '';
  let expired = false;
  const close = () => socket.close();
  signal?.addEventListener('abort', close, { once: true });
  const timeout = setTimeout(() => {
    expired = true;
    close();
  }, 45000);

  try {
    checkAbort(signal);
    for await (const event of socket.stream()) {
      checkAbort(signal);
      if (event.type === 'open') {
        for (let offset = 0; offset < pcm.length; offset += 3200) {
          socket.sendRaw(pcm.subarray(offset, offset + 3200));
        }
        socket.send('close');
      }
      if (event.type === 'error') throw event.error;
      if (event.type !== 'message') continue;
      const message = event.message;
      if (message.type === 'done') return transcript.trim();
      if (message.type === 'transcript' && typeof message.text === 'string') {
        const { text, is_final: isFinal } = message;
        if (isFinal) transcript += text;
        try { onTranscript?.({ text: isFinal ? transcript : transcript + text, isFinal }); } catch {}
      }
    }
    checkAbort(signal);
    throw new CartesiaVoiceError(expired ? 'Cartesia transcription timed out.' : 'Cartesia transcription ended before confirmation.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', close);
    close();
  }
}

async function collectAudio(stream, signal) {
  const parts = [];
  const words = [];
  let totalBytes = 0;
  let done = false;
  for await (const event of stream) {
    checkAbort(signal);
    if (event.type === 'error') throw { status: event.status_code };
    if (event.type === 'chunk' && typeof event.data === 'string') {
      const bytes = Uint8Array.from(atob(event.data), character => character.charCodeAt(0));
      parts.push(bytes);
      totalBytes += bytes.length;
      if (totalBytes > 32 * 1024 * 1024) throw new CartesiaVoiceError('Cartesia audio exceeded the playback limit.');
    }
    if (event.type === 'timestamps') {
      const timing = event.word_timestamps;
      for (const [index, word] of (timing?.words ?? []).entries()) {
        const start = timing.start?.[index];
        const end = timing.end?.[index];
        if (typeof word === 'string' && Number.isFinite(start) && Number.isFinite(end)) {
          words.push({ word, start, end });
        }
      }
    }
    if (event.type === 'done') {
      done = true;
      break;
    }
  }
  if (!done || totalBytes === 0 || totalBytes % 2 !== 0) {
    throw new CartesiaVoiceError('Cartesia returned incomplete audio.');
  }
  const pcm = new Uint8Array(totalBytes);
  let offset = 0;
  for (const bytes of parts) {
    pcm.set(bytes, offset);
    offset += bytes.length;
  }
  const view = new DataView(pcm.buffer);
  const samples = new Float32Array(totalBytes / 2);
  for (let index = 0; index < samples.length; index++) {
    samples[index] = view.getInt16(index * 2, true) / 32768;
  }
  return { samples, words: words.sort((a, b) => a.start - b.start) };
}

function playAudio(context, samples, words, onWord, signal) {
  checkAbort(signal);
  const buffer = context.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);

  return new Promise((resolve, reject) => {
    let nextWord = 0;
    let timer;
    let settled = false;
    const playbackStart = context.currentTime;
    const publishWords = () => {
      const elapsed = context.currentTime - playbackStart;
      while (nextWord < words.length && words[nextWord].start <= elapsed) {
        const word = words[nextWord++];
        try {
          onWord?.(word);
        } catch {
          // An observer cannot stop audio playback.
        }
      }
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      source.onended = null;
      signal?.removeEventListener('abort', cancel);
      source.disconnect();
      if (error) reject(error);
      else resolve();
    };
    const cancel = () => {
      finish(abortError());
      try { source.stop(); } catch {}
    };
    source.onended = () => {
      publishWords();
      finish();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      source.start();
      if (onWord) timer = setInterval(publishWords, 25);
    } catch (error) {
      finish(error);
    }
  });
}

async function readWav(blob) {
  const invalid = () => new CartesiaVoiceError('Use a WAV recording with 16 kHz mono PCM16 audio.');
  if (!(blob instanceof Blob) || blob.size < 46 || blob.size > 20 * 1024 * 1024) throw invalid();
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) throw invalid();
  let hasFormat = false;
  let pcm;
  for (let index = 12; index + 8 <= view.byteLength;) {
    const id = view.getUint32(index);
    const size = view.getUint32(index + 4, true);
    const offset = index + 8;
    if (offset + size > view.byteLength) throw invalid();
    if (id === 0x666d7420) {
      hasFormat = size >= 16 && view.getUint16(offset, true) === 1 &&
        view.getUint16(offset + 2, true) === 1 && view.getUint32(offset + 4, true) === 16000 &&
        view.getUint16(offset + 12, true) === 2 && view.getUint16(offset + 14, true) === 16;
    }
    if (id === 0x64617461 && size > 0 && size % 2 === 0) pcm = new Uint8Array(bytes, offset, size);
    index = offset + size + (size % 2);
  }
  if (!hasFormat || !pcm) throw invalid();
  return pcm;
}
