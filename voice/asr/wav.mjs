const sampleRate = 16000;
const maxSeconds = 120;
export const maxWavBytes = sampleRate * 2 * maxSeconds + 65536;

export function decodeWav(buffer) {
  const view = new DataView(buffer);
  const word = (offset, name) => name.split("").every((character, index) =>
    view.getUint8(offset + index) === character.charCodeAt(0));
  if (view.byteLength < 44 || !word(0, "RIFF") || !word(8, "WAVE")) {
    throw new Error("Choose a WAV recording in 16-bit, 16 kHz mono PCM format.");
  }
  const end = view.getUint32(4, true) + 8;
  let format, data;
  if (end > view.byteLength || end < 44) throw new Error("The WAV recording is incomplete.");
  for (let offset = 12; offset + 8 <= end;) {
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > end) throw new Error("The WAV recording is incomplete.");
    if (word(offset, "fmt ") && length >= 16 && !format) format = start;
    if (word(offset, "data") && !data) data = {start, length};
    offset = start + length + (length % 2);
  }
  if (!format || view.getUint16(format, true) !== 1 ||
      view.getUint16(format + 2, true) !== 1 || view.getUint32(format + 4, true) !== sampleRate ||
      view.getUint16(format + 12, true) !== 2 || view.getUint16(format + 14, true) !== 16) {
    throw new Error("Choose a WAV recording in 16-bit, 16 kHz mono PCM format.");
  }
  if (!data || !data.length || data.length % 2) throw new Error("The WAV recording has no complete samples.");
  const count = data.length / 2;
  if (count > sampleRate * maxSeconds) throw new Error("The WAV recording exceeds two minutes.");
  const samples = new Float32Array(count);
  for (let index = 0; index < count; index++) {
    samples[index] = view.getInt16(data.start + index * 2, true) / 32768;
  }
  return samples;
}
