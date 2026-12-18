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
