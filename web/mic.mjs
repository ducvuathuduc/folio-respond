const RATE = 16000;
const PROCESSOR = 'folio-microphone';

if (typeof registerProcessor === 'function') {
  class Microphone extends AudioWorkletProcessor {
    process(inputs) {
      const channel = inputs[0][0];
      if (channel) {
        const pcm = new Float32Array(channel);
        this.port.postMessage(pcm, [pcm.buffer]);
      }
      return true;
    }
  }
  registerProcessor(PROCESSOR, Microphone);
}

export function toWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (offset, text) => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
  };
  ascii(0,'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  ascii(8,'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36,'data');
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buffer], {type:'audio/wav'});
}

export async function normalizeAudio(blob) {
  if (!blob?.size) throw Error('Choose a nonempty audio file.');
  if (!globalThis.OfflineAudioContext) throw Error('This browser cannot decode audio files.');
  const decoder = new OfflineAudioContext(1, 1, RATE);
  let decoded;
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw Error('Could not read this audio file. Choose a supported file such as WAV or MP3.');
  }
  if (decoded.duration > 30) throw Error('Choose audio that is no longer than 30 seconds.');
  if (!decoded.length) throw Error('Choose a nonempty audio file.');

  if (decoded.numberOfChannels === 1) return toWav(decoded.getChannelData(0), RATE);
  const mono = new Float32Array(decoded.length);
  for (let index = 0; index < decoded.numberOfChannels; index++) {
    const channel = decoded.getChannelData(index);
    for (let sample = 0; sample < channel.length; sample++) mono[sample] += channel[sample] / decoded.numberOfChannels;
  }
  return toWav(mono, RATE);
}

const abortError = () => new DOMException('Microphone recording cancelled.', 'AbortError');
const release = stream => stream?.getTracks().forEach(track => track.stop());

function recordingError(error) {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return Error('Microphone access was denied. Allow it in your browser and try again.');
  if (error.name === 'NotFoundError') return Error('No microphone was found. Connect a microphone and try again.');
  return Error('Could not start the microphone. Check that it is available and try again.');
}

export async function capture({signal, onLevel, onReady, onChunk, maxSeconds = 18} = {}) {
  if (signal?.aborted) throw abortError();
  if (!globalThis.navigator?.mediaDevices?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode) {
    throw Error('Microphone recording requires a supported browser and a secure page.');
  }
  if (navigator.userActivation && !navigator.userActivation.isActive) {
    throw Error('Use the microphone button to start recording.');
  }
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) throw Error('Recording duration must be positive.');

  return new Promise((resolve, reject) => {
    let stream;
    let context;
    let source;
    let processor;
    let timer;
    let finished = false;
    let length = 0;
    let sumSquares = 0;
    let levelSquares = 0;
    let levelLength = 0;
    const chunks = [];
    const abort = () => finish(abortError());

    function finish(error) {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      if (processor) {
        processor.port.onmessage = null;
        processor.port.close();
        processor.disconnect();
      }
      source?.disconnect();
      release(stream);
      if (context && context.state !== 'closed') void context.close().catch(() => {});
      if (error) return reject(error);
      if (!length || Math.sqrt(sumSquares / length) < 0.003) {
        return reject(Error('No audible sound was recorded. Check your microphone and try again.'));
      }
      const samples = new Float32Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
      }
      resolve(toWav(samples, RATE));
    }

    signal?.addEventListener('abort', abort, {once:true});
    async function start() {
      context = new AudioContext({sampleRate:RATE});
      // Start the context inside the initiating gesture while permission is pending.
      const resumed = context.resume();
      void resumed.catch(() => {});
      const granted = await navigator.mediaDevices.getUserMedia({audio:true});
      if (finished) return release(granted);
      stream = granted;
      await resumed;
      if (finished) return;
      await context.audioWorklet.addModule(import.meta.url);
      if (finished) return;

      processor = new AudioWorkletNode(context, PROCESSOR, {channelCount:1, channelCountMode:'explicit'});
      processor.onprocessorerror = () => finish(Error('Microphone recording stopped unexpectedly. Try again.'));
      const limit = Math.max(1, Math.round(maxSeconds * RATE));
      processor.port.onmessage = ({data}) => {
        if (finished) return;
        const next = data.subarray(0, limit - length);
        chunks.push(next);
        length += next.length;
        let squares = 0;
        for (const sample of next) squares += sample * sample;
        sumSquares += squares;
        levelSquares += squares;
        levelLength += next.length;
        if (onChunk) {
          // The chunk is shared with the final recording; consumers must not modify it.
          try {
            onChunk(next);
          } catch (error) {
            return finish(error);
          }
          if (finished) return;
        }
        if (levelLength >= RATE / 20 || length === limit) {
          onLevel?.(Math.min(1, Math.sqrt(levelSquares / levelLength)));
          levelSquares = 0;
          levelLength = 0;
        }
        if (length >= limit) finish();
      };
      source = context.createMediaStreamSource(stream);
      source.connect(processor);
      processor.connect(context.destination);
      timer = setTimeout(() => finish(), maxSeconds * 1000);
      onReady?.(() => finish());
    }
    void start().catch(error => finish(recordingError(error)));
  });
}
