# Chrome Web Store listing

Upload: `dist/sharekodi-extension-1.4.0.zip` (build with `python tools/build_extension_zip.py`; a version tag also attaches it to the GitHub Release).

## Store listing tab

- **Category:** Tools (Araçlar)
- **Language:** English as default; add Turkish as a second language.
- **Screenshots (1280×800), in this order:** `videos`, `remote`, `plain` (works without installing anything on Kodi), `guide` (three steps), `helper` (subtitle setup guide). Files: `store/shots/en-<name>.png` for English, `store/shots/tr-<name>.png` for Turkish.
- **Small promo tile (440×280):** `store/shots/en-tile-440x280.png` (Turkish: `tr-tile-440x280.png`). This is the picture shown in store search results.
- **Homepage URL:** https://github.com/MrSkyGodz/ShareKodi
- **Support URL:** https://github.com/MrSkyGodz/ShareKodi/issues

### Summary (shown under the name, max 132 characters)
The manifest's description is used: "Sends videos from any page (including ones inside iframes) to Kodi, and works as a Kodi remote in your browser."

### Description — English

ShareKodi sends the video you are watching in your browser to Kodi on your TV, and turns the browser into a Kodi remote.

Send videos to Kodi
• Finds the videos a page plays, including ones inside embedded players (iframes).
• Right-click a video or the page and choose "Send to Kodi", or pick one from the list in the ShareKodi window.
• HLS and DASH streams are preferred over plain files; YouTube links open in Kodi's YouTube add-on.
• Subtitles found on the page go to Kodi together with the video (needs the free ShareKodi Helper add-on in Kodi; the settings page walks you through installing it).

Show a tab on the TV
• One click shows the current tab on Kodi, with its sound: for pages whose video can't be sent on its own.
• Needs the free ShareKodi Helper add-on (1.3.5 or newer) in Kodi. The picture arrives with a short delay, so it suits watching, not games.

Kodi remote
• Play/pause, seek, stop, volume, arrow keys and OK, Back, Home, Menu, Info.
• Pick the subtitle and audio track from a list.
• Type or paste text into Kodi, or paste a link to play it.
• Keyboard shortcuts work on any tab: Alt+Shift+P play/pause, Alt+Shift+←/→ seek 30 s, Alt+Shift+K open the remote.

Setup
• Finds Kodi on your network. In Kodi, turn on Settings → Services → Control → "Allow remote control via HTTP".
• Works with Kodi 19 and later.

Privacy
ShareKodi has no servers. Settings stay in your browser, and videos and commands go only to the Kodi you choose. Nothing is collected or sent to the developer.

ShareKodi does not remove DRM; protected services (Netflix, Disney+ and similar) cannot be sent.
Kodi is a trademark of the XBMC Foundation. ShareKodi is an independent project, not made or endorsed by the XBMC Foundation.

### Açıklama — Türkçe

ShareKodi, tarayıcıda izlediğin videoyu televizyondaki Kodi'ye gönderir ve tarayıcını Kodi kumandasına çevirir.

Videoyu Kodi'ye gönder
• Sayfanın oynattığı videoları, gömülü oynatıcıların (iframe) içindekiler dahil bulur.
• Videoya ya da sayfaya sağ tıklayıp "Kodi'ye gönder"i seç ya da ShareKodi penceresindeki listeden birini seç.
• HLS ve DASH akışlarını düz dosyalara tercih eder; YouTube bağlantıları Kodi'nin YouTube eklentisinde açılır.
• Sayfada bulunan altyazılar videoyla birlikte Kodi'ye gider (Kodi'de ücretsiz ShareKodi Helper eklentisi gerekir; ayarlar sayfası kurulumu adım adım gösterir).

Sekmeyi TV'de göster
• Tek tıkla açık sekmeyi sesiyle birlikte Kodi'de gösterir: videosu tek başına gönderilemeyen sayfalar için.
• Kodi'de ücretsiz ShareKodi Helper eklentisi (1.3.5 ya da yenisi) gerekir. Görüntü kısa bir gecikmeyle gelir; oyun için değil, izlemek için uygundur.

Kodi kumandası
• Oynat/duraklat, sar, durdur, ses, yön tuşları ve Tamam, Geri, Ana menü, Menü, Bilgi.
• Altyazıyı ve ses dilini listeden seç.
• Kodi'ye yazı yaz ya da yapıştır; bir bağlantı yapıştırırsan oynatılır.
• Klavye kısayolları her sekmede çalışır: Alt+Shift+P oynat/duraklat, Alt+Shift+←/→ 30 sn sar, Alt+Shift+K kumandayı aç.

Kurulum
• Kodi'yi ağda kendisi bulur. Kodi'de Ayarlar → Hizmetler → Kontrol → "HTTP üzerinden uzaktan kontrole izin ver" açık olmalı.
• Kodi 19 ve sonrasıyla çalışır.

Gizlilik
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
