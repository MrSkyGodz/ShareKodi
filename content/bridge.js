// ShareKodi — extension side (isolated world) of hook.js.
// Forwards what hook.js found in this frame to background.js, which knows the tab and frame.
const MAX_CONTENT = 1536 * 1024;
const str = v => (typeof v === 'string' ? v.slice(0, 200) : '');

window.addEventListener('sharekodi:page', e => {
  if (window !== window.top || typeof e.detail !== 'string') return;
  let p;
  try { p = JSON.parse(e.detail); } catch { return; }
  const image = typeof p?.image === 'string' && /^https?:/i.test(p.image) ? p.image.slice(0, 2000) : '';
  chrome.runtime.sendMessage({ type: 'page', title: str(p?.title), image }).catch(() => { /* extension reloaded */ });
});

window.addEventListener('sharekodi:found', e => {
  if (typeof e.detail !== 'string') return;
  let item;
  try { item = JSON.parse(e.detail); } catch { return; }
  if (!item || typeof item.url !== 'string') return;
  const content = typeof item.content === 'string' && item.content.length <= MAX_CONTENT ? item.content : '';
  // blob: addresses only make sense together with the playlist text.
  if (!/^https?:/i.test(item.url) && !(item.url.startsWith('blob:') && content)) return;
  chrome.runtime.sendMessage({
    type: 'found',
    url: item.url,
    kind: str(item.kind),
    how: str(item.how),
    note: str(item.note),
    lang: str(item.lang),
    label: str(item.label),
    content,
    referer: location.href
  }).catch(() => { /* extension reloaded: ignore */ });
});
