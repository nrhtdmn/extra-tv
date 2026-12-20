# Extra TV — Canlı Yayın Portalı

Kendi video ve müzik listelerinizden **TV ve radyo gibi canlı yayın** yapan, sunucusuz çalışan bir PWA.

## Çalıştırma

PWA (yükleme, çevrimdışı mod) için site bir web sunucusundan açılmalıdır:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Ardından `http://localhost:8765` adresini açın. Yayına almak için klasörün tamamını herhangi bir statik hostinge
(GitHub Pages, Netlify, Vercel, kendi sunucunuz) yükleyin — HTTPS üzerinde "Uygulamayı Yükle" düğmesi görünür.

## Nasıl çalışır?

- **Oynatma listesi kanalları:** İçerikler sırayla ve saate göre senkron yayınlanır. Kanalı açan herkes aynı anda
  aynı sahneyi görür; liste bitince başa döner. "Karışık" modda her tur farklı ama herkes için aynı sırayla çalar.
- **Canlı yayın kanalları:** Tek bir HLS (.m3u8), internet radyosu (MP3/AAC), YouTube canlı yayını veya embed
  kodunu 7/24 yayınlar; kesinti olursa otomatik yeniden bağlanır.
- **Desteklenen kaynaklar:** HLS, MP4/WebM, MP3/M4A/AAC/OGG, YouTube, iframe embed ve bilgisayardan yüklenen
  dosyalar (tarayıcıda saklanır, çevrimdışı da oynar).
- Kendi dosyalarınızı sitenin yanına `media/` klasörüne koyup listeye `media/dosya.mp4` gibi göreli adresle
  de ekleyebilirsiniz; bu yöntem tüm izleyiciler için çalışır.

## Yönetim paneli (`#admin` veya `A` tuşu)

- Kanal ekle / sil / çoğalt / gizle, sürükle-bırak ile sırala, numara ver
- TV ya da Radyo; oynatma listesi ya da canlı yayın URL'si
- Bağlantı (toplu), dosya yükleme (sürükle-bırak) veya M3U ile içerik ekleme; süreler otomatik ölçülür
- Dışa aktarma: M3U/M3U8 canlı yayın listesi, XMLTV (EPG), CSV yayın akışı, JSON tam yedek
- İçe aktarma: JSON yedek, M3U (dosya veya bağlantı)
- Marka adı, açılış kanalı, sessiz başlatma, yönetici PIN'i

> Veriler tarayıcının yerel deposunda tutulur. Başka cihaza taşımak için JSON yedeğini kullanın.
> PIN koruması istemci tarafındadır; gerçek çok kullanıcılı yetkilendirme bir sunucu gerektirir.

## Kısayollar

`↑/↓` kanal • `0-9` kanal numarası • `Backspace` önceki kanal • `Boşluk` duraklat • `L` canlıya dön •
`M` ses • `F` tam ekran • `I` kanal bilgisi • `G` yayın akışı • `S` favori • `?` yardım

## Dosyalar

| Dosya | Görev |
| --- | --- |
| `index.html` | Arayüz iskeleti |
| `assets/js/store.js` | Veri modeli, kalıcı depolama, yerel dosyalar (IndexedDB) |
| `assets/js/schedule.js` | Saate senkron yayın akışı motoru |
| `assets/js/player.js` | HLS / video / ses / YouTube / embed oynatıcı |
| `assets/js/app.js` | İzleyici arayüzü, kanal değiştirme, yayın akışı |
| `assets/js/admin.js` | Yönetim paneli |
| `assets/js/io.js` | M3U, XMLTV, CSV, JSON dışa/içe aktarma |
| `sw.js`, `manifest.webmanifest`, `assets/js/pwa.js` | PWA |
| `index.original.html` | Değişiklik öncesi orijinal sayfanın yedeği |
