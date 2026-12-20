/**
 * Extra TV — Canlı Oynatıcı
 *
 * Kanal türüne göre doğru yüzeyi (video/ses, HLS, YouTube, embed) seçer, oynatma listesi
 * kanallarında yayın akışına göre doğru saniyeden başlatır, içerik bitince sıradakine geçer.
 */
(function () {
  'use strict';
  const XTV = (window.XTV = window.XTV || {});
  const { schedule, store } = XTV;

  /* ------------------------------------------------------------------ */
  /* YouTube IFrame API'yi gerektiğinde yükle                           */
  /* ------------------------------------------------------------------ */
  let ytApiPromise = null;
  function loadYouTubeApi() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === 'function') prev();
        resolve(window.YT);
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        ytApiPromise = null;
        reject(new Error('YouTube API yüklenemedi'));
      };
      document.head.appendChild(s);
    });
    return ytApiPromise;
  }

  function createPlayer(opts) {
    const els = opts.els;
    const video = els.video;
    const noop = () => {};
    const cb = {
      onStatus: opts.onStatus || noop, // (status, info)
      onSlot: opts.onSlot || noop, // (slot|null, channel)
      onBehind: opts.onBehind || noop, // (bool)
      onDurationLearned: opts.onDurationLearned || noop, // (channelId, itemId, seconds)
      onProgress: opts.onProgress || noop // ({elapsed, duration, live})
    };

    const st = {
      channel: null,
      override: null, // geçici "Yayın Testi" kaynağı
      slot: null,
      currentKey: '',
      surface: 'none', // media | youtube | embed | card
      sourceType: '',
      hls: null,
      yt: null,
      ytReady: false,
      muted: false,
      volume: 1,
      userPaused: false,
      behind: false,
      ended: false,
      token: 0,
      ticker: null,
      retryTimer: null,
      blockedCheck: null,
      lastAlive: 0,
      stalled: false,
      status: 'idle'
    };

    /* -------------------------- Yardımcılar -------------------------- */

    function setStatus(status, info = {}) {
      st.status = status;
      cb.onStatus(status, Object.assign({ channel: st.channel, sourceType: st.sourceType, slot: st.slot }, info));
    }

    function setBehind(v) {
      if (st.behind === v) return;
      st.behind = v;
      cb.onBehind(v);
    }

    function show(surface) {
      st.surface = surface;
      els.video.classList.toggle('hidden', surface !== 'media');
      els.iframe.classList.toggle('hidden', surface !== 'embed');
      els.ytHost.classList.toggle('hidden', surface !== 'youtube');
    }

    function teardown() {
      st.token++;
      clearTimeout(st.retryTimer);
      clearTimeout(st.blockedCheck);
      if (st.hls) {
        try { st.hls.destroy(); } catch (_) { /* yoksay */ }
        st.hls = null;
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch (_) { /* yoksay */ }
      if (st.yt) {
        try { st.yt.destroy(); } catch (_) { /* yoksay */ }
        st.yt = null;
        st.ytReady = false;
        els.ytHost.innerHTML = '';
      }
      if (els.iframe.getAttribute('src') !== 'about:blank') els.iframe.src = 'about:blank';
      st.ended = false;
      st.userPaused = false;
      st.stalled = false;
      st.lastAlive = Date.now();
      setBehind(false);
      show('card');
    }

    /** Oynatma listesi içeriğinde şu an olunması gereken saniye */
    function expectedOffset() {
      if (!st.slot) return 0;
      return Math.max(0, (Date.now() - st.slot.start.getTime()) / 1000);
    }

    function isLiveSource() {
      return !st.slot; // canlı kanal ya da geçici test yayını
    }

    function applyAudio() {
      video.muted = st.muted;
      video.volume = st.volume;
      if (st.yt && st.ytReady) {
        try {
          st.muted ? st.yt.mute() : st.yt.unMute();
          st.yt.setVolume(Math.round(st.volume * 100));
        } catch (_) { /* yoksay */ }
      }
    }

    function tryPlayMedia() {
      const p = video.play();
      if (p && p.catch) {
        p.then(() => setStatus('playing')).catch((err) => {
          if (err && err.name === 'NotAllowedError') setStatus('blocked');
        });
      }
    }

    /* -------------------------- Kaynak yükleme -------------------------- */

    /**
     * @param {string} url
     * @param {string} type detectType sonucu
     * @param {number} offset başlangıç saniyesi (canlıda 0)
     */
    async function loadSource(url, type, offset) {
      const token = ++st.token;
      st.sourceType = type;
      setStatus('loading');

      if (type === 'invalid' || !url) {
        show('card');
        setStatus('nosignal', { reason: 'Geçerli bir yayın kaynağı tanımlanmamış.' });
        return;
      }

      if (type === 'local') {
        try {
          const objectUrl = await store.resolveLocalUrl(url);
          if (token !== st.token) return;
          const mime = store.getLocalMime(url);
          st.sourceType = mime.startsWith('audio') ? 'audio' : 'video';
          return loadMedia(objectUrl, offset, token);
        } catch (err) {
          if (token !== st.token) return;
          show('card');
          setStatus('error', { reason: 'Bu yerel dosya bu cihazda bulunamadı. Dosyayı yönetim panelinden yeniden yükleyin.' });
          return;
        }
      }

      if (type === 'youtube') return loadYouTube(XTV.youtubeId(url), offset, token);

      if (type === 'embed') {
        show('embed');
        let src = url;
        try {
          const u = new URL(url);
          if (!u.searchParams.has('autoplay')) u.searchParams.set('autoplay', '1');
          src = u.href;
        } catch (_) { /* göreli URL */ }
        els.iframe.src = src;
        setStatus('playing', { uncontrolled: true });
        return;
      }

      if (type === 'hls') return loadHls(url, offset, token);
      return loadMedia(url, offset, token);
    }

    function loadMedia(url, offset, token) {
      show('media');
      applyAudio();
      video.src = url;
      const onMeta = () => {
        if (token !== st.token) return;
        learnDuration(video.duration);
        if (!isLiveSource()) {
          const target = expectedOffset();
          if (target > 0.5 && isFinite(video.duration)) video.currentTime = Math.min(target, Math.max(0, video.duration - 0.25));
        }
        tryPlayMedia();
      };
      video.addEventListener('loadedmetadata', onMeta, { once: true });
      video.load();
    }

    function loadHls(url, offset, token) {
      show('media');
      applyAudio();
      const Hls = window.Hls;
      if (Hls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startPosition: isLiveSource() ? -1 : Math.max(0, expectedOffset()),
          backBufferLength: 30
        });
        st.hls = hls;
        let recovered = 0;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (token !== st.token) return;
          tryPlayMedia();
        });
        hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => {
          if (token !== st.token) return;
          if (data.details && !data.details.live) learnDuration(data.details.totalduration);
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (token !== st.token || !data.fatal) return;
          if (recovered < 2) {
            recovered++;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
            else hls.recoverMediaError();
            return;
          }
          failAndRetry('HLS yayınına bağlanılamadı (ağ veya CORS hatası).');
        });
        hls.loadSource(url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        loadMedia(url, offset, token); // Safari yerel HLS
      } else {
        show('card');
        setStatus('error', { reason: 'Tarayıcınız HLS oynatmayı desteklemiyor.' });
      }
    }

    async function loadYouTube(videoId, offset, token) {
      show('youtube');
      try {
        const YT = await loadYouTubeApi();
        if (token !== st.token) return;
        els.ytHost.innerHTML = '<div id="xtvYtTarget" class="w-full h-full"></div>';
        st.ytReady = false;
        st.yt = new YT.Player('xtvYtTarget', {
          width: '100%',
          height: '100%',
          videoId,
          host: 'https://www.youtube-nocookie.com',
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            playsinline: 1,
            modestbranding: 1,
            iv_load_policy: 3,
            mute: st.muted ? 1 : 0,
            start: Math.floor(isLiveSource() ? 0 : expectedOffset())
          },
          events: {
            onReady: (e) => {
              if (token !== st.token) return;
              st.ytReady = true;
              applyAudio();
              const d = e.target.getDuration();
              if (d) learnDuration(d);
              if (!isLiveSource()) e.target.seekTo(expectedOffset(), true);
              e.target.playVideo();
              // Otomatik oynatma engellendiyse kullanıcıdan dokunuş iste
              clearTimeout(st.blockedCheck);
              st.blockedCheck = setTimeout(() => {
                if (token !== st.token || !st.yt) return;
                const s = st.yt.getPlayerState ? st.yt.getPlayerState() : -1;
                if (s === -1 || s === 5) setStatus('blocked');
              }, 3000);
            },
            onStateChange: (e) => {
              if (token !== st.token) return;
              if (e.data === YT.PlayerState.PLAYING) {
                st.lastAlive = Date.now();
                setStatus('playing');
                const d = e.target.getDuration();
                if (d) learnDuration(d);
              } else if (e.data === YT.PlayerState.BUFFERING) {
                setStatus('buffering');
              } else if (e.data === YT.PlayerState.ENDED) {
                handleEnded();
              }
            },
            onError: () => {
              if (token !== st.token) return;
              failAndRetry('YouTube videosu oynatılamıyor (gömme izni kapalı veya video kaldırılmış olabilir).');
            }
          }
        });
      } catch (err) {
        if (token !== st.token) return;
        show('card');
        setStatus('error', { reason: 'YouTube oynatıcısı yüklenemedi. İnternet bağlantınızı kontrol edin.' });
      }
    }

    function learnDuration(seconds) {
      if (!st.slot || !isFinite(seconds) || seconds <= 0) return;
      const item = st.slot.item;
      if (Math.abs(item.duration - seconds) > 1.5) {
        cb.onDurationLearned(st.channel.id, item.id, Math.round(seconds * 10) / 10);
      }
    }

    function failAndRetry(reason) {
      show('card');
      setStatus('error', { reason });
      clearTimeout(st.retryTimer);
      // Canlı kaynaklarda 15 sn sonra yeniden dene; listelerde sıradaki içeriği bekle
      if (isLiveSource()) st.retryTimer = setTimeout(() => tune(st.channel, { override: st.override, force: true }), 15000);
    }

    function handleEnded() {
      if (isLiveSource()) {
        failAndRetry('Canlı yayın sona erdi veya kesildi. Yeniden bağlanılıyor…');
        return;
      }
      // İçerik, yayın akışındaki süresinden önce bittiyse sıradakine kadar ara kartı göster
      const slot = schedule.slotAt(st.channel);
      if (slot && slot.key !== st.currentKey) return tick(true);
      st.ended = true;
      show('card');
      setStatus('intermission', { next: schedule.upcoming(st.channel, 2)[1] || null });
    }

    /* -------------------------- Medya olayları -------------------------- */

    video.addEventListener('playing', () => { if (st.surface === 'media') setStatus('playing'); });
    video.addEventListener('timeupdate', () => { st.lastAlive = Date.now(); });
    video.addEventListener('waiting', () => { if (st.surface === 'media') setStatus('buffering'); });
    video.addEventListener('ended', () => { if (st.surface === 'media') handleEnded(); });
    video.addEventListener('error', () => {
      if (st.surface !== 'media' || st.hls || !video.getAttribute('src')) return;
      failAndRetry('Medya dosyası açılamadı. Bağlantıyı veya dosya biçimini kontrol edin.');
    });

    /* -------------------------- Akış döngüsü -------------------------- */

    function currentSource(channel) {
      if (st.override) return { live: true, url: st.override, type: XTV.detectType(st.override, channel.media) };
      if (channel.kind === 'live') return { live: true, url: channel.liveUrl, type: XTV.detectType(channel.liveUrl, channel.media) };
      return { live: false };
    }

    /** 20 sn boyunca görüntü/ses gelmezse yayını "sinyal yok" say */
    function watchdog() {
      if (st.stalled || st.userPaused || st.ended || st.surface !== 'media') return false;
      if (!['loading', 'buffering'].includes(st.status)) return false;
      if (Date.now() - st.lastAlive < 20000) return false;
      st.stalled = true;
      if (isLiveSource()) {
        failAndRetry('Yayın kaynağından görüntü alınamıyor. Yeniden bağlanılıyor…');
      } else {
        show('card');
        setStatus('error', { reason: 'Bu içerik şu an yüklenemiyor. Sıradaki programla yayın devam edecek.' });
      }
      return true;
    }

    function tick(force = false) {
      const ch = st.channel;
      if (!ch) return;
      if (!force && watchdog()) return;
      const src = currentSource(ch);

      if (src.live) {
        st.slot = null;
        const key = `live:${ch.id}:${src.url}`;
        if (force || key !== st.currentKey) {
          teardown();
          st.currentKey = key;
          cb.onSlot(null, ch);
          loadSource(src.url, src.type, 0);
        }
        if (st.surface === 'media') {
          cb.onProgress({ live: true, elapsed: video.currentTime || 0, duration: 0 });
          setBehind(st.userPaused || (st.hls && st.hls.liveSyncPosition && st.hls.liveSyncPosition - video.currentTime > 20));
        } else {
          cb.onProgress({ live: true, elapsed: 0, duration: 0 });
        }
        return;
      }

      const slot = schedule.slotAt(ch);
      if (!slot) {
        if (st.currentKey !== `empty:${ch.id}`) {
          teardown();
          st.currentKey = `empty:${ch.id}`;
          st.slot = null;
          cb.onSlot(null, ch);
          setStatus('nosignal', { reason: 'Bu kanalın yayın listesi henüz boş. Yönetim panelinden içerik ekleyin.' });
        }
        return;
      }

      if (force || slot.key !== st.currentKey) {
        teardown();
        st.currentKey = slot.key;
        st.slot = slot;
        cb.onSlot(slot, ch);
        loadSource(slot.item.url, XTV.detectType(slot.item.url, ch.media), slot.offset);
      } else {
        st.slot = slot;
      }

      const elapsed = expectedOffset();
      cb.onProgress({ live: false, elapsed, duration: slot.item.duration });

      // Kullanıcı durdurduysa veya arabellekte ciddi gecikme varsa "Canlıya Dön" göster
      let actual = null;
      if (st.surface === 'media' && video.readyState > 0 && !st.ended) actual = video.currentTime;
      else if (st.surface === 'youtube' && st.ytReady && st.yt.getCurrentTime) actual = st.yt.getCurrentTime();
      if (actual != null) setBehind(st.userPaused || elapsed - actual > 12);
    }

    /* -------------------------- Genel API -------------------------- */

    function tune(channel, { override = null, force = false } = {}) {
      if (!channel) return;
      const changed = !st.channel || st.channel.id !== channel.id || st.override !== override;
      st.channel = channel;
      st.override = override;
      if (changed || force) st.currentKey = '';
      tick(changed || force);
      if (!st.ticker) st.ticker = setInterval(() => tick(false), 1000);
    }

    /** Kanal verisi değiştiğinde (yönetim paneli) oynatmayı bozmadan yeniden değerlendir */
    function refresh(channel) {
      if (!channel || !st.channel || channel.id !== st.channel.id) return;
      st.channel = channel;
      tick(false);
    }

    function resume() {
      st.userPaused = false;
      if (st.surface === 'media') tryPlayMedia();
      if (st.surface === 'youtube' && st.yt && st.ytReady) st.yt.playVideo();
    }

    function togglePause() {
      if (st.surface === 'media') {
        if (video.paused) {
          resume();
        } else {
          st.userPaused = true;
          video.pause();
          setStatus('paused');
        }
      } else if (st.surface === 'youtube' && st.yt && st.ytReady) {
        if (st.yt.getPlayerState() === 1) {
          st.userPaused = true;
          st.yt.pauseVideo();
          setStatus('paused');
        } else {
          resume();
        }
      }
      tick(false);
      return st.userPaused;
    }

    function goLive() {
      st.userPaused = false;
      if (isLiveSource()) {
        if (st.hls && st.hls.liveSyncPosition) {
          video.currentTime = st.hls.liveSyncPosition;
          tryPlayMedia();
        } else {
          tune(st.channel, { override: st.override, force: true });
        }
      } else if (st.ended) {
        tick(true);
      } else if (st.surface === 'media') {
        video.currentTime = expectedOffset();
        tryPlayMedia();
      } else if (st.surface === 'youtube' && st.yt && st.ytReady) {
        st.yt.seekTo(expectedOffset(), true);
        st.yt.playVideo();
      }
      setBehind(false);
    }

    function setMuted(m) {
      st.muted = !!m;
      applyAudio();
    }

    function setVolume(v) {
      st.volume = Math.min(1, Math.max(0, Number(v)));
      if (st.volume > 0 && st.muted) st.muted = false;
      applyAudio();
    }

    function stop() {
      teardown();
      clearInterval(st.ticker);
      st.ticker = null;
      st.channel = null;
      st.currentKey = '';
    }

    return {
      tune,
      refresh,
      resume,
      togglePause,
      goLive,
      setMuted,
      setVolume,
      stop,
      get state() {
        return st;
      },
      get isMuted() {
        return st.muted;
      },
      get canControl() {
        return st.surface === 'media' || st.surface === 'youtube';
      }
    };
  }

  XTV.createPlayer = createPlayer;
  XTV.loadYouTubeApi = loadYouTubeApi;
})();
