/**
 * Extra TV — Veri Katmanı
 * Kanal listesi, ayarlar ve yerel medya dosyalarını (IndexedDB) yönetir.
 * Tüm modüller window.XTV ad alanını paylaşır (file:// üzerinden de çalışsın diye ES modülü kullanılmaz).
 */
(function () {
  'use strict';
  const XTV = (window.XTV = window.XTV || {});

  const STORAGE_KEY = 'xtv.data.v2';
  const DATA_VERSION = 2;

  /* ------------------------------------------------------------------ */
  /* Yardımcılar                                                         */
  /* ------------------------------------------------------------------ */

  const uid = (prefix = 'id') =>
    `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const esc = (value) =>
    String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const clone = (obj) => JSON.parse(JSON.stringify(obj));

  const slugify = (text) =>
    String(text || '')
      .toLowerCase()
      .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's')
      .replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'kanal';

  /** Saniyeyi "1:02:03" / "4:05" biçimine çevirir */
  function formatDuration(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  /** "1:02:03", "4:05", "245", "4dk" gibi girdileri saniyeye çevirir */
  function parseDuration(input) {
    if (typeof input === 'number') return Math.max(0, input);
    const str = String(input || '').trim().toLowerCase();
    if (!str) return 0;
    if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
    if (str.includes(':')) {
      return str.split(':').reduce((acc, part) => acc * 60 + (Number(part) || 0), 0);
    }
    let total = 0;
    const h = str.match(/(\d+)\s*(sa|h)/); if (h) total += Number(h[1]) * 3600;
    const m = str.match(/(\d+)\s*(dk|m)/); if (m) total += Number(m[1]) * 60;
    const s = str.match(/(\d+)\s*(sn|s)(?!a)/); if (s) total += Number(s[1]);
    return total;
  }

  function formatClock(date) {
    return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${units[i]}`;
  }

  /* ------------------------------------------------------------------ */
  /* Kaynak türü tespiti                                                 */
  /* ------------------------------------------------------------------ */

  const AUDIO_EXT = /\.(mp3|aac|m4a|ogg|oga|opus|wav|flac|weba)(\?|#|$)/i;
  const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv)(\?|#|$)/i;

  function youtubeId(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\.|^m\./, '');
      if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || '';
      if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
        if (u.pathname === '/watch') return u.searchParams.get('v') || '';
        const m = u.pathname.match(/^\/(embed|live|shorts|v)\/([^/?#]+)/);
        if (m) return m[2];
      }
    } catch (_) { /* geçersiz URL */ }
    return '';
  }

  /** iframe kodu yapıştırıldıysa src değerini çıkarır */
  function extractUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (trimmed.toLowerCase().includes('<iframe')) {
      const m = trimmed.match(/src=["']([^"']+)["']/i);
      return m ? m[1].trim() : '';
    }
    return trimmed;
  }

  /**
   * URL'nin oynatıcı türünü belirler.
   * @returns 'local' | 'youtube' | 'hls' | 'audio' | 'video' | 'embed' | 'invalid'
   */
  function detectType(rawUrl, mediaHint) {
    const url = extractUrl(rawUrl);
    if (!url) return 'invalid';
    if (url.startsWith('local:')) return 'local';
    if (youtubeId(url)) return 'youtube';
    if (/\.m3u8(\?|#|$)/i.test(url)) return 'hls';
    if (AUDIO_EXT.test(url)) return 'audio';
    if (VIDEO_EXT.test(url)) return 'video';
    const isRelative = !/^[a-z]+:/i.test(url);
    if (isRelative) return mediaHint === 'radio' ? 'audio' : 'video';
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return 'invalid';
      // Uzantısız ses akışları (Icecast/Shoutcast) radyo kanallarında ses olarak açılır
      if (mediaHint === 'radio' && !/\.(html?|php)(\?|$)/i.test(u.pathname)) return 'audio';
      if (/(icecast|shoutcast|stream|radio|listen)/i.test(u.hostname + u.pathname) && mediaHint === 'radio') return 'audio';
    } catch (_) {
      return 'invalid';
    }
    return 'embed';
  }

  const TYPE_LABELS = {
    local: 'Yerel Dosya',
    youtube: 'YouTube',
    hls: 'HLS (.m3u8)',
    audio: 'Ses',
    video: 'Video',
    embed: 'Embed',
    invalid: 'Geçersiz'
  };

  /* ------------------------------------------------------------------ */
  /* Görsel önayarlar                                                    */
  /* ------------------------------------------------------------------ */

  const GRADIENTS = [
    { id: 'violet', label: 'Mor', value: 'from-violet-950 via-indigo-950 to-surface-950' },
    { id: 'red', label: 'Kırmızı', value: 'from-red-950 via-slate-900 to-surface-950' },
    { id: 'emerald', label: 'Yeşil', value: 'from-emerald-950 via-slate-900 to-surface-950' },
    { id: 'fuchsia', label: 'Fuşya', value: 'from-fuchsia-950 via-purple-950/70 to-surface-950' },
    { id: 'amber', label: 'Kehribar', value: 'from-amber-950 via-stone-900 to-surface-950' },
    { id: 'teal', label: 'Turkuaz', value: 'from-teal-950 via-cyan-950/70 to-surface-950' },
    { id: 'sky', label: 'Gök Mavisi', value: 'from-sky-900 via-blue-950 to-surface-950' },
    { id: 'blue', label: 'Lacivert', value: 'from-blue-950 via-slate-900 to-surface-950' },
    { id: 'night', label: 'Gece', value: 'from-indigo-950 via-slate-950 to-black' },
    { id: 'rose', label: 'Gül', value: 'from-rose-950 via-slate-900 to-surface-950' },
    { id: 'orange', label: 'Turuncu', value: 'from-orange-950 via-red-950/70 to-surface-950' },
    { id: 'lime', label: 'Limon', value: 'from-lime-950 via-emerald-950/70 to-surface-950' }
  ];

  const ICONS = ['📺', '📻', '🎬', '🎵', '🎧', '📰', '⚽', '🏀', '🎮', '🌍', '🧸', '🚀', '🌙', '📡', '🎤', '🎸', '🎹', '🍳', '✈️', '🕌', '📚', '💼', '🎭', '🔥'];

  /* ------------------------------------------------------------------ */
  /* Varsayılan (demo) veri                                              */
  /* ------------------------------------------------------------------ */

  // Yayın akışının herkes için aynı noktada olması için sabit bir başlangıç anı
  const DEFAULT_EPOCH = Date.UTC(2026, 0, 1, 0, 0, 0);

  const DEMO = {
    bbb: { title: 'Big Buck Bunny', artist: 'Blender Foundation', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', duration: 634.6 },
    tos: { title: 'Tears of Steel', artist: 'Blender Foundation', url: 'https://test-streams.mux.dev/tos_ismc/main.m3u8', duration: 734 },
    bipbop: { title: 'Bip Bop Test Kartı', artist: 'Apple HLS Örneği', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8', duration: 1800 },
    jelly: { title: 'Denizanası — Kısa Ara', artist: 'test-videos.co.uk', url: 'https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_1MB.mp4', duration: 10 },
    sintel: { title: 'Sintel — Fragman Kuşağı', artist: 'Blender Foundation', url: 'https://test-videos.co.uk/vids/sintel/mp4/h264/720/Sintel_720_10s_1MB.mp4', duration: 10 },
    song1: { title: 'SoundHelix Song 1', artist: 'T. Schürger', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3', duration: 372.7 },
    song2: { title: 'SoundHelix Song 2', artist: 'T. Schürger', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3', duration: 425.9 },
    song3: { title: 'SoundHelix Song 3', artist: 'T. Schürger', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3', duration: 344.1 },
    song8: { title: 'SoundHelix Song 8', artist: 'T. Schürger', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-8.mp3', duration: 325.3 }
  };

  const demoItem = (key, extra = {}) => Object.assign({ id: uid('it') }, clone(DEMO[key]), extra);

  function channelBase() {
    return {
      id: uid('ch'),
      number: 0,
      name: 'Yeni Kanal',
      category: 'Genel',
      media: 'tv',
      kind: 'playlist',
      icon: '📺',
      gradient: GRADIENTS[0].value,
      logo: '',
      description: '',
      enabled: true,
      order: 'sequential',
      epoch: DEFAULT_EPOCH,
      liveUrl: '',
      baseViewers: 5000,
      note: null,
      items: []
    };
  }

  function createDefaultData() {
    const ch = (obj) => Object.assign(channelBase(), obj);

    const channels = [
      ch({
        id: 'extra-oyun', name: 'Extra Oyun', category: 'Teknoloji / Oyun', icon: '🎮',
        gradient: GRADIENTS[0].value, baseViewers: 16790,
        description: 'Tarayıcı oyunları, turnuva karşılaşmaları ve canlı yayın test akışı.',
        note: {
          title: 'Vpn’siz Google’dan Roblox Nasıl Oynanır #keşfet #roblox #shorts',
          source: '☆𝐌𝐫𝐬.𝐍𝐮𝐭𝐞𝐥𝐥𝐚☆',
          text: 'Not: Videoda tarayıcıdan Yandex Games üzerindeki benzer/klon oyunlar gösterilmektedir; resmî Roblox uygulaması veya güncel erişim durumu kullanıcı tarafından kontrol edilmelidir.'
        },
        items: [
          { id: uid('it'), title: 'E-Spor Arena & Test Yayını', artist: '☆𝐌𝐫𝐬.𝐍𝐮𝐭𝐞𝐥𝐥𝐚☆', url: 'https://www.youtube.com/watch?v=8ZRsrWbwPD0', duration: 23 },
          demoItem('bbb', { title: 'Animasyon Kuşağı: Big Buck Bunny' }),
          demoItem('jelly', { title: 'Reklam Arası' })
        ]
      }),
      ch({
        id: 'extra-haber', name: 'Extra Haber', category: 'Haber', icon: '📰',
        gradient: GRADIENTS[1].value, baseViewers: 14280, kind: 'live',
        liveUrl: 'https://demo.unified-streaming.com/k8s/live/stable/live.isml/.m3u8',
        description: 'Yurt içi ve dünyadan sıcak gelişmeler, 7/24 kesintisiz canlı yayın.'
      }),
      ch({
        id: 'extra-spor', name: 'Extra Spor', category: 'Spor', icon: '⚽',
        gradient: GRADIENTS[2].value, baseViewers: 23640,
        description: 'Maç önü analizleri, özetler ve saha kenarı notları.',
        items: [demoItem('tos', { title: 'Hafta Sonu Stadyum' }), demoItem('sintel', { title: 'Maç Özeti Jeneriği' }), demoItem('bbb', { title: 'Basketbol & Parke' })]
      }),
      ch({
        id: 'extra-muzik', name: 'Extra Müzik', category: 'Müzik', icon: '🎵', media: 'radio',
        gradient: GRADIENTS[3].value, baseViewers: 9850, order: 'shuffle',
        description: 'Kesintisiz elektronik, pop ve lo-fi seçkileri — radyo modunda.',
        items: [demoItem('song1'), demoItem('song2'), demoItem('song3'), demoItem('song8')]
      }),
      ch({
        id: 'extra-sinema', name: 'Extra Sinema', category: 'Sinema', icon: '🎬',
        gradient: GRADIENTS[4].value, baseViewers: 11420,
        description: 'Kısa filmler, kült yapımlar ve fragman kuşağı.',
        items: [demoItem('tos'), demoItem('sintel'), demoItem('bbb')]
      }),
      ch({
        id: 'extra-belgesel', name: 'Extra Belgesel', category: 'Belgesel', icon: '🌍',
        gradient: GRADIENTS[5].value, baseViewers: 8410,
        description: 'Doğa, bilim ve mühendislik harikaları.',
        items: [demoItem('jelly', { title: 'Derin Okyanuslar' }), demoItem('bipbop', { title: 'Mühendislik Harikaları' })]
      }),
      ch({
        id: 'extra-cocuk', name: 'Extra Çocuk', category: 'Çocuk', icon: '🧸',
        gradient: GRADIENTS[6].value, baseViewers: 6930,
        description: 'Eğlenceli çizgi maceralar ve masal saati.',
        items: [demoItem('bbb', { title: 'Minik Kaşifler: Big Buck Bunny' }), demoItem('jelly', { title: 'Masal Arası' })]
      }),
      ch({
        id: 'extra-radyo', name: 'Extra Radyo', category: 'Müzik', icon: '📻', media: 'radio', kind: 'live',
        gradient: GRADIENTS[8].value, baseViewers: 5320,
        liveUrl: 'https://stream.radioparadise.com/aac-128',
        description: 'Örnek canlı internet radyosu akışı (Radio Paradise).'
      }),
      ch({
        id: 'extra-gece', name: 'Extra Gece', category: 'Müzik', icon: '🌙', media: 'radio',
        gradient: GRADIENTS[8].value, baseViewers: 4210,
        description: 'Sakin atmosfer, gece yarısı radyo tadında müzik.',
        items: [demoItem('song3'), demoItem('song8'), demoItem('song1')]
      }),
      ch({
        id: 'extra-canli-2', name: 'Extra Canlı 2', category: 'Haber', icon: '📡',
        gradient: GRADIENTS[9].value, baseViewers: 7890,
        description: 'Basın toplantıları, canlı etkinlikler ve yedek yayın akışı.',
        items: [demoItem('bipbop', { title: 'Yayın Test Kartı' }), demoItem('tos', { title: 'Gece Kuşağı Filmi' })]
      })
    ];
    channels.forEach((c, i) => (c.number = i + 1));

    return {
      version: DATA_VERSION,
      updatedAt: Date.now(),
      settings: {
        brandName: 'EXTRA',
        brandAccent: 'TV',
        tagline: 'Çok Kanallı Dijital Yayın Platformu',
        showViewers: true,
        startMuted: false,
        defaultChannelId: '',
        adminPinHash: '',
        osdSeconds: 4
      },
      channels
    };
  }

  /* ------------------------------------------------------------------ */
  /* Normalizasyon                                                       */
  /* ------------------------------------------------------------------ */

  function normalizeItem(raw) {
    const item = Object.assign({ id: uid('it'), title: '', artist: '', url: '', duration: 0 }, raw || {});
    item.id = String(item.id || uid('it'));
    item.title = String(item.title || '').slice(0, 200);
    item.artist = String(item.artist || '').slice(0, 200);
    item.url = extractUrl(item.url);
    item.duration = Math.max(0, Number(item.duration) || 0);
    return item;
  }

  function normalizeChannel(raw, index) {
    const c = Object.assign(channelBase(), raw || {});
    c.id = String(c.id || uid('ch'));
    c.number = Math.max(1, parseInt(c.number, 10) || index + 1);
    c.name = String(c.name || `Kanal ${c.number}`).slice(0, 80);
    c.category = String(c.category || 'Genel').slice(0, 40);
    c.media = c.media === 'radio' ? 'radio' : 'tv';
    c.kind = c.kind === 'live' ? 'live' : 'playlist';
    c.icon = String(c.icon || (c.media === 'radio' ? '📻' : '📺')).slice(0, 8);
    c.gradient = String(c.gradient || GRADIENTS[0].value);
    c.logo = String(c.logo || '');
    c.description = String(c.description || '').slice(0, 400);
    c.enabled = c.enabled !== false;
    c.order = c.order === 'shuffle' ? 'shuffle' : 'sequential';
    c.epoch = Number(c.epoch) || DEFAULT_EPOCH;
    c.liveUrl = extractUrl(c.liveUrl);
    c.baseViewers = Math.max(0, parseInt(c.baseViewers, 10) || 0);
    c.items = Array.isArray(c.items) ? c.items.map(normalizeItem) : [];
    if (c.note && typeof c.note === 'object' && (c.note.title || c.note.text)) {
      c.note = { title: String(c.note.title || ''), source: String(c.note.source || ''), text: String(c.note.text || '') };
    } else {
      c.note = null;
    }
    return c;
  }

  function normalizeData(raw) {
    const defaults = createDefaultData();
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.channels)) return defaults;
    // (varsayılanlar yalnızca ayar şablonu için kullanılır)
    const data = {
      version: DATA_VERSION,
      updatedAt: Number(raw.updatedAt) || Date.now(),
      settings: Object.assign({}, defaults.settings, raw.settings || {}),
      channels: raw.channels.map(normalizeChannel)
    };
    // Tekrarlanan kimlikleri düzelt
    const seen = new Set();
    data.channels.forEach((c) => {
      if (seen.has(c.id)) c.id = uid('ch');
      seen.add(c.id);
    });
    return data;
  }

  /* ------------------------------------------------------------------ */
  /* Kalıcı depolama                                                     */
  /* ------------------------------------------------------------------ */

  let data = null;

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      data = raw ? normalizeData(JSON.parse(raw)) : createDefaultData();
    } catch (err) {
      console.warn('Kayıtlı veri okunamadı, varsayılanlar yükleniyor.', err);
      data = createDefaultData();
    }
    return data;
  }

  function save(reason = 'update') {
    data.updatedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Veri kaydedilemedi:', err);
      window.dispatchEvent(new CustomEvent('xtv:error', { detail: 'Tarayıcı depolama alanı dolu; değişiklik kaydedilemedi.' }));
    }
    window.dispatchEvent(new CustomEvent('xtv:change', { detail: { reason } }));
  }

  function replaceData(newData, reason = 'import') {
    data = normalizeData(newData);
    save(reason);
  }

  function resetToDefaults() {
    data = createDefaultData();
    save('reset');
  }

  // Başka sekmede yapılan değişiklikleri (ör. yönetim paneli) canlı yansıt
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      data = normalizeData(JSON.parse(e.newValue));
      window.dispatchEvent(new CustomEvent('xtv:change', { detail: { reason: 'sync' } }));
    } catch (_) { /* yoksay */ }
  });

  /* ------------------------------------------------------------------ */
  /* Kanal API'si                                                        */
  /* ------------------------------------------------------------------ */

  const getData = () => data || load();
  const getSettings = () => getData().settings;
  const getChannels = () => getData().channels.slice().sort((a, b) => a.number - b.number);
  const getVisibleChannels = () => getChannels().filter((c) => c.enabled);
  const getChannel = (id) => getData().channels.find((c) => c.id === id) || null;

  function nextFreeNumber() {
    const used = new Set(getData().channels.map((c) => c.number));
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  function addChannel(partial = {}) {
    const ch = normalizeChannel(
      Object.assign({ id: uid('ch'), number: nextFreeNumber(), epoch: Date.now() }, partial),
      getData().channels.length
    );
    getData().channels.push(ch);
    save('channel-add');
    return ch;
  }

  function updateChannel(id, patch) {
    const ch = getChannel(id);
    if (!ch) return null;
    Object.assign(ch, patch);
    const normalized = normalizeChannel(ch, 0);
    Object.assign(ch, normalized);
    save('channel-update');
    return ch;
  }

  function removeChannel(id) {
    const d = getData();
    const ch = getChannel(id);
    d.channels = d.channels.filter((c) => c.id !== id);
    if (d.settings.defaultChannelId === id) d.settings.defaultChannelId = '';
    save('channel-remove');
    // Artık hiçbir kanalda kullanılmayan yerel dosyaları temizle
    if (ch) garbageCollectMedia();
  }

  function duplicateChannel(id) {
    const src = getChannel(id);
    if (!src) return null;
    const copy = clone(src);
    copy.id = uid('ch');
    copy.name = `${src.name} (Kopya)`;
    copy.number = nextFreeNumber();
    copy.items.forEach((it) => (it.id = uid('it')));
    return addChannel(copy);
  }

  /** Kanalları verilen kimlik sırasına göre 1'den başlayarak yeniden numaralar */
  function reorderChannels(orderedIds) {
    orderedIds.forEach((id, i) => {
      const c = getChannel(id);
      if (c) c.number = i + 1;
    });
    save('channel-reorder');
  }

  function renumberSequential() {
    reorderChannels(getChannels().map((c) => c.id));
  }

  function getCategories() {
    const set = new Set();
    getVisibleChannels().forEach((c) => set.add(c.category));
    return Array.from(set);
  }

  /* ------------------------------------------------------------------ */
  /* Favoriler & Son İzlenen (cihaza özel)                               */
  /* ------------------------------------------------------------------ */

  const PREF_KEY = 'xtv.prefs.v1';
  function getPrefs() {
    try {
      return Object.assign({ favorites: [], lastChannelId: '', volume: 1, muted: false }, JSON.parse(localStorage.getItem(PREF_KEY) || '{}'));
    } catch (_) {
      return { favorites: [], lastChannelId: '', volume: 1, muted: false };
    }
  }
  function setPrefs(patch) {
    const p = Object.assign(getPrefs(), patch);
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
    return p;
  }
  function toggleFavorite(id) {
    const p = getPrefs();
    const has = p.favorites.includes(id);
    p.favorites = has ? p.favorites.filter((x) => x !== id) : p.favorites.concat(id);
    setPrefs(p);
    return !has;
  }
  const isFavorite = (id) => getPrefs().favorites.includes(id);

  /* ------------------------------------------------------------------ */
  /* Yerel medya dosyaları (IndexedDB)                                   */
  /* ------------------------------------------------------------------ */

  const DB_NAME = 'xtv-media';
  const DB_STORE = 'files';
  let dbPromise = null;
  const objectUrlCache = new Map();
  const mimeCache = new Map();

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB desteklenmiyor'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const t = db.transaction(DB_STORE, mode);
          const store = t.objectStore(DB_STORE);
          const result = fn(store);
          t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
          t.onerror = () => reject(t.error);
          t.onabort = () => reject(t.error || new Error('İşlem iptal edildi'));
        })
    );
  }

  async function saveMediaFile(file) {
    const id = uid('file');
    await tx('readwrite', (s) => s.put({ id, name: file.name, type: file.type, size: file.size, addedAt: Date.now(), blob: file }));
    return { id, url: `local:${id}` };
  }

  function getMediaRecord(id) {
    return tx('readonly', (s) => s.get(id));
  }

  async function resolveLocalUrl(url) {
    const id = String(url).replace(/^local:/, '');
    if (objectUrlCache.has(id)) return objectUrlCache.get(id);
    const rec = await getMediaRecord(id);
    if (!rec || !rec.blob) throw new Error('Yerel dosya bu cihazda bulunamadı');
    const objectUrl = URL.createObjectURL(rec.blob);
    objectUrlCache.set(id, objectUrl);
    mimeCache.set(id, rec.type || '');
    return objectUrl;
  }

  /** Yerel dosyanın MIME türü (resolveLocalUrl çağrıldıktan sonra) */
  const getLocalMime = (url) => mimeCache.get(String(url).replace(/^local:/, '')) || '';

  function listMediaMeta() {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const out = [];
          const req = db.transaction(DB_STORE).objectStore(DB_STORE).openCursor();
          req.onsuccess = () => {
            const cur = req.result;
            if (!cur) return resolve(out);
            const { id, name, type, size, addedAt } = cur.value;
            out.push({ id, name, type, size, addedAt });
            cur.continue();
          };
          req.onerror = () => reject(req.error);
        })
    );
  }

  function deleteMedia(id) {
    if (objectUrlCache.has(id)) {
      URL.revokeObjectURL(objectUrlCache.get(id));
      objectUrlCache.delete(id);
    }
    return tx('readwrite', (s) => s.delete(id));
  }

  async function garbageCollectMedia() {
    try {
      const used = new Set();
      getData().channels.forEach((c) => {
        c.items.forEach((it) => it.url.startsWith('local:') && used.add(it.url.slice(6)));
        if (c.liveUrl.startsWith('local:')) used.add(c.liveUrl.slice(6));
      });
      const all = await listMediaMeta();
      await Promise.all(all.filter((m) => !used.has(m.id)).map((m) => deleteMedia(m.id)));
    } catch (_) { /* IndexedDB yoksa sessizce geç */ }
  }

  /* ------------------------------------------------------------------ */
  /* Yönetici PIN'i (yalnızca istemci tarafı caydırıcı koruma)           */
  /* ------------------------------------------------------------------ */

  async function hashPin(pin) {
    const text = `xtv:${pin}`;
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // crypto.subtle olmayan (http) ortamlar için basit yedek
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
    return `w${h}`;
  }

  Object.assign(XTV, {
    STORAGE_KEY,
    uid, esc, clone, slugify,
    formatDuration, parseDuration, formatClock, formatBytes,
    detectType, extractUrl, youtubeId, TYPE_LABELS,
    GRADIENTS, ICONS, DEFAULT_EPOCH,
    store: {
      load, save, getData, getSettings, replaceData, resetToDefaults, normalizeData, normalizeChannel, normalizeItem,
      getChannels, getVisibleChannels, getChannel, getCategories,
      addChannel, updateChannel, removeChannel, duplicateChannel, reorderChannels, renumberSequential, nextFreeNumber,
      getPrefs, setPrefs, toggleFavorite, isFavorite,
      saveMediaFile, resolveLocalUrl, getLocalMime, listMediaMeta, deleteMedia, garbageCollectMedia, getMediaRecord,
      hashPin, createDefaultData
    }
  });

  load();
})();
