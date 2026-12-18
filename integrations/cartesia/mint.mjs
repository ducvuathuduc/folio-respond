import Cartesia from '@cartesia/cartesia-js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function mint(apiKey) {
  if (typeof apiKey !== 'string' || !/^sk_car_[a-zA-Z0-9_-]+$/.test(apiKey.trim())) {
    throw new Error('A Cartesia API key is required.');
  }
  try {
    const client = new Cartesia({ apiKey: apiKey.trim(), logLevel: 'off', maxRetries: 0, timeout: 15000 });
    const { token } = await client.accessToken.create({
      expires_in: 120,
      grants: { tts: true, stt: true },
    });
    if (typeof token !== 'string' || !token || /\s/.test(token)) throw new Error();
    return token;
  } catch {
    throw new Error('Cartesia could not mint an access token. Check the API key and account.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== '--stdout') {
    process.stderr.write('Use node mint.mjs --stdout only when piping directly to a trusted local recipient.\n');
    process.exitCode = 2;
  } else {
    try {
      const token = await mint(process.env.CARTESIA_API_KEY);
      process.stdout.write(token + '\n');
    } catch (error) {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    }
  }
}
