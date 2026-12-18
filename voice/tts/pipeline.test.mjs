import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import test from "node:test";

async function harness(t) {
  const events = [];
  const jobs = [];
  const players = [];
  const samples = { samples: new Float32Array(8), sampleRate: 24000 };

  class Worker {
    postMessage(message) {
      const send = this.onmessage;
      events.push(`synthesize ${message.text}`);
      jobs.push({
        resolve: () => send({ data: samples }),
        reject: message => send({ data: { error: message } }),
      });
    }
    terminate() {
      events.push("terminate");
    }
  }
  class AudioContext {
    resume() { return Promise.resolve(); }
    createBuffer() { return { copyToChannel() {} }; }
    createBufferSource() {
      const player = {
        connect() {},
        disconnect() { this.onDisconnect?.(); },
        start() { events.push("start"); },
        stop() { events.push("stop"); },
        end() { this.onended(); },
      };
      players.push(player);
      return player;
    }
  }

  for (const [name, value] of Object.entries({ Worker, AudioContext })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  // Import a distinct module instance for each test.
  const { speak } = await import(`./index.mjs?${encodeURIComponent(t.name)}`);
  return { speak, events, jobs, players };
}

test("keeps one lookahead and plays only after the previous chunk ends", async t => {
  const { speak, events, jobs, players } = await harness(t);
  const playback = speak("First sentence. Second sentence. Third sentence.");
  await tick();
  assert.deepEqual(events, ["synthesize First sentence."]);
  jobs[0].resolve();
  await tick();
  assert.deepEqual(events, ["synthesize First sentence.", "start", "synthesize Second sentence."]);

  jobs[1].resolve();
  await tick();
  assert.equal(jobs.length, 2);
  assert.equal(players.length, 1);
  players[0].end();
  await tick();
  assert.deepEqual(events.slice(-2), ["start", "synthesize Third sentence."]);
  jobs[2].resolve();
  players[1].end();
  await tick();
  assert.equal(players.length, 3);
  players[2].end();
  await playback;
});

test("abort stops active audio and tears down an in-flight lookahead", async t => {
  const { speak, events, jobs, players } = await harness(t);
  const abort = new AbortController();
  const playback = speak("Old sentence. Old lookahead.", { signal: abort.signal });
  const rejected = assert.rejects(playback, { name: "AbortError" });
  await tick();
  jobs[0].resolve();
  await tick();
  assert.equal(jobs.length, 2);
  abort.abort();
  await rejected;
  assert.deepEqual(events.slice(-2).sort(), ["stop", "terminate"]);

  const nextPlayback = speak("New sentence.");
  await tick();
  assert.equal(jobs.length, 3);
  jobs[1].resolve(); // A late result from the previous utterance is ignored.
  await tick();
  assert.equal(players.length, 1);
  jobs[2].resolve();
  await tick();
  players[1].end();
  await nextPlayback;
  assert.equal(players.length, 2);
});

test("an early lookahead failure is handled while current audio finishes", async t => {
  const { speak, jobs, players } = await harness(t);
  const playback = speak("First sentence. Broken sentence.");
  const rejected = assert.rejects(playback, /voice failed/);
  await tick();
  jobs[0].resolve();
  await tick();
  assert.ok(jobs[1], "lookahead must start before current playback ends");
  jobs[1].reject("voice failed");
  await tick(); // Node would detect an unhandled promise rejection here.
  players[0].end();
  await rejected;
  assert.equal(players.length, 1);
});

test("a replacement utterance discards a buffered lookahead", async t => {
  const { speak, events, jobs, players } = await harness(t);
  const original = speak("Old sentence. Buffered sentence.");
  const rejected = assert.rejects(original, { name: "AbortError" });
  await tick();
  jobs[0].resolve();
  await tick();
  jobs[1].resolve();
  await tick();

  const replacement = speak("New sentence.");
  await rejected;
  await tick();
  assert.deepEqual(events.slice(-2), ["stop", "synthesize New sentence."]);
  assert.equal(players.length, 1);

  jobs[2].resolve();
  await tick();
  players[1].end();
  await replacement;
  assert.equal(players.length, 2);
});

test("abort after the current audio ends takes precedence over a settled lookahead failure", async t => {
  const { speak, jobs, players } = await harness(t);
  const abort = new AbortController();
  const reason = new Error("user cancelled playback");
  const playback = speak("First sentence. Broken sentence.", { signal: abort.signal });
  const rejected = assert.rejects(playback, error => error === reason);
  await tick();
  jobs[0].resolve();
  await tick();
  jobs[1].reject("voice failed");
  await tick();
  players[0].onDisconnect = () => queueMicrotask(() => abort.abort(reason));
  players[0].end();
  await rejected;
  assert.equal(players.length, 1);
});
