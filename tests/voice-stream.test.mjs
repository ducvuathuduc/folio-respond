import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listen, createWaveform, cleanTranscript } from '../web/voice-stream.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const CHUNK = 128, RATE = 16000;

// Stands in for web/mic.mjs capture(): the test pushes audio and decides how capture ends.
function fakeMic() {
  const mic = {loud: false, calls: 0};
  mic.capture = ({signal, onReady, onLevel, onChunk, maxSeconds}) => {
    mic.calls++;
    mic.maxSeconds = maxSeconds;
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = error => {
        if (done) return;
        done = true;
        mic.done = true;
        if (error) return reject(error);
        if (!mic.loud) return reject(Error('No audible sound was recorded. Check your microphone and try again.'));
        resolve(new Blob(['RIFF'], {type: 'audio/wav'}));
      };
      signal?.addEventListener('abort', () => finish(new DOMException('Microphone recording cancelled.', 'AbortError')), {once: true});
      mic.ready = () => onReady(() => finish());
      mic.audio = (ms, amplitude) => {
        for (let sent = 0; sent < ms * RATE / 1000 && !done; sent += CHUNK) {
          if (amplitude >= 0.003) mic.loud = true;
          onChunk(new Float32Array(CHUNK).fill(amplitude));
          onLevel(amplitude);
        }
      };
      mic.timeout = () => finish();
      mic.deny = () => finish(Error('Microphone access was denied. Allow it in your browser and try again.'));
    });
  };
  return mic;
}

function fakeAsr(texts, {delay = 5} = {}) {
  const asr = {calls: [], texts: [...texts]};
  asr.transcribe = async (blob, options) => {
    asr.calls.push({size: blob.size, ...options});
    await sleep(delay);
    return asr.texts.length > 1 ? asr.texts.shift() : asr.texts[0];
  };
  return asr;
}

function record(listener) {
  const events = [];
  for (const type of ['start', 'level', 'partial', 'final', 'error', 'end']) {
    listener.addEventListener(type, event => events.push({type, ...event.detail}));
  }
  const ended = new Promise(resolve => listener.addEventListener('end', resolve, {once: true}));
  return {events, ended, types: () => events.filter(event => event.type !== 'level').map(event => event.type)};
}

test('emits start, rolling partials, one final and end in order when stopped', async () => {
  const mic = fakeMic();
  const asr = fakeAsr(['Fill', 'Fill only the', 'Fill only the privacy questions.']);
  const listener = listen({partialEveryMs: 20, _capture: mic.capture, _transcribe: asr.transcribe});
  const log = record(listener);
  assert.equal(listener.state, 'starting');
  mic.ready();
  assert.equal(listener.state, 'listening');
  mic.audio(300, 0.2);
  await sleep(60);
  mic.audio(300, 0.2);
  await sleep(60);
  listener.stop();
  await log.ended;
  const types = log.types();
  assert.equal(types[0], 'start');
  assert.ok(types.indexOf('partial') > 0 && types.indexOf('partial') < types.indexOf('final'), types.join());
  assert.deepEqual(types.slice(-2), ['final', 'end']);
  assert.equal(types.filter(type => type === 'final').length, 1);
  const partials = log.events.filter(event => event.type === 'partial');
  assert.deepEqual(partials.map(event => event.seq), partials.map((_, index) => index + 1));
  assert.ok(partials.every(event => event.text && event.ms >= 0));
  const final = log.events.find(event => event.type === 'final');
  assert.match(final.text, /^Fill only/);
  assert.equal(log.events.at(-1).reason, 'stopped');
  const levels = log.events.filter(event => event.type === 'level');
  assert.ok(levels.length > 10 && levels.every(event => event.level >= 0 && event.level <= 1));
  assert.ok(asr.calls.every(call => call.partial === true && call.language === 'en'));
  assert.equal(listener.state, 'done');
});

test('stops by itself after speech followed by silence, but never on silence alone', async () => {
  const mic = fakeMic();
  const asr = fakeAsr(['Fill the form.']);
  const listener = listen({partialEveryMs: 1000, endSilenceMs: 300, _capture: mic.capture, _transcribe: asr.transcribe});
  const log = record(listener);
  mic.ready();
  mic.audio(2000, 0.001);
  assert.equal(listener.state, 'listening', 'leading silence must not end capture');
  mic.audio(500, 0.2);
  mic.audio(200, 0.001);
  assert.equal(listener.state, 'listening', 'needs 600 ms of speech before silence ends it');
  mic.audio(200, 0.2);
  mic.audio(400, 0.001);
  await log.ended;
  assert.ok(mic.done);
  assert.deepEqual(log.types(), ['start', 'final', 'end']);
  assert.equal(log.events.at(-1).reason, 'final');
});

test('reuses a partial that already covers all speech as the final transcript', async () => {
  const mic = fakeMic();
  const asr = fakeAsr(['Fill the form.', 'should not be used']);
  const listener = listen({partialEveryMs: 15, endSilenceMs: 1500, _capture: mic.capture, _transcribe: asr.transcribe});
  const log = record(listener);
  mic.ready();
  mic.audio(700, 0.2);
  mic.audio(400, 0.001);
  await sleep(60);
  const calls = asr.calls.length;
  assert.equal(calls, 1, 'one partial over the speech and its trailing silence');
  listener.stop();
  await log.ended;
  assert.equal(asr.calls.length, calls, 'final reused the covering partial');
  assert.equal(log.events.find(event => event.type === 'final').text, 'Fill the form.');
});

test('a busy recognizer skips partials and the final still arrives', async () => {
  const mic = fakeMic();
  const asr = fakeAsr([null, null, null, 'Scan the form.'], {delay: 1});
  const listener = listen({partialEveryMs: 10, _capture: mic.capture, _transcribe: asr.transcribe});
  const log = record(listener);
  mic.ready();
  mic.audio(400, 0.2);
  await sleep(40);
  mic.audio(100, 0.2);
  listener.stop();
  await log.ended;
  assert.ok(!log.types().includes('partial'));
  assert.equal(log.events.find(event => event.type === 'final').text, 'Scan the form.');
});

test('silence or Whisper blank markers end with NoSpeech and no final', async () => {
  for (const [texts, loud] of [[['[BLANK_AUDIO]'], true], [[''], true], [['ignored'], false]]) {
    const mic = fakeMic();
    const asr = fakeAsr(texts);
    const listener = listen({partialEveryMs: 1000, _capture: mic.capture, _transcribe: asr.transcribe});
    const log = record(listener);
    mic.ready();
    mic.audio(300, loud ? 0.2 : 0.001);
    listener.stop();
    await log.ended;
    assert.deepEqual(log.types(), ['start', 'error', 'end'], String(texts));
    assert.equal(log.events.find(event => event.type === 'error').name, 'NoSpeech');
    assert.equal(log.events.at(-1).reason, 'error');
  }
  assert.equal(cleanTranscript(' [BLANK_AUDIO] (silence) Fill  it '), 'Fill it');
  assert.equal(cleanTranscript('Phil only the privacy questions.'), 'Fill only the privacy questions.');
  assert.equal(cleanTranscript('feel only'), 'Fill only');
  assert.equal(cleanTranscript('Ask Phil'), 'Ask Phil');
});

test('abort discards everything, including a partial still in flight', async () => {
  const mic = fakeMic();
  const asr = fakeAsr(['Fill'], {delay: 40});
  const listener = listen({partialEveryMs: 10, _capture: mic.capture, _transcribe: asr.transcribe});
  const log = record(listener);
  mic.ready();
  mic.audio(400, 0.2);
  await sleep(20);
  assert.equal(asr.calls.length, 1);
  listener.abort();
  await log.ended;
  await sleep(60);
  assert.deepEqual(log.types(), ['start', 'end']);
  assert.equal(log.events.at(-1).reason, 'aborted');
  assert.ok(mic.done, 'capture released');
  listener.stop();
  listener.abort();
  assert.equal(log.types().length, 2);
});

test('external abort signal, timeout and permission denial', async () => {
  const controller = new AbortController();
  let mic = fakeMic();
  let listener = listen({signal: controller.signal, _capture: mic.capture, _transcribe: fakeAsr(['x']).transcribe});
  let log = record(listener);
  mic.ready();
  controller.abort();
  await log.ended;
  assert.equal(log.events.at(-1).reason, 'aborted');

  mic = fakeMic();
  listener = listen({maxSeconds: 4, partialEveryMs: 1000, _capture: mic.capture, _transcribe: fakeAsr(['Fill the form.']).transcribe});
  log = record(listener);
  assert.equal(mic.maxSeconds, 4);
  mic.ready();
  mic.audio(300, 0.2);
  mic.timeout();
  await log.ended;
  assert.deepEqual(log.types(), ['start', 'final', 'end']);
  assert.equal(log.events.at(-1).reason, 'timeout');

  mic = fakeMic();
  listener = listen({_capture: mic.capture, _transcribe: fakeAsr(['x']).transcribe});
  log = record(listener);
  mic.deny();
  await log.ended;
  assert.deepEqual(log.types(), ['error', 'end']);
  assert.equal(log.events[0].name, 'NotAllowedError');

  const aborted = new AbortController();
  aborted.abort();
  mic = fakeMic();
  listener = listen({signal: aborted.signal, _capture: mic.capture});
  log = record(listener);
  await log.ended;
  assert.equal(mic.calls, 0, 'no capture after an aborted signal');
  assert.equal(log.events.at(-1).reason, 'aborted');
});

test('stop before the microphone is ready ends capture as soon as it starts', async () => {
  const mic = fakeMic();
  const listener = listen({_capture: mic.capture, _transcribe: fakeAsr(['x']).transcribe});
  const log = record(listener);
  listener.stop();
  mic.ready();
  await log.ended;
  assert.ok(mic.done);
  assert.equal(log.events.find(event => event.type === 'error').name, 'NoSpeech');
});

function fakeCanvas() {
  const calls = [];
  return {
    calls, width: 96, height: 24,
    getContext: () => ({
      set fillStyle(value) { calls.push(['style', value]); },
      clearRect: () => calls.push(['clear']),
      fillRect: (x, y, w, h) => calls.push(['bar', x, y, w, h]),
    }),
  };
}

test('waveform draws level bars, clears and is inert after destroy', async () => {
  const canvas = fakeCanvas();
  const wave = createWaveform(canvas);
  const bars = () => canvas.calls.filter(call => call[0] === 'bar');
  assert.equal(bars().length, 32);
  canvas.calls.length = 0;
  wave.push(0.2);
  await sleep(30);
  const tallest = Math.max(...bars().map(call => call[4]));
  assert.ok(tallest > 12 && tallest <= 24, String(tallest));
  wave.clear();
  wave.destroy();
  canvas.calls.length = 0;
  wave.push(0.5);
  await sleep(30);
  assert.equal(bars().length, 0);
  const none = createWaveform(null);
  none.push(1); none.clear(); none.destroy();
});

test('waveform shows static bars under reduced motion', async () => {
  const original = globalThis.matchMedia;
  globalThis.matchMedia = () => ({matches: true, addEventListener() {}, removeEventListener() {}});
  try {
    const canvas = fakeCanvas();
    const wave = createWaveform(canvas);
    const first = canvas.calls.filter(call => call[0] === 'bar').map(call => call[4]);
    canvas.calls.length = 0;
    wave.push(0.9);
    await sleep(30);
    assert.equal(canvas.calls.length, 0, 'no redraw for levels');
    assert.ok(first.length === 32 && first.every(height => height >= 2 && height <= 24));
    wave.destroy();
  } finally {
    if (original) globalThis.matchMedia = original; else delete globalThis.matchMedia;
  }
});

test('abort from a final handler keeps the real end reason', async () => {
  const mic = fakeMic();
  const listener = listen({partialEveryMs: 1000, _capture: mic.capture, _transcribe: fakeAsr(['Fill the form.']).transcribe});
  const log = record(listener);
  listener.addEventListener('final', () => listener.abort());
  mic.ready();
  mic.audio(300, 0.2);
  listener.stop();
  await log.ended;
  assert.deepEqual(log.types(), ['start', 'final', 'end']);
  assert.equal(log.events.at(-1).reason, 'stopped');
});
