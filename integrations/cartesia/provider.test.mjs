import assert from 'node:assert/strict';
import { test } from 'node:test';

test('private provider validates the token before importing Cartesia', async () => {
  const { createRemoteProvider } = await import('./provider.mjs');
  let loads = 0;
  const loader = async () => { loads++; throw new Error('unexpected load'); };
  await assert.rejects(() => createRemoteProvider({ token: 'sk_car_fixture' }, loader), /short-lived/i);
  assert.equal(loads, 0);
});

test('Ink 2 selection maps the standard transcribe call to the live adapter', async () => {
  const { createRemoteProvider } = await import('./provider.mjs');
  const ask = new Blob(['sample']);
  const config = { token: 'ephemeral-fixture', ink: 'ink-2' };
  const provider = await createRemoteProvider(config, async () => ({
    connect: async ({ token }) => {
      assert.equal(token, config.token);
      return {
        speak: async () => {},
        transcribe: async () => { throw new Error('unexpected batch call'); },
        transcribeLive: async blob => {
          assert.equal(blob, ask);
          return 'A pilot withdrew.';
        },
      };
    },
  }));
  assert.equal(provider.remote, true);
  assert.equal(await provider.transcribe(ask), 'A pilot withdrew.');
  assert.equal(JSON.stringify(provider).includes(config.token), false);
});
