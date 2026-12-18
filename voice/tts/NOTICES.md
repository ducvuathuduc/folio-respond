# Folio local voice

Kokoro-82M v1.0, the af_heart style embedding, and the corresponding quantized
ONNX weights are Apache-2.0. Model by hexgrad and ONNX conversion by
onnx-community. The checkpoint revision and hashes are pinned in the build.

- https://huggingface.co/hexgrad/Kokoro-82M
- https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/tree/1939ad2a8e416c0acfeecc08a694d14ef25f2231

English pronunciation uses the unchanged English subset of misaki-js 0.2.0 by
Crealika, an Apache-2.0 port of hexgrad's Misaki. Its English BART fallback and
lexicons are Apache-2.0 and its spaCy tokenizer inputs are MIT. See
`misaki/LICENSE`, `misaki/NOTICE`, and `misaki/THIRD_PARTY_NOTICES.md`.

- https://github.com/CrealikaCom/misaki-js
- https://github.com/hexgrad/misaki

ONNX Runtime Web 1.31.1 by Microsoft is MIT licensed. See the runtime's license
and third-party notices next to these files.
