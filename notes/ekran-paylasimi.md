# Ekran / Sekme Paylaşımı → Kodi: Teknoloji Araştırması

*Tarih: 2026-12-29 · Kapsam: yalnızca araştırma, ürün kodunda değişiklik yok · Hedef cihazlar: Windows 10 + Chrome → TCL Android TV 11, Kodi 21.2 Omega (64-bit), büyük olasılıkla Wi-Fi*

Etiketler: **[kaynak]** birincil kaynakla doğrulandı · **[tahmin]** benim hesabım veya varsayımım · **[doğrulanmadı]** yalnızca ikincil, anekdot niteliğinde ya da hiç kaynak bulunamadı.

---

## 0. Kısa cevap

- **Yapılabilir ve tek tıkla çalışabilir.** Popup'taki "Bu sekmeyi TV'de göster" düğmesi `chrome.tabCapture` + offscreen document + WebCodecs (donanımsal H.264) + MPEG-TS üretir. Bu akış WebSocket ile TV'deki ShareKodi Helper'a gider; helper da akışı Kodi'ye yerel bir URL olarak açtırır.
- **"Piyasadakinden hızlı" hedefi Kodi'nin oynatıcısıyla büyük olasılıkla tutmaz.** Chromium'un kendi sekme yansıtması (Chromecast) alıcı tarafında varsayılan olarak **200 ms** oynatma gecikmesi hedefler ([mirror_settings.h](https://github.com/chromium/chromium/blob/main/components/mirroring/service/mirror_settings.h)). Kodi'nin canlı akış (realtime) yolu ise başlangıçta sese bilerek **400 ms** ek tampon koyar ([VideoPlayer.cpp#L2052](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L2052)). Gerçekçi hedef **~0,6–1,2 sn** gecikme, yani "video/dizi izlemek için akıcı ama oyun için değil". **[tahmin]**
- **Bütünlük (yeşil kare, bulaşma, A/V kayması olmaması) gecikmeden daha kolay garanti edilir.** TCP/WebSocket taşıma, sık anahtar kare, sabit kare hızı ve gönderici tarafında yalnızca tam GOP'ları atma ile sağlanır.

---

## 1. Tarayıcıda yakalama

| Yöntem | Kullanıcı etkileşimi | Ses | Not |
|---|---|---|---|
| `chrome.tabCapture.getMediaStreamId` → offscreen document'te `getUserMedia({chromeMediaSource:'tab'})` | **1 tık** (eklenti simgesi / popup düğmesi), seçici penceresi yok | Sekme sesi, tüm platformlarda | Chrome 116+ gerekir; MV3'te önerilen yol budur ([Chrome docs](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)) **[kaynak]** |
| `getDisplayMedia` (offscreen, `DISPLAY_MEDIA` nedeni) | Tık + Chrome'un seçici penceresi (sekme/pencere/ekran) | Tüm ekranda sistem sesi Windows'ta destekleniyor (`systemAudio`) ([Chrome docs](https://developer.chrome.com/docs/web-platform/screen-sharing-controls)) | Tüm ekran için tek seçenek budur **[kaynak]** |
| `chrome.desktopCapture` | Tık + seçici | getDisplayMedia ile benzer | Ek izin uyarısı getirir; burada avantajı yok |

Önemli ayrıntılar:
- `tabCapture` yalnızca eklenti çağrıldıktan sonra aktif sekmede başlatılabilir. Stream ID tek kullanımlıktır ve birkaç saniye içinde kullanılmazsa geçersiz olur ([tabCapture referansı](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)) **[kaynak]**. Popup'ta video yakalamaya çalışmak popup'ı kapatır, bu yüzden yakalama **offscreen document**'te yapılmalıdır ([Chrome docs](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)) **[kaynak]**.
- Sekme yakalanınca sekmenin sesi PC'de susar. Sesi PC'de de duymak isteyen için `AudioContext` ile hoparlöre geri yönlendirmek gerekir (aynı doküman) **[kaynak]**. TV'de izlerken PC'nin sessiz kalması zaten istenen davranıştır.
- **DRM'li içerik** (Netflix, Disney+ vb.) yakalamada siyah çıkabilir; ses bazen gelir ([SO raporu](https://stackoverflow.com/questions/74452465)). Chrome'daki kesin davranış **[doğrulanmadı]**. Bunu kullanıcıya baştan söylemek gerekir.
- Yeni izinler: `tabCapture`, `offscreen`. Bunların Chrome Web Store'da yeni bir izin uyarısı tetikleyip tetiklemediği **[doğrulanmadı]**. Mağaza incelemesini uzatmamak için `optional_permissions` ile ilk kullanımda istemek mantıklı (tabCapture'ın optional olarak verilebildiği **[doğrulanmadı]**).

**En basit UX:** Popup'ta tek düğme. Sekme modunda seçici yoktur, ekran modunda Chrome'un kendi seçicisi açılır.

## 2. Tarayıcıda kodlama

**MediaRecorder:**
- Chrome WebM (VP8/VP9/AV1/H.264 + Opus) ve Chrome 126'dan beri fragmented MP4 (H.264 + AAC) kaydedebiliyor ([blink-dev Intent to Ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/p1OMVj1FrMI); sürüm numarası yalnızca [üçüncü taraf tablosunda](https://blog.addpipe.com/mediarecorder-api) geçiyor, **[doğrulanmadı]**).
- Anahtar kare aralığı `videoKeyFrameIntervalDuration`/`Count` ile ayarlanabiliyor ([Intent to Ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/2ydi1kTIlp0)) **[kaynak]**. **İsteğe bağlı anahtar kare** (Wi-Fi takılmasından sonra "şimdi bir I-frame ver") ise **yok**.
- Kare başına gecikme ve bit hızı denetimi kaba. Çıktı konteyner baytı olarak gelir; kare sınırlarını görmek için baytları tekrar ayrıştırmak gerekir.

**WebCodecs (`VideoEncoder` / `AudioEncoder`), önerilen yol:**
- `latencyMode: "realtime"` modu kare hızı ve bit hızı hedeflerine sıkı uyar, gerekirse kare atar ([W3C konuşması](https://www.w3.org/2021/03/media-production-workshop/talks/chris-cunningham-webcodecs-videoencoderconfig.html)) **[kaynak]**.
- Windows'ta donanım kodlama yapılıyor: yeni sürümlerde destekli GPU'larda D3D12, diğerlerinde Media Foundation ([Chrome blog](https://developer.chrome.com/blog/d3d12-video-encoding)) **[kaynak]**. Destek `VideoEncoder.isConfigSupported()` ile çalışma anında kontrol edilmeli.
- `encode(frame, {keyFrame:true})` ile **istenen anda anahtar kare** üretilebilir; bütünlük için kritik özellik budur.
- `avc: {format: 'annexb'}` ile doğrudan Annex-B H.264 alınır. Bu da MPEG-TS'e en kolay giden biçim.
- Ses için Opus her yerde var. AAC kodlama platform kodlayıcısına bağlı **[doğrulanmadı]**. MPEG-TS içinde AAC (ADTS), Kodi/ffmpeg için en güvenli seçim. Opus-in-TS de ffmpeg'de destekleniyor ama daha az test edilmiş.
- Milisaniye cinsinden kodlayıcı gecikmesi için ölçülmüş birincil kaynak bulamadım. Donanım H.264 için kare başına **~5–20 ms** **[tahmin]**.

**Muxer:** Mediabunny (mp4-muxer/webm-muxer'ın halefi) `MpegTsOutputFormat` ve `StreamTarget` sunuyor ve "append-only" yazıyor ([mediabunny output formats](https://mediabunny.dev/guide/output-formats)) **[kaynak]**. MPEG-TS için ayrı bir "flush/latency" ayarı belgelenmemiş. Paket başına `onPacket` geri çağrısı var, bu da gecikmeyi kontrol etmeye yeter **[kaynak]**. Alternatif: ~300 satırlık kendi TS muxer'ımız (PAT/PMT/PES, sabit PID'ler).

**Konteyner seçimi:** MPEG-TS. Gerekçe: (a) Kodi ilk açılışta mpegts için analizi 0,5 sn ile sınırlıyor (bkz. §4); (b) yayın ortasından katılmaya ve tekrar senkronizasyona dayanıklı; (c) WebM'e göre canlı akışta daha az belirsizlik var. Fragmented MP4'ün akış olmayan (non-seekable) girişte ffmpeg mov demuxer'ıyla çalışması **[doğrulanmadı]**.

## 3. TV'ye taşıma

- **MV3 eklentisi UDP açamaz.** `chrome.sockets` yalnızca (kullanımdan kalkmış) Chrome Apps içindi. Direct Sockets API ise Isolated Web App'lere özel **[kaynak: genel bilgi, burada ayrıca alıntılanmadı → doğrulanmadı]**. Eklentinin elinde fetch, WebSocket ve WebRTC var.
- **Akan HTTP POST (fetch + ReadableStream) HTTP/1.1'de çalışmaz.** Chrome bu isteği HTTP/1.x bağlantısında reddediyor ([Chrome docs](https://developer.chrome.com/docs/capabilities/web-apis/fetch-streaming-requests)) **[kaynak]**. Helper'ın stdlib `http.server`'ı HTTP/1.1 olduğundan geriye **WebSocket** kalıyor. Python stdlib'de WebSocket sunucusu yok, ama RFC 6455'in yalnızca ikili kareleri ve ping/pong'u ~150 satırla elde yazılabilir (Kodi'ye ek bağımlılık gerekmez).
- **WebRTC:** En düşük gecikme bundan gelirdi ama Kodi/Python tarafında bir WebRTC yığını yok (aiortc gibi native bağımlılıklar Android Kodi'ye pratik değil) **[tahmin]**.
- **SRT:** Kodi'nin girdi fabrikasında `srt://` yok, yani ffmpeg'e yönlendirilmiyor ([DVDFactoryInputStream.cpp#L116-L132](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDInputStreams/DVDFactoryInputStream.cpp#L116-L132)) **[kaynak]**.
- **Kodi'nin açtığı URL'ler:** `udp://`, `rtp://`, `rtsp://`, `tcp://`, `rtmp://` doğrudan ffmpeg'e gider (aynı satırlar) **[kaynak]**. `http://` ise Kodi'nin kendi CCurl + dosya önbelleği yolundan geçer ([L179-L182](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDInputStreams/DVDFactoryInputStream.cpp#L179-L182)) **[kaynak]**.
- **Wi-Fi'de TCP mi UDP mi:** Wi-Fi'de UDP paket kaybı doğrudan **bozuk kare ve yeşil blok** demektir. TCP kaybı gecikmeye çevirir; görüntü bozulmaz. "Bozulmasız" şartı için **PC→TV arası TCP (WebSocket)** seçilmeli. Gecikme patlamaları gönderici tarafında GOP atarak sınırlanır (§6).
- **Helper → Kodi (TV içinde, loopback):** İki aday var, prototipte A/B olarak ölçülmeli:
  - **A) `udp://127.0.0.1:PORT`.** Kodi bunu *realtime* sayar ([DVDInputStreamFFmpeg.cpp#L43-L47](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDInputStreams/DVDInputStreamFFmpeg.cpp#L43-L47)). Realtime olunca ses senkronu **resample** moduna geçer, yani PC ile TV saatleri arasındaki kayma ses atlamadan emilir ([VideoPlayerAudio.cpp#L137-L138](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L137-L138)). Bedeli: başlangıçta +400 ms. Loopback UDP'de kayıp beklenmez, ama ffmpeg'in UDP alıcı tamponu taşarsa kayıp olur (`fifo_size`, `overrun_nonfatal` URL seçenekleri ile; Kodi ham URL'yi ffmpeg'e veriyor) **[kısmen kaynak; tampon davranışı doğrulanmadı]**.
  - **B) `http://127.0.0.1:PORT/live.ts`** (mevcut helper sunucusuna ek bir uç). Realtime değil: ses `SYNC_DISCON` modunda kalır ve +400 ms eklenmez. Ancak Kodi'nin dosya önbelleği (Kodi 21 varsayılanları: `filecache.memorysize` 20 MB, `readfactor` 4×; [settings.xml#L2518-L2560](https://github.com/xbmc/xbmc/blob/Omega/system/settings/settings.xml#L2518-L2560)) ve takılmalarda "buffering" durumu devreye girer **[kaynak]**.
- **LAN'dan erişim (Chrome Local Network Access):** Chrome 142 ile yerel ağa istekler izin istemine bağlandı ([Chrome blog](https://developer.chrome.com/blog/local-network-access)). Uygun host izni olan eklentilerin muaf olduğu bir Chrome ekip üyesinin forum yanıtında geçiyor, ama bir geliştirici aksini bildirmiş ([chromium-extensions](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/pUDh8RiTjJk)) **[doğrulanmadı]**. Mevcut JSON-RPC çağrıları bugün çalışıyorsa WebSocket de muhtemelen çalışır, ama bu test edilmeli.

## 4. Kodi tarafında oynatma gecikmesi (kritik kısım)

Kodi 21 (Omega) kaynağından doğrudan okunanlar **[kaynak]**:

1. **Açılıştaki analiz (probe):**
   - Realtime girişte stream-info analizi kapalı başlar ([DVDDemuxFFmpeg.cpp#L240](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDDemuxers/DVDDemuxFFmpeg.cpp#L240)). Ama ipucu olarak bir `iformat` verilmemişse aynı dosyadaki koşul yine `m_streaminfo = true` yapar ve `avformat_find_stream_info` çalışır ([L536-L552](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDDemuxers/DVDDemuxFFmpeg.cpp#L536-L552)).
   - İçerik türü `video/mp2t` verilirse iformat mpegts olur ve `analyzeduration` 0,5 sn'ye çekilir ([L258-L266](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDDemuxers/DVDDemuxFFmpeg.cpp#L258-L266), [L527-L533](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDDemuxers/DVDDemuxFFmpeg.cpp#L527-L533)).
   - **Sonuç:** Helper `ListItem.setMimeType('video/mp2t')` ve `setContentLookup(False)` ile açmalı. İkincisi ayrıca fabrikadaki ek `curlFile.Open` yoklamasını atlar ([L139-L150](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDInputStreams/DVDFactoryInputStream.cpp#L139-L150)); tek tüketicili bir canlı uçta bu önemli. Gönderici de ilk paketten itibaren SPS/PPS + IDR göndermeli. Kodi `udp://` için de bu mime ipucunu kullanıyor mu: **[doğrulanmadı]**.
2. **Başlangıç tamponu:** Realtime akışta saat, ilk ses paketinin zamanından ses tamponu kadar **ve ek 400 ms** geriden başlatılır ([VideoPlayer.cpp#L2051-L2052](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L2051-L2052)). Bu sabit bir taban.
3. **Yetişme (catch-up) yok:** Canlı akışta ses tamponu azalınca saat %5 yavaşlatılır, dolunca normale döner. **Hiçbir zaman hızlandırılmaz** ([L1981-L1997](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L1981-L1997)). Takılma olursa Kodi "buffering" durumuna geçip saati duraklatır ([L1941-L1955](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L1941-L1955), [L3095-L3104](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L3095-L3104)). **Sonuç: her Wi-Fi takılması gecikmeye kalıcı olarak eklenir.** Bunu Kodi içinde düzelten bir ayar bulamadım. Tek çare, gecikme eşiği aşılınca helper'ın oynatmayı yeniden açması (~1–2 sn siyah ekran) ya da takılmanın hiç oluşmaması (gönderici tarafında GOP atma).
4. **Önbellek ayarları:** Kodi 21'de bunlar advancedsettings.xml'den GUI'ye taşınmış (`filecache.buffermode`, `memorysize`, `readfactor`, `chunksize`; [settings.xml](https://github.com/xbmc/xbmc/blob/Omega/system/settings/settings.xml#L2518-L2560)). Önbellek ileri okumadır; tek başına gecikme eklemez. Gecikmeyi belirleyen oynatıcının saatidir. Loopback'te buffermode'un etkisi **[doğrulanmadı]**.
5. **Donanım çözme:** Kodi'nin Android MediaCodec kodunda (1915 satır) `low-latency` anahtarı aranınca bulunamadı ([DVDVideoCodecAndroidMediaCodec.cpp](https://github.com/xbmc/xbmc/blob/Omega/xbmc/cores/VideoPlayer/DVDCodecs/Video/DVDVideoCodecAndroidMediaCodec.cpp)) **[kaynak]**. Yani çözücü normal (tamponlu) modda çalışır. Moonlight'ta FireStick için ~30 ms çözme süresi anekdotu var ([moonlight-android #689](https://github.com/moonlight-stream/moonlight-android/issues/689)) **[doğrulanmadı]**. B-frame kullanılmazsa (baseline/main, `realtime`) çözücü yeniden sıralama gecikmesi olmaz.
6. **Yenileme hızı değişimi:** "Ekran yenileme hızını eşle" (`videoplayer.adjustrefreshrate`) açıksa, ilk açılışta TV mod değiştirirken 1–3 sn siyah ekran olabilir **[tahmin]**. Akışı TV'nin hızına uygun 30/60 fps üretmek ya da kullanıcıya bu ayarı önermek gerekir.
7. **inputstream.ffmpegdirect:** `is_realtime_stream` özelliği var ([README](https://sources.debian.org/src/kodi-inputstream-ffmpegdirect/20.5.0%2Bds1-1/README.md)). Inputstream arayüzünde varsayılan `IsRealTimeStream()` zaten true. Ancak ayrı bir eklenti kurulumu gerektiriyor ("ek kurulum yok" hedefine aykırı) ve belgelenmiş bir düşük gecikme seçeneği yok. Öncelikli değil.
8. **Forumlardaki ölçümler:** Kodi'ye UDP/IPTV canlı akışlarda saniyeler mertebesinde gecikme ve PVR'da 9 sn'ye kadar tampon raporları var ([forum 262599](https://forum.kodi.tv/showthread.php?tid=262599)); bunlar eski sürümler. Kodi'ye düşük gecikmeli canlı akış için güvenilir, ölçülmüş bir sayı **bulamadım**.

## 5. Kodi'yi atlayan alternatifler ve karşılaştırma

| Çözüm | Uçtan uca gecikme | Kaynak / güven | Not |
|---|---|---|---|
| **Chromecast sekme yansıtma** (TV'de Cast varsa) | Alıcı tamponu hedefi **200 ms**, 30 fps varsayılan; toplam ~250–400 ms **[tahmin]** | [Chromium mirror_settings.h](https://github.com/chromium/chromium/blob/main/components/mirroring/service/mirror_settings.h) **[kaynak]**; 120–180 ms blog iddiası [doğrulanmadı]; <100–260 ms ([Android Police 2014](https://www.androidpolice.com/2014/07/11/this-one-simple-trick-calculating-your-chromecast-screen-casting-latency-is-as-easy-as-pulling-out-your-camera/)) | Sıfır kod, Chrome'da yerleşik. Bizim hedeflememiz gereken taban bu. |
| **Moonlight/Sunshine** | ~20–60 ms LAN (PC istemci ~20 ms; TV kutusunda çözme ~30 ms) | Anekdot ([karşılaştırma yazısı](https://tech-insider.org/parsec-vs-moonlight-vs-steam-link-2026/), [moonlight-android #689](https://github.com/moonlight-stream/moonlight-android/issues/689)) **[doğrulanmadı]** | PC'ye Sunshine, TV'ye Moonlight kurmak gerekir. "Ek kurulum yok" hedefine aykırı. |
| **Steam Link** | Moonlight mertebesinde | **[doğrulanmadı]** | Aynı kurulum yükü |
| **Miracast** (Windows "Yansıt") | ~100–300 ms | **[doğrulanmadı]** | TCL'de destek modele bağlı; Wi-Fi Direct kararsız olabilir |
| **AirPlay → Kodi** | — | Kodi wiki: **yansıtma desteklenmiyor**, iOS 9+ için yalnızca ses ([kodi.wiki/AirPlay](https://kodi.wiki/view/AirPlay)) **[kaynak]** | Seçenek değil |
| **Kodi UPnP/DLNA** | Saniyeler | **[tahmin]** | Dosya/akış odaklı, canlı ekran için uygun değil |
| **Önerilen ShareKodi akışı (TS→Kodi)** | **~0,6–1,2 sn** sabit durumda; takılma sonrası artar | **[tahmin]**, aşağıdaki bütçe | Tek tık, ek kurulum yok |
| Helper'ın kareleri kendisinin çizmesi | — | **[tahmin]** | Kodi Python API'sında video yüzeyine çizim yok. Gerçekçi değil. |

**Gecikme bütçesi (öneri A, `udp://127.0.0.1`):**

| Aşama | Süre | Durum |
|---|---|---|
| Yakalama (30 fps kare aralığı) | 17–33 ms | [tahmin] |
| WebCodecs HW H.264 kodlama | 5–20 ms | [doğrulanmadı] |
| TS mux + WebSocket + Wi-Fi | 5–30 ms (ara sıra 100+ ms) | [tahmin] |
| Helper → loopback UDP | <5 ms | [tahmin] |
| **Kodi realtime başlangıç payı** | **+400 ms** | **[kaynak]** |
| Kodi demux/decoder kuyrukları + MediaCodec | 50–150 ms | [tahmin] |
| Android ses çıkışı (AudioTrack) | 50–150 ms | [doğrulanmadı] |
| TV görüntü işleme (oyun modu kapalı) | 20–100 ms | [tahmin] |
| **Toplam** | **~0,55–0,9 sn**, kötü Wi-Fi ile 1,2 sn+ | |

Öneri B (HTTP) 400 ms'lik payı taşımaz, bu yüzden başlangıçta ~0,3–0,6 sn olabilir. Ama saat sapması ve takılmalarda gecikme birikir ve ses atlaması (DISCON) görülebilir **[tahmin]**. Prototip iki yolu da ölçmeli.

## 6. Bütünlük (bozulmasız görüntü) için kurallar

1. **Taşıma TCP (WebSocket)**, UDP yalnızca TV içinde loopback'te.
2. **Anahtar kare:** Her 1–2 sn'de bir IDR (`keyFrame:true`), IDR'nin önünde SPS/PPS. Her takılmadan sonra **zorla IDR** üretilmeli. Yeşil kare/bulaşma, referans karesi eksik P-karelerinden gelir.
3. **Asla GOP ortasından kare atma.** WebSocket `bufferedAmount` eşiği aşarsa (örn. >300 ms'lik veri) bir sonraki IDR'ye kadar *kodlamayı* durdur, sonra IDR ile devam et. Ses atılmaz, ancak ses de aynı zaman damgasıyla kesilip devam ettirilmeli.
4. **Sabit kare hızı:** Sekme statikken tabCapture yeni kare üretmeyebilir. Son kareyi 30 fps'de tekrar kodlamak (VFR yerine CFR) Kodi'nin kare zamanlamasını ve A/V senkronunu daha kararlı yapar **[tahmin]**.
5. **Zaman damgaları:** Ses ve videonun PTS'i tek bir monoton saatten (`performance.now()` tabanlı ya da ses örnek sayacı) türetilmeli. TS'de PCR düzenli (≤100 ms) yazılmalı.
6. **Bit hızı:** `latencyMode:'realtime'` + `bitrateMode:'constant'`. Başlangıç değerleri: 1080p30 için ~6 Mbps, 720p30 için ~3,5 Mbps; Wi-Fi'nin ölçülen kapasitesinin ≤%50'si **[tahmin]**. Sekme içeriği çoğunlukla video olduğundan varsayılanı 720p/1080p30 tutup 60 fps'yi seçenek yapmak daha güvenli.
7. **B-frame yok, H.264 High/Main profil, `avc.format:'annexb'`**, ses AAC-LC 48 kHz stereo (ADTS) veya Opus.
8. **Çözünürlük değişimi:** Pencere boyutu değişirse ya kodlayıcıyı sabit çıktı boyutuna ölçekle (letterbox) ya da yeni SPS + IDR gönder. Akış ortasında boyut değişimi Kodi'de sorun çıkarabilir **[doğrulanmadı]**.

## 7. Öneri

**Önerilen akış:**

1. **Yakalama:** Popup düğmesi → service worker `tabCapture.getMediaStreamId({targetTabId})` → offscreen document (`USER_MEDIA`) → `getUserMedia({chromeMediaSource:'tab'})`. İkinci seçenek "Tüm ekran": `getDisplayMedia({video:true, audio:true, systemAudio:'include'})`.
2. **Kodlama:** `MediaStreamTrackProcessor` → WebCodecs `VideoEncoder` (H.264, `realtime`, CBR, hardware-preferred, annexb, 2 sn GOP + istek üzerine IDR) + `AudioEncoder` (AAC veya Opus).
3. **Konteyner:** MPEG-TS (Mediabunny `MpegTsOutputFormat` ya da küçük kendi muxer'ımız).
4. **Taşıma:** WebSocket (ikili kareler) → TV'deki ShareKodi Helper. Gönderici `bufferedAmount` ile GOP atma politikasını uygular.
5. **TV içi:** Helper gelen TS'i `udp://127.0.0.1:PORT` (A) **veya** `http://127.0.0.1:PORT/live.ts` (B) olarak yayınlar. Kodi'ye `xbmc.Player().play(url, li)` ile açtırır; `li.setMimeType('video/mp2t')`, `li.setContentLookup(False)`.
6. **Gecikme bekçisi:** Helper, Kodi'nin oynatma zamanını (`xbmc.Player().getTime()`) son alınan PTS ile karşılaştırır. Fark eşiği (örn. 1,5 sn) aşarsa oynatmayı en yakın IDR'den yeniden açar. Bu, Kodi'de "yetişme" olmamasının yamasıdır **[tahmin, prototipte test edilmeli]**.

**Beklenen gecikme:** Sabit durumda **~0,6–1,2 sn**. Chromecast'ten (~0,25–0,4 sn) yavaş, Kodi'deki tipik IPTV'den (saniyeler) hızlı. Dürüst değerlendirme: "piyasadakinden hızlı" ancak Kodi'nin oynatıcısını atlayarak (Moonlight benzeri yerel bir istemci) mümkün olur. Bu da "ek kurulum yok" hedefiyle çelişir. Ürün mesajı **"tek tık, kurulum yok, bozulmasız"** olmalı; "en düşük gecikme" değil.

**Basit UX taslağı:**
- Popup'ta "📺 Bu sekmeyi TV'de göster" düğmesi ve altında küçük bir "Tüm ekranı paylaş" bağlantısı. Paylaşım sürerken düğme "Paylaşımı durdur" olur. Eklenti simgesinde kırmızı rozet, TV'de köşede küçük bir "ShareKodi canlı" bildirimi.
- **Eşleştirme ve güvenlik:** Eklenti, mevcut parola korumalı JSON-RPC kanalıyla `JSONRPC.NotifyAll {sender:'sharekodi', message:'live-start', data:{token}}` gönderir. Helper bunun üzerine LAN'da (0.0.0.0) WebSocket dinleyicisini **yalnızca o oturum için** açar ve yalnızca bu tek kullanımlık token'la gelen bağlantıyı kabul eder. Oturum bitince ya da 30 sn bağlantı gelmezse port kapanır. Böylece kullanıcıdan yeni bir şifre veya ayar istenmez; helper'ın bugünkü "yalnızca 127.0.0.1" duruşu da yalnızca paylaşım süresince esner.
- Ayarlar sayfasında: kalite (720p/1080p, 30/60 fps), "PC'de sesi de çal" anahtarı.

## 8. Belirsizlikler

- **Gerçek uçtan uca gecikme** bu donanımda ölçülmedi. Yukarıdaki toplam bir tahmin.
- WebCodecs donanım H.264 kodlayıcısının PC'deki GPU'da milisaniye cinsinden gecikmesi **[doğrulanmadı]**. AAC `AudioEncoder` desteği Windows'ta **[doğrulanmadı]**.
- TCL TV'nin MediaCodec çözme gecikmesi ve AudioTrack gecikmesi **[doğrulanmadı]**. Kodi düşük gecikme anahtarını kullanmıyor.
- DRM'li sitelerde (Netflix vb.) siyah görüntü davranışı Chrome'da **[doğrulanmadı]**.
- Chrome Local Network Access'in eklentiler için muafiyeti **[doğrulanmadı]**; WebSocket'in LAN IP'sine izin istemi çıkarıp çıkarmadığı test edilmeli.
- `tabCapture`/`offscreen` izinlerinin mağaza uyarısı ve incelemeye etkisi **[doğrulanmadı]**.
- Kodi'nin `udp://` girişinde mime ipucunu kullanıp kullanmadığı ve loopback UDP tamponu taşması **[doğrulanmadı]**.
- Python helper'ının Android'de 0.0.0.0'a bağlanabilmesi ve ~5 Mbps'yi GIL altında sorunsuz aktarabilmesi muhtemel ama **[doğrulanmadı]**.
- Helper'ın "gecikme bekçisi" ile yeniden açmanın görsel bedeli (siyah ekran süresi) bilinmiyor.
- Chromecast için 200 ms bir **hedef** değer; gerçek uçtan uca süre ölçülmedi.

## 9. Ölçüm planı (prototip)

1. **Zamanlayıcı sayfası:** Büyük milisaniye sayacı (`performance.now()`, her `requestAnimationFrame`'de) ve her saniye ekranı beyaz flaşlayıp "bip" çalan basit bir HTML sayfası.
2. **Görüntü gecikmesi (glass-to-glass):** PC monitörü ile TV'yi aynı karede telefonla 240 fps yavaş çekimde ya da fotoğrafla çek; iki sayaç arasındaki fark = gecikme. 10 ölçümün medyanı ve en kötüsü alınır.
3. **A/V senkronu:** Flaş ile bip arasındaki fark, TV'den yavaş çekim videoda ölçülür (hedef ±40 ms).
4. **Kayma testi:** 30 dakika boyunca her 5 dakikada bir ölçüm; gecikme artıyor mu?
5. **Stres:** Paylaşım sürerken PC'de büyük bir indirme başlat ya da TV'yi routerdan uzaklaştır. Bozuk kare var mı, gecikme ne kadar arttı, bekçi devreye girdi mi?
6. **Karşılaştırma:** Aynı sayfayı Chrome'un yerleşik "Yayınla…" (Cast) ile TV'ye gönderip aynı yöntemle ölç. Bu, gerçek taban çizgimiz olur.
7. **A/B:** Öneri A (`udp://127.0.0.1`) ile Öneri B (`http://127.0.0.1`) aynı testlerle; Kodi debug log'unda `caching state` ve `Stream stalled` satırları sayılır.
8. **Matris:** 720p30 / 1080p30 / 1080p60 × 3,5 / 6 / 10 Mbps.
