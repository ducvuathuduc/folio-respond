import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['adapter.mjs'],
  outfile: 'dist/adapter.mjs',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: ['es2022'],
  legalComments: 'eof',
  minify: true,
});
