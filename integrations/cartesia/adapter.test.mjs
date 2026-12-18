import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

const adapter = () => import(process.env.FOLIO_TEST_BUNDLE ? './dist/adapter.mjs' : './adapter.mjs');
const token = 'test-ephemeral-token-do-not-leak';
const savedFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = savedFetch;
  delete globalThis.AudioContext;
  delete globalThis.location;
  globalThis.WebSocket = savedWebSocket;
});
const savedWebSocket = globalThis.WebSocket;

test('the browser adapter rejects a long-lived key and unsupported locale', async () => {
  const { connect } = await adapter();
  await assert.rejects(() => connect({ token: 'sk_car_sensitive' }), error =>
    error.name === 'CartesiaVoiceError' && !error.message.includes('sk_car_sensitive'));
  await assert.rejects(() => connect({ token, language: 'xx' }), /language/i);
});

test('a public host cannot activate the private Cartesia adapter', async () => {
  globalThis.location = { hostname: 'public.example.test' };
  const { connect } = await adapter();
  await assert.rejects(() => connect({ token }), /private local/i);
});

test('completed WAV is sent as an authorized Ink batch request', async () => {
  useFakeFetch(async (url, options) => {
    assert.equal(String(url), 'https://api.cartesia.ai/stt');
    const headers = new Headers(options.headers);
    assert.equal(headers.get('authorization'), 'Bearer ' + token);
    assert.equal(headers.get('cartesia-version'), '2026-08-14');
    assert.equal(options.body.get('model'), 'ink-whisper');
    assert.equal(options.body.get('language'), 'en');
    assert.equal(options.body.get('file').size, 46);
    return Response.json({ text: '  One pilot withdrew.  ' });
  });
  const { connect } = await adapter();
  const voice = await connect({ token });
  assert.equal(await voice.transcribe(wavFixture()), 'One pilot withdrew.');
});

test('a malformed recording never reaches the network', async () => {
  let requests = 0;
  globalThis.fetch = () => { requests++; throw new Error('unexpected network'); };
  const { connect } = await adapter();
  const voice = await connect({ token });
  await assert.rejects(() => voice.transcribe(new Blob(['fake'], { type: 'audio/wav' })), /PCM16/i);
  assert.equal(requests, 0);
});

test('provider errors are sanitized and a pre-aborted task never makes a request', async () => {
  let requests = 0;
  useFakeFetch(async () => {
    requests++;
    return Response.json({ message: token }, { status: 401 });
  });
  const { connect } = await adapter();
  const voice = await connect({ token });
  await assert.rejects(() => voice.transcribe(wavFixture()), error =>
    error.name === 'CartesiaVoiceError' && !String(error.stack).includes(token) &&
    !('cause' in error));
  await assert.rejects(() => voice.transcribe(wavFixture(), {
    signal: AbortSignal.abort(token),
  }), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('abort propagates into the SDK fetch and masks the caller abort reason', async () => {
  let didAbort = false;
  useFakeFetch(async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      didAbort = true;
      reject(new Error('transport message containing ' + token));
    });
    controller.abort(token);
  }));
  const controller = new AbortController();
  const { connect } = await adapter();
  const voice = await connect({ token });
  await assert.rejects(() => voice.transcribe(wavFixture(), { signal: controller.signal }),
    error => error.name === 'AbortError' && !String(error.stack).includes(token));
  assert.equal(didAbort, true);
});

test('mint requests scoped two-minute grants and redacts provider errors', async () => {
  const fakeKey = 'sk_car_test_fixture_no_real_key';
  const { mint } = await import('./mint.mjs');
  let calls = 0;
  useFakeFetch(async (url, options) => {
    calls++;
    assert.equal(String(url), 'https://api.cartesia.ai/access-token');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + fakeKey);
    assert.deepEqual(JSON.parse(options.body), { expires_in: 120, grants: { tts: true, stt: true } });
    return calls === 1 ? Response.json({ token }) : Response.json({ message: fakeKey }, { status: 401 });
  });
  assert.equal(await mint(fakeKey), token);
  await assert.rejects(() => mint(fakeKey), error => !String(error.stack).includes(fakeKey));
  await assert.rejects(() => mint('invalid'), /API key/i);
  assert.equal(calls, 2);
});

function useFakeFetch(fetch) {
  // The SDK can use the native Response constructor for its FormData feature probe.
  fetch.Response = Response;
  globalThis.fetch = fetch;
}

test('Sonic streams PCM and word timestamps to local playback', async () => {
  let played;
  globalThis.AudioContext = class {
    currentTime = 0;
    destination = {};
    async resume() {}
    async close() {}
    createBuffer(channels, count, rate) {
      assert.equal(channels, 1);
      assert.equal(rate, 24000);
      return { copyToChannel(samples) { played = Array.from(samples); } };
    }
    createBufferSource() {
      const context = this;
      return {
        connect() {},
        disconnect() {},
        stop() {},
        start() {
          queueMicrotask(() => {
            context.currentTime = 0.1;
            this.onended?.();
          });
        },
      };
    }
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://api.cartesia.ai/tts/sse');
    const body = JSON.parse(options.body);
    assert.equal(body.model_id, 'sonic-3.6');
    assert.equal(body.transcript, 'Pilot');
    assert.equal(body.voice.id, '6ccbfb76-1fc6-48f7-b71d-91ac6298247b');
    assert.equal(body.generation_config.speed, 1.2);
    assert.equal(body.add_timestamps, true);
    const events = [
      { type: 'chunk', data: 'AAAAQA==' },
      { type: 'timestamps', word_timestamps: { words: ['Pilot'], start: [0], end: [0.05] } },
      { type: 'done' },
    ];
    const bodyText = events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('');
    return new Response(bodyText, { headers: { 'content-type': 'text/event-stream' } });
  };
  const { connect } = await adapter();
  const voice = await connect({ token });
  const seenWords = [];
  await voice.speak('Pilot', { rate: 1.2, onWord: word => seenWords.push(word) });
  assert.deepEqual(played, [0, 0.5]);
  assert.deepEqual(seenWords, [{ word: 'Pilot', start: 0, end: 0.05 }]);
});

test('Ink 2 streams only PCM samples and joins finalized transcript deltas', async () => {
  const sent = [];
  globalThis.WebSocket = class extends EventTarget {
    readyState = 0;
    constructor(url) {
      super();
      assert.equal(url.origin, 'wss://api.cartesia.ai');
      assert.equal(url.searchParams.get('access_token'), token);
      assert.equal(url.searchParams.get('model'), 'ink-2');
      assert.equal(url.searchParams.get('sample_rate'), '16000');
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
      });
    }
    send(data) {
      sent.push(typeof data === 'string' ? data : [...new Uint8Array(data.buffer, data.byteOffset, data.byteLength)]);
      if (data !== 'close') return;
      queueMicrotask(() => {
        for (const event of [
          { type: 'transcript', is_final: false, text: 'A guess' },
          { type: 'transcript', is_final: true, text: 'Pilot' },
          { type: 'transcript', is_final: true, text: ' withdrawn.' },
          { type: 'done' },
        ]) {
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) }));
        }
      });
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      const termination = new Event('close');
      Object.assign(termination, { code: 1000, reason: '' });
      this.dispatchEvent(termination);
    }
  };
  const { connect } = await adapter();
  const voice = await connect({ token });
  const partials = [];
  assert.equal(await voice.transcribeLive(wavFixture(), { onTranscript: update => partials.push(update) }),
    'Pilot withdrawn.');
  assert.deepEqual(sent, [[0, 0], 'close']);
  assert.deepEqual(partials, [
    { text: 'A guess', isFinal: false },
    { text: 'Pilot', isFinal: true },
    { text: 'Pilot withdrawn.', isFinal: true },
  ]);
});

function wavFixture() {
  const wav = Buffer.alloc(46);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(38, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(2, 40);
  return new Blob([wav], { type: 'audio/wav' });
}
