# ShareKodi

Sayfadaki videoları (iframe içine gömülü olanlar dahil) sağ tıkla Kodi'ye gönderen ve Kodi'yi tarayıcıdan kumanda gibi yöneten Chrome / Edge eklentisi.

Arayüz Türkçe ve İngilizce. Dil, tarayıcının diline göre kendiliğinden seçilir; Ayarlar sayfasının sağ üstündeki **Arayüz dili** kutusundan değiştirilebilir.

## Kurulum

1. Kodi: **Ayarlar → Hizmetler → Kontrol → "HTTP üzerinden uzaktan kontrole izin ver"** seçeneğini aç. Port, kullanıcı adı ve şifreyi not al.
2. Chrome'da `chrome://extensions` (Edge'de `edge://extensions`) sayfasını aç, **Geliştirici modu**nu aç.
3. **Paketlenmemiş öğe yükle** → `extension` klasörünü seç.
4. Kurulumdan sonra **Ayarlar** sayfası açılır. **Ağda otomatik bul → Ara** ile Kodi'yi bul ve **Seç**'e bas, ya da IP adresini elle gir. Kullanıcı adı ve şifreyi girip **Bağlantıyı test et** ile dene.

### Otomatik bulma nasıl çalışır

Tarayıcı eklentileri UPnP/mDNS (UDP) sorgusu gönderemediği için arama HTTP üzerinden yapılır:

1. Önce bilinen cihaz adları denenir: `kodi.local`, `libreelec.local`, `coreelec.local`, `osmc.local`.
2. Sonra ağ taranır: yazdığın ağ (ör. `192.168.1`), kayıtlı IP'nin ağı ve yaygın ev ağları (`192.168.1.x`, `192.168.0.x`, `192.168.178.x`, `10.0.0.x` ...). Her adreste porttaki `/jsonrpc` yoklanır. Kodi bulunan ilk ağda tarama durur.

Port alanındaki port taranır (varsayılan 8080). Ağın listede yoksa ilk üç bölümünü (ör. `192.168.43`) kutuya yaz. Windows'ta `ipconfig` komutundaki "IPv4 Address" satırı bunu gösterir.

## Kullanım

- Videoyu tarayıcıda **bir kez oynatmaya başlat**: eklenti video kaynağını ağ trafiğinden yakalar. Araç çubuğundaki simgede bulunan kaynak sayısı görünür.
- Videonun üstüne veya sayfaya sağ tıkla → **Kodi'ye gönder**.
- Ya da eklenti simgesine tıkla: bulunan tüm kaynaklar listelenir, istediğini **Gönder** ile yolla.
- `.m3u8` / `.mp4` / YouTube bağlantılarında sağ tık → **Bağlantıyı Kodi'ye gönder**.

### Kumanda

Eklenti simgesine tıklayınca açılan pencerede üç sekme var: **Videolar**, **Kumanda** ve **Geçmiş**. Pencere en son açık bıraktığın sekmeyle açılır.

- **Şu an oynayan:** Videonun adı, süre çubuğu (tıklayınca o noktaya atlar) ve oynayan adresi kopyalama düğmesi.
- **Yön tuşları ve OK**, köşelerde **Geri**, **Ana menü**, **Menü**, **Bilgi**.
- **30 sn geri / Oynat-Duraklat / Durdur / 30 sn ileri**, ses kısma-açma ve sessiz.
- **Altyazı** ve **Ses dili** düğmeleri Kodi'deki kanalların listesini açar; seçili olan işaretlidir. Listede oklarla gezilir, Enter seçer, Esc kapatır.
- **Yazı kutusu:** Kodi'de bir arama ya da metin kutusu açıkken yazdığın metin oraya gider. Kutuya bir video bağlantısı yapıştırırsan düğme **Oynat**'a döner ve video Kodi'de açılır. Pano düğmesi panodaki metni kutuya yapıştırır.
- **Klavye:** Kumanda sekmesi açıkken oklar, Enter (OK), Backspace (geri), boşluk (oynat/duraklat), + ve − (ses), `[` `]` (30 sn), M (sessiz), S (sonraki altyazı), A (sonraki ses dili), X (durdur), H (ana menü), C (menü), I (bilgi).

Kumanda yalnızca bu işler için gereken Kodi komutlarını gönderebilir; başka bir komut eklentinin arka planında reddedilir.

### Sekmeyi TV'de göster

Videolar sekmesindeki **Bu sekmeyi TV'de göster** düğmesi açık sekmeyi sesiyle birlikte Kodi'de gösterir. Videosu tek başına gönderilemeyen sayfalar için. Kodi'de ShareKodi Helper 1.3.5 ya da yenisi gerekir.

- Paylaşım sürerken sekmenin sesi bilgisayarda kapanır, TV'den gelir.
- Görüntü kısa bir gecikmeyle gelir. **Gecikme sayacını aç** bağlantısı, bilgisayar ve TV yan yana fotoğraflanarak gecikmeyi ölçmek için bir sayaç açar.
- Kodi'de durdurmak paylaşımı da bitirir.

### Video nasıl bulunuyor

Eklenti iki yoldan arar ve bulduklarını açılır pencerede kaynağıyla birlikte listeler:

- **ağ**: tarayıcının indirdiği `.m3u8`, `.mpd`, `.mp4` ... adresleri ve içerik türü oynatma listesi olan yanıtlar.
- **Sayfanın içinden** (her çerçevede çalışan bir betik):
  - **gizli liste**: uzantısı olmayan ya da `.txt` gibi görünen ama içeriği `#EXTM3U` / `<MPD` ile başlayan yanıtlar
  - **api yanıtı**: sitenin JSON yanıtlarında geçen video adresleri
  - **oynatıcı**: `<video>` / `<source>` adresleri ve `data-...` öznitelikleri, henüz oynatılmamış olsalar da
  - **sayfa kodu**: `og:video` etiketleri, oynatıcı ayarları ve JSON-LD içindeki adresler
  - **bellek listesi**: sayfanın yalnızca bellekte (`blob:`) oluşturduğu HLS ana listesi. İçindeki en yüksek kalitenin gerçek adresi gönderilir. Ses ayrı bir parçadaysa listede uyarı çıkar: bu durumda Kodi'de ses olmayabilir. Parça listesinin kendisi de yalnızca bellekteyse Kodi'nin açabileceği bir adres yoktur; bu durum desteklenmez.
  - **Altyazı**: `<track>` altyazıları, HLS listesinde tanımlı altyazı kanalları, API yanıtlarında geçen altyazı adresleri ve sayfanın indirdiği ya da bellekte oluşturduğu WebVTT, SRT ve ASS dosyaları. Altyazılar adreslerine değil içeriklerine bakılarak tanınır, uzantısız adresler de yakalanır. Dili belirtilmemiş bir altyazı sayfanın dilini alır. Kodi'ye ancak yardımcıyla gönderilir (aşağıya bak); Kodi'nin uzaktan kontrol arayüzü altyazı dosyası yükletmiyor.

### Ses ve altyazı dili

Ayarlar'da **Ses dili** ve **Altyazı** seçilirse, video Kodi'de açıldıktan sonra eklenti Kodi'nin gördüğü kanallar arasından bu dilleri seçer ve bir bildirim gösterir. "Ses zaten altyazı dilindeyse altyazıyı kapat" seçeneği açıksa, örneğin Türkçe dublajlı bir videoda Türkçe altyazı açılmaz.

Kodi'de altyazı "None" görünüyorsa Kodi o videoda hiç altyazı kanalı görmüyor demektir. Yardımcı kuruluysa videoyu sitede oynatırken altyazıyı açıp sonra gönder: çoğu site altyazıyı ancak açılınca indirir.

Gönderirken eklenti, Kodi'nin `adres|Referer=...&User-Agent=...` biçimini kullanarak tarayıcının gönderdiği Referer ve User-Agent bilgilerini de ekler.

## Kodi yardımcısı (isteğe bağlı)

Kodi'ye bir kereliğine kurulan küçük bir eklenti (ShareKodi Helper). Ayarlar'daki sihirbazla ShareKodi reposundan kurulur ve oradan kendini günceller. Kurulmazsa her şey yine çalışır; kurulursa şunlar da olur:

- Sayfada bulunan altyazılar videoyla birlikte Kodi'ye gider ve Kodi'nin altyazı menüsünde adı ve diliyle görünür (ör. "Turkish - Türkçe"). Sayfanın indirdiği altyazının metni de gönderilir; yardımcının siteye giriş yapması gerekmez. Aynı altyazı iki kez bulunsa da bir kez gider; oynatıcı çerçevesi yeni bölüme geçince eski bölümün altyazıları bırakılır.
- Yalnızca tarayıcının belleğinde duran oynatma listeleri ve sesi ayrı parçada gelen akışlar oynatılır.
- Referer ve çerez gibi başlıklar videonun tüm parçalarına eklenir.
- Kodi tek istekte en fazla 64 KB kabul ettiği için büyük listeler ve altyazılar parça parça gönderilir.

### Kurulum

En kolayı eklentinin **Ayarlar** sayfasındaki sihirbaz. Kodi bağlıyken ve yardımcı kurulu değilken **Kodi yardımcısı** bölümünde görünür. Kodi'nin uzaktan kontrol arayüzü eklenti kuramadığı için sihirbaz her adımda doğru ekranı televizyonda açar, biten adımları da kendiliğinden işaretler:

1. **Bilinmeyen kaynaklara izin ver:** Kodi televizyonda bir uyarı gösterir; Evet'i seç.
2. **ShareKodi kaynağını ekle:** Dosya yöneticisinde Kaynak ekle → `<Yok>`. Klavye açılınca sihirbazdaki **Adresi yaz** düğmesi `https://mrskygodz.github.io/ShareKodi/` adresini Kodi'ye yazar.
3. **Repoyu kur:** Eklentiler → Zip dosyasından yükle → ShareKodi → `repository.sharekodi` zip'i.
4. **Yardımcıyı kur:** Eklentiler → Depodan yükle → ShareKodi Repository → Video eklentileri → ShareKodi Helper.

Repo kurulu olduğu için yardımcının yeni sürümleri Kodi'ye kendiliğinden gelir.

Elle kurmak istersen: `dist/` klasöründeki ya da https://mrskygodz.github.io/ShareKodi/ adresindeki zip'i Kodi'nin erişebildiği bir yere koy, **Bilinmeyen kaynaklar**'ı aç ve **Eklentiler → Zip dosyasından yükle** ile kur.

### Yeni sürüm yayınlamak

1. `kodi/plugin.video.sharekodi/addon.xml` içindeki `version` değerini artır.
2. `python tools/build_kodi_zip.py` komutunu çalıştır. Komut `dist/` klasörüne zip'leri, `docs/` klasörüne de GitHub Pages'te yayınlanan Kodi reposunu yazar.
3. `docs/` klasörünü commitleyip gönder. Kodi güncellemeyi birkaç saat içinde kendisi bulur.

## Giriş gerektiren siteler

Kodi videoyu kendisi indirir ve tarayıcıdaki oturumunu bilmez.

- Video adresinde token varsa (çoğu sitede böyledir) ek bir şey gerekmez.
- Site videoyu oturum çerezine bakarak veriyorsa, Ayarlar'daki **"oturum çerezlerini Kodi'ye ilet"** seçeneğini aç. Çerezler yerel ağda şifresiz HTTP ile Kodi'ye gider ve Kodi'nin kayıt dosyasına düşebilir. Yalnızca kendi ağındaki kendi Kodi'n için kullan.

## Sınırlar

- **DRM'li içerik** (Netflix, Disney+, beIN gibi Widevine korumalı akışlar) bu yolla oynatılamaz.
- **Süreli adresler** birkaç dakika veya saat sonra geçersiz olur. Gönderim anında taze olduğu için oynatma genelde başlar, ama sonradan tekrar açılamayabilir.
- **YouTube** için Kodi'de *YouTube* eklentisi kurulu olmalı. YouTube oynatıcısında ilk sağ tık YouTube'un kendi menüsünü açar; ikinci sağ tık tarayıcının menüsünü getirir.
- Yalnızca `blob:` adresi görünen videolarda (MSE kullanan oynatıcılar) eklenti, aynı iframe'de yakalanan `.m3u8` / `.mpd` adresini gönderir. Hiçbiri yakalanmadıysa videoyu oynatıp tekrar dene.

## Lisans

Tüm hakları saklıdır. ShareKodi kişisel kullanım için ücretsizdir; kodu kopyalamak, dağıtmak, değiştirip yayınlamak ya da ticari amaçla kullanmak yazılı izin gerektirir. Ayrıntılar [LICENSE](LICENSE) dosyasında.
