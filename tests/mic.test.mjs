import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, toWav } from '../web/mic.mjs';

test('writes signed little-endian mono PCM16 with clipping and a valid RIFF header', async () => {
  const blob = toWav(Float32Array.of(-2, -0.5, 0, 0.5, 2), 16000);
  assert.equal(blob.type, 'audio/wav');
  const bytes = await blob.arrayBuffer();
  const ascii = (offset, length) => new TextDecoder().decode(bytes.slice(offset, offset + length));
  const view = new DataView(bytes);
  assert.equal(ascii(0,4), 'RIFF');
  assert.equal(ascii(8,8), 'WAVEfmt ');
  assert.equal(ascii(36,4), 'data');
  assert.equal(view.getUint32(4,true), 46);
  assert.equal(view.getUint16(20,true), 1);
  assert.equal(view.getUint16(22,true), 1);
  assert.equal(view.getUint32(24,true), 16000);
  assert.equal(view.getUint16(34,true), 16);
  assert.equal(view.getUint32(40,true), 10);
  assert.deepEqual([44,46,48,50,52].map(offset => view.getInt16(offset,true)), [-32768,-16384,0,16384,32767]);
});

test('abort before setup rejects without using microphone APIs', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(capture({signal:controller.signal}), {name:'AbortError'});
});

// Minimal Web Audio stand-ins: the test posts PCM chunks through the worklet port.
function fakeAudio() {
  const state = {nodes: [], stopped: 0};
  const track = {stop: () => state.stopped++};
  const saved = {AudioContext: globalThis.AudioContext, AudioWorkletNode: globalThis.AudioWorkletNode,
    mediaDevices: Object.getOwnPropertyDescriptor(globalThis.navigator, 'mediaDevices')};
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {configurable: true, value: {
    getUserMedia: async () => ({getTracks: () => [track]}),
  }});
  globalThis.AudioContext = class {
    constructor() { this.state = 'running'; this.destination = {}; this.audioWorklet = {addModule: async () => {}}; }
    resume() { return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createMediaStreamSource() { return {connect() {}, disconnect() {}}; }
  };
  globalThis.AudioWorkletNode = class {
    constructor() { this.port = {onmessage: null, close() {}}; state.nodes.push(this); }
    connect() {} disconnect() {}
  };
  state.restore = () => {
    globalThis.AudioContext = saved.AudioContext;
    globalThis.AudioWorkletNode = saved.AudioWorkletNode;
    if (saved.mediaDevices) Object.defineProperty(globalThis.navigator, 'mediaDevices', saved.mediaDevices);
    else delete globalThis.navigator.mediaDevices;
  };
  return state;
}

test('onChunk receives every captured sample and can stop capture', async () => {
  const audio = fakeAudio();
  try {
    const seen = [];
    let stop;
    const recording = capture({maxSeconds: 1, onReady: finish => { stop = finish; },
      onChunk: chunk => { seen.push(chunk.length); if (seen.length === 3) stop(); }});
    while (!stop) await new Promise(resolve => setTimeout(resolve, 1));
    const port = audio.nodes[0].port;
    for (let index = 0; index < 5; index++) port.onmessage?.({data: new Float32Array(128).fill(0.2)});
    const view = new DataView(await (await recording).arrayBuffer());
    assert.deepEqual(seen, [128, 128, 128], 'no chunks after stop');
    assert.equal(view.getUint32(40, true), 3 * 128 * 2);
    assert.equal(audio.stopped, 1, 'microphone track released');
  } finally {
    audio.restore();
  }
});

test('capture without onChunk keeps its behaviour and an onChunk error rejects', async () => {
  const audio = fakeAudio();
  try {
    let stop;
    const plain = capture({maxSeconds: 1, onReady: finish => { stop = finish; }});
    while (!stop) await new Promise(resolve => setTimeout(resolve, 1));
    audio.nodes[0].port.onmessage({data: new Float32Array(256).fill(0.2)});
    stop();
    assert.equal(new DataView(await (await plain).arrayBuffer()).getUint32(40, true), 512);
    let ready = false;
    const failing = capture({maxSeconds: 1, onReady: () => { ready = true; }, onChunk: () => { throw Error('consumer failed'); }});
    while (!ready) await new Promise(resolve => setTimeout(resolve, 1));
    audio.nodes[1].port.onmessage({data: new Float32Array(128).fill(0.2)});
    await assert.rejects(failing, /consumer failed/);
  } finally {
    audio.restore();
  }
});
