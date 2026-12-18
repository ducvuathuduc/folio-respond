const abortError = () => new DOMException('Voice setup cancelled.', 'AbortError');

export async function createRemoteProvider({ token, voiceId, ink }, loadAdapter = () => import('/cartesia/adapter.mjs')) {
  const accessToken = typeof token === 'string' ? token.trim() : '';
  if (!accessToken || /^(sk_|Bearer\s)/i.test(accessToken) || /\s/.test(accessToken)) {
    throw new Error('Enter a short-lived Cartesia access token.');
  }
  if (voiceId && !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(voiceId)) {
    throw new Error('Enter a Cartesia voice ID in UUID format.');
  }
  try {
    const { connect } = await loadAdapter();
    const voice = await connect({ token: accessToken, voiceId: voiceId || undefined, language: 'en' });
    const live = ink === 'ink-2';
    return {
      label: live ? 'Cartesia · Ink 2' : 'Cartesia · Ink Whisper',
      remote: true,
      speak: voice.speak,
      transcribe: live ? voice.transcribeLive : voice.transcribe,
    };
  } catch {
    throw new Error('Cartesia setup failed. Check that Folio is running in the private local edition.');
  }
}

export function configure() {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    return Promise.reject(new Error('Cartesia setup requires the private local edition.'));
  }
  const previous = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Set up Cartesia voice');
  dialog.innerHTML = `
    <form autocomplete="off">
      <header><h2>Set up Cartesia voice</h2></header>
      <div class="dialogbody">
        <p>Play sends the current passage to Cartesia. Microphone and audio-file transcription send your audio to Cartesia. Usage draws from your Cartesia account credits.</p>
        <label>Short-lived Cartesia access token
          <input name="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
        </label>
        <label>Voice ID (optional)
          <input name="voiceId" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Use the default voice">
        </label>
        <label>Transcription model
          <select name="ink">
            <option value="ink-whisper">Ink Whisper (batch)</option>
            <option value="ink-2">Ink 2 (WebSocket, up to 60 seconds)</option>
          </select>
        </label>
        <p role="alert" hidden></p>
      </div>
      <footer class="actions">
        <button type="button" class="btn" data-action="cancel">Cancel</button>
        <button type="button" class="btn" data-action="local">Use on-device voice</button>
        <button type="submit" class="primary">Use Cartesia</button>
      </footer>
    </form>`;

  const form = dialog.querySelector('form');
  const tokenInput = form.elements.namedItem('token');
  const submit = dialog.querySelector('button[type="submit"]');
  const errorBox = dialog.querySelector('[role="alert"]');
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value, error) => {
      if (settled) return;
      settled = true;
      tokenInput.value = '';
      if (dialog.open) dialog.close();
      dialog.remove();
      previous?.focus();
      if (error) reject(error);
      else resolve(value);
    };
    const cancel = () => finish(null, abortError());
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      cancel();
    });
    dialog.addEventListener('close', cancel);
    dialog.querySelector('[data-action="cancel"]').addEventListener('click', cancel);
    dialog.querySelector('[data-action="local"]').addEventListener('click', () => finish(null));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      submit.disabled = true;
      errorBox.hidden = true;
      try {
        const result = await createRemoteProvider({
          token: tokenInput.value,
          voiceId: form.elements.namedItem('voiceId').value.trim(),
          ink: form.elements.namedItem('ink').value,
        });
        finish(result);
      } catch (error) {
        if (settled) return;
        errorBox.textContent = error.message;
        errorBox.hidden = false;
        submit.disabled = false;
      }
    });
    document.body.append(dialog);
    try {
      dialog.showModal();
    } catch {
      finish(null, new Error('Cartesia setup could not open.'));
    }
  });
}
