// Big clock in seconds.milliseconds (from the PC's clock), a white flash and a beep at each full second.
// Film the PC screen and the TV together: the difference between the two clocks is the delay.
const ms = document.getElementById('ms'), flash = document.getElementById('flash');
let ac = null, lastSec = -1;
document.getElementById('go').onclick = () => {
  ac = new AudioContext();
  document.getElementById('go').remove();
};
function beep() {
  if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = 1000; g.gain.value = 0.4;
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + 0.08);
}
function tick() {
  const now = Date.now();
  const sec = Math.floor(now / 1000);
  ms.textContent = ((now % 100000) / 1000).toFixed(3);
  if (sec !== lastSec) { lastSec = sec; beep(); }
  flash.style.opacity = now % 1000 < 80 ? 1 : 0;
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
