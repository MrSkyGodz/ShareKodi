// Offscreen document: holds the captured tab stream, the encoders and the socket to the TV
// (the service worker may sleep; this page stays while sharing). Only chrome.runtime is available here.
/* global LiveSender */

let sender = null;

function status(s) {
  chrome.runtime.sendMessage({ type: 'live-status', status: s }).catch(() => {});
}

async function connect(stream, wsUrl, opts) {
  // The helper opens its listener when Kodi passes it the start notification: allow it a moment.
  let last;
  for (let i = 0; i < 6; i++) {
    const s = new LiveSender(stream, wsUrl, opts, status);
    try {
      await s.start();
      return s;
    } catch (e) {
      last = e;
      if (e.message !== 'socket' && e.message !== 'socket timeout') throw e;
      await new Promise(r => setTimeout(r, 500));
    }
  }
  throw last;
}

chrome.runtime.onMessage.addListener((msg, sender_, reply) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'live-start') {
    (async () => {
      sender?.stop('replaced');
      const constraint = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: msg.streamId } };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: constraint,
        video: { mandatory: { ...constraint.mandatory, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } }
      });
      // Capturing mutes the tab on the PC; play it here too only if asked.
      if (msg.playLocal) {
        const ac = new AudioContext();
        ac.createMediaStreamSource(stream).connect(ac.destination);
      }
      status({ state: 'connecting' });
      sender = await connect(stream, msg.wsUrl, msg.opts || {});
    })().then(() => reply({ ok: true }), e => {
      status({ state: 'stopped', reason: e.message });
      reply({ ok: false, error: e.message });
    });
    return true;
  }
  if (msg.type === 'live-stop') {
    sender?.stop('stopped');
    sender = null;
    reply({ ok: true });
  }
});
