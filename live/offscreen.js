// Offscreen document: holds the captured tab stream, the encoders and the socket to the TV
// (the service worker may sleep; this page stays while sharing). Only chrome.runtime is available here.
/* global LiveSender */

let sender = null;

function status(s) {
  chrome.runtime.sendMessage({ type: 'live-status', status: s }).catch(() => {});
}

const CONNECT_TRIES = 6;       // the helper opens its listener only after Kodi hands it the start notice
const CONNECT_RETRY_MS = 500;
const CAPTURE_MAX = { maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 }; // what Chrome captures; sender scales it

async function connect(stream, wsUrl, opts) {
  let last;
  for (let i = 0; i < CONNECT_TRIES; i++) {
    const s = new LiveSender(stream, wsUrl, opts, status);
    try {
      await s.start();
      return s;
    } catch (e) {
      last = e;
      if (e.message !== 'socket' && e.message !== 'socket timeout') throw e;
      await new Promise(r => setTimeout(r, CONNECT_RETRY_MS));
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
        video: { mandatory: { ...constraint.mandatory, ...CAPTURE_MAX } }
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
