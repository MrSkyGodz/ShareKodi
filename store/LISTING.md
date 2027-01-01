# Chrome Web Store listing

Upload: `dist/sharekodi-extension-1.4.0.zip` (build with `python tools/build_extension_zip.py`; a version tag also attaches it to the GitHub Release).

## Store listing tab

- **Category:** Tools (Araçlar)
- **Language:** English as default; add Turkish as a second language.
- **Screenshots (1280×800), in this order:** `playing`, `videos`, `remote`, `plain` (what works without the helper and what it adds), `guide` (three steps). Files: `store/shots/en-<name>.png` for English, `store/shots/tr-<name>.png` for Turkish. To remake them: serve the repo root (`python -m http.server`) and open `store/shots/shot.html?kind=<name>&lang=<en|tr>` at 1280×800; the popup shots use the real popup with example data from `store/shots/mock.js`.
- **Promo video (YouTube link in the store):** `store/video/sharekodi-promo-en.mp4` / `-tr.mp4`, 30 s, 1080p, made with Remotion in `store/promo`. To remake it after a UI change: serve the repo root on port 8769, run `node capture.mjs` in `store/promo` (it redraws the popup and setup frames from the real pages with `store/shots/mock.js`), then `npx remotion render PromoEN ../video/sharekodi-promo-en.mp4` (and `PromoTR`).
- **Small promo tile (440×280):** `store/shots/en-tile-440x280.png` (Turkish: `tr-tile-440x280.png`). This is the picture shown in store search results.
- **Homepage URL:** https://github.com/MrSkyGodz/ShareKodi
- **Support URL:** https://github.com/MrSkyGodz/ShareKodi/issues

### Summary (shown under the name, max 132 characters)
The manifest's description is used: "Sends videos from any page (including ones inside iframes) to Kodi, and works as a Kodi remote in your browser."

### Description — English

The store shows this as plain text: keep the emoji headings and the • bullets. On each release, replace the "What's new" block with that version's changes (the one before goes away).

📺 ShareKodi sends the video you are watching in your browser to Kodi on your TV, and turns the browser into a Kodi remote.

✨ WHAT'S NEW IN 1.4.0
• New "Playing" tab: the film's picture, a big play button, previous / next video, −30 / +30, subtitles, audio and volume on one screen.
• Up next: queue videos in Kodi and play, remove or clear them from the browser.
• Resolution in the list: see 1920x1080, 1280x720… next to each found video before you send it.
• Kodi shows the page's title and picture instead of a bare file name.
• Playback speed, a sleep timer, and resume where you left off.
• Several Kodis: switch between the living room and the bedroom in one click.
• Easier setup: finds Kodi on any port, can turn on Kodi's remote control for you, and installs the helper with one "Yes" on the TV.

▶️ SEND VIDEOS TO KODI
• Finds the videos a page plays, including ones inside embedded players (iframes).
• Right-click a video or the page and choose "Send to Kodi", or pick one from the list in the ShareKodi window.
• HLS and DASH streams are preferred over plain files; YouTube links open in Kodi's YouTube add-on.
• Subtitles found on the page go to Kodi together with the video.

🖥️ SHOW A TAB ON THE TV
• One click shows the current tab on Kodi, with its sound: for pages whose video can't be sent on its own.
• The picture arrives with a short delay, so it suits watching, not games.

🎮 KODI REMOTE
• Play/pause, seek, stop, volume, arrow keys and OK, Back, Home, Menu, Info.
• Pick the subtitle and audio track from a list; your preferred languages are chosen automatically.
• Type or paste text into Kodi, or paste a link to play it.
• Keyboard shortcuts work on any tab: Alt+Shift+P play/pause, Alt+Shift+←/→ seek 30 s, Alt+Shift+K open the remote.

⚙️ SETUP
• Works with Kodi 19 and later. Finds Kodi on your network by itself.
• Subtitles, the queue, screen sharing and resume need the free ShareKodi Helper add-on; the settings page installs it step by step.

🔒 PRIVACY
ShareKodi has no servers. Settings stay in your browser, and videos and commands go only to the Kodi you choose. Nothing is collected or sent to the developer.

ShareKodi does not remove DRM; protected services (Netflix, Disney+ and similar) cannot be sent.
Kodi is a trademark of the XBMC Foundation. ShareKodi is an independent project, not made or endorsed by the XBMC Foundation.

### Açıklama — Türkçe

📺 ShareKodi, tarayıcıda izlediğin videoyu televizyondaki Kodi'ye gönderir ve tarayıcını Kodi kumandasına çevirir.

✨ 1.4.0'DA YENİ
• Yeni "Oynatılan" sekmesi: filmin resmi, büyük oynat düğmesi, önceki / sonraki video, −30 / +30, altyazı, ses dili ve ses tek ekranda.
• Sıradakiler: videoları Kodi'de sıraya ekle; tarayıcıdan oynat, çıkar ya da sırayı temizle.
• Listede çözünürlük: bulunan her videonun yanında 1920x1080, 1280x720… göndermeden önce görünür.
• Kodi çıplak dosya adı yerine sayfanın başlığını ve resmini gösterir.
• Oynatma hızı, uyku zamanlayıcısı ve kaldığın yerden devam.
• Birden fazla Kodi: salon ile yatak odası arasında tek tıkla geç.
• Daha kolay kurulum: Kodi'yi hangi portta olursa bulur, Kodi'nin uzaktan kontrolünü senin için açabilir, yardımcıyı TV'de tek "Evet" ile kurar.

▶️ VİDEOYU KODİ'YE GÖNDER
• Sayfanın oynattığı videoları, gömülü oynatıcıların (iframe) içindekiler dahil bulur.
• Videoya ya da sayfaya sağ tıklayıp "Kodi'ye gönder"i seç ya da ShareKodi penceresindeki listeden birini seç.
• HLS ve DASH akışlarını düz dosyalara tercih eder; YouTube bağlantıları Kodi'nin YouTube eklentisinde açılır.
• Sayfada bulunan altyazılar videoyla birlikte Kodi'ye gider.

🖥️ SEKMEYİ TV'DE GÖSTER
• Tek tıkla açık sekmeyi sesiyle birlikte Kodi'de gösterir: videosu tek başına gönderilemeyen sayfalar için.
• Görüntü kısa bir gecikmeyle gelir; oyun için değil, izlemek için uygundur.

🎮 KODİ KUMANDASI
• Oynat/duraklat, sar, durdur, ses, yön tuşları ve Tamam, Geri, Ana menü, Menü, Bilgi.
• Altyazıyı ve ses dilini listeden seç; tercih ettiğin diller kendiliğinden seçilir.
• Kodi'ye yazı yaz ya da yapıştır; bir bağlantı yapıştırırsan oynatılır.
• Klavye kısayolları her sekmede çalışır: Alt+Shift+P oynat/duraklat, Alt+Shift+←/→ 30 sn sar, Alt+Shift+K kumandayı aç.

⚙️ KURULUM
• Kodi 19 ve sonrasıyla çalışır. Kodi'yi ağda kendisi bulur.
• Altyazı, sıra, ekran paylaşımı ve kaldığın yerden devam için Kodi'de ücretsiz ShareKodi Helper eklentisi gerekir; ayarlar sayfası adım adım kurar.

🔒 GİZLİLİK
ShareKodi'nin sunucusu yoktur. Ayarlar tarayıcında kalır; videolar ve komutlar yalnızca seçtiğin Kodi'ye gider. Hiçbir veri toplanmaz ya da geliştiriciye gönderilmez.

ShareKodi DRM'yi kaldırmaz; korumalı servisler (Netflix, Disney+ ve benzerleri) gönderilemez.
Kodi, XBMC Foundation'ın ticari markasıdır. ShareKodi bağımsız bir projedir; XBMC Foundation tarafından yapılmamış ya da onaylanmamıştır.

## Privacy practices tab

**Single purpose:**
Send the video playing on the current web page to the user's own Kodi media center, and control that Kodi from the browser.

**Permission justifications:**
- **contextMenus:** Adds "Send to Kodi" to the right-click menu on videos, links and pages.
- **storage:** Saves the Kodi address, login and preferences, keeps the list of videos found in each open tab until the tab is closed or goes to another page, and keeps a history of found videos on this computer for the time the user chooses (off to 30 days, 1 day by default; incognito is never saved) so they can be sent again.
- **webRequest:** Sees which video and subtitle files a page loads (including inside embedded players), and the Referer the browser sends with them, so the right file can be passed to Kodi. Requests are only observed, never blocked or changed.
- **notifications:** Tells the user whether a video started on Kodi or why it failed, when sending from the right-click menu or a keyboard shortcut.
- **cookies:** Only when the user turns on "send session cookies" in settings (off by default): passes the site's cookies to Kodi so it can play videos from sites that need a login.
- **tabCapture:** When the user presses "Show this tab on TV", captures that tab's picture and sound so it can be shown on the user's Kodi. Only the tab the user chose, only until they stop.
- **offscreen:** Keeps the captured tab's encoder and the connection to the user's Kodi running while sharing (the background service worker may be stopped by the browser). Used only during sharing.
- **declarativeNetRequestWithHostAccess:** Before sending a video, the extension reads its first few bytes to show its resolution and to tell a playlist from a file. Some video servers answer only when the request carries the page's Referer, which an extension request cannot set itself. A short-lived session rule adds that Referer only to the extension's own request for that one video host (never to pages or other requests) and is removed right after.
- **clipboardRead:** The paste button in the remote reads the clipboard only when pressed, to put a link or text into the box.
- **Host permission (<all_urls>):** Videos can be on any site, and embedded players come from other domains, so the extension needs to see media requests and page content on every site. It also needs to reach the user's Kodi, whose address on the local network is entered by the user.
- **Remote code:** No. All code is in the package.

**Data usage (check these):**
- Collected data types: "Authentication information" (the Kodi user name and password, stored locally only), "Website content" (video addresses found on the page) and "Web history" (the found videos kept with their page title and address in the local history). All are used only for the extension's single purpose and are sent only to the user's own Kodi.
- Certify: not sold to third parties; not used for unrelated purposes; not used for creditworthiness.

**Privacy policy URL:** https://mrskygodz.github.io/ShareKodi/privacy.html
