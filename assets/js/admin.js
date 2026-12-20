/**
 * Extra TV — Yönetim Paneli
 * Kanal ekle/sil/çoğalt/sırala, oynatma listesi (video & müzik) düzenleme, canlı yayın kaynakları,
 * yerel dosya yükleme, dışa/içe aktarma ve genel ayarlar.
 * Tüm değişiklikler otomatik kaydedilir ve izleyici ekranına anında yansır.
 */
(function () {
  'use strict';
  const XTV = window.XTV;
  const { store, schedule, io, ui, esc, formatDuration, parseDuration, formatClock, formatBytes } = XTV;
  const $ = ui.$;
  const root = $('adminPanel');

  const st = {
    open: false,
    tab: 'channels', // channels | io | settings
    selectedId: '',
    channelQuery: '',
    dragId: null,
    dragItemId: null,
    highlightTimer: null,
    savedTimer: null
  };

  const pad2 = (n) => String(n).padStart(2, '0');
  const selected = () => store.getChannel(st.selectedId);

  /** Liste değişikliğini yayını sıçratmadan uygular ve kaydeder */
  function mutateList(c, fn, reason) {
    const before = schedule.slotAt(c);
    fn(c);
    if (!schedule.rebase(c, before) && schedule.totalDuration(c) > 0 && !before) c.epoch = Date.now();
    store.save(reason);
  }

  /* ------------------------------------------------------------------ */
  /* Ortak parçalar                                                      */
  /* ------------------------------------------------------------------ */

  const BTN = {
    primary: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-brand-600 hover:bg-brand-500 text-white shadow-lg shadow-red-950/40 transition disabled:opacity-50',
    ghost: 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-surface-800 hover:bg-surface-700 text-slate-100 border border-surface-700 transition disabled:opacity-50',
    danger: 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-rose-950/50 hover:bg-rose-900/60 text-rose-300 border border-rose-800/60 transition',
    icon: 'p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-surface-700 transition disabled:opacity-30 disabled:hover:bg-transparent'
  };

  const ICON = {
    plus: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/></svg>',
    trash: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>',
    copy: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>',
    up: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7"/></svg>',
    down: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/></svg>',
    grip: '<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>',
    play: '<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    download: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>',
    upload: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>',
    clock: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>',
    restart: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>'
  };

  function card(title, body, subtitle = '', extra = '') {
    return `
      <section class="bg-surface-900 rounded-2xl border border-surface-700/90 p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-sm sm:text-base font-bold text-white">${title}</h3>
            ${subtitle ? `<p class="text-xs text-slate-400 mt-0.5">${subtitle}</p>` : ''}
          </div>
          ${extra}
        </div>
        ${body}
      </section>`;
  }

  function segmented(name, value, options) {
    return `<div class="inline-flex p-1 rounded-xl bg-surface-850 border border-surface-700" role="radiogroup">
      ${options
        .map(
          ([v, label]) =>
            `<button type="button" data-seg="${name}" data-value="${v}" role="radio" aria-checked="${v === value}" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              v === value ? 'bg-brand-600 text-white shadow' : 'text-slate-300 hover:text-white'
            }">${label}</button>`
        )
        .join('')}
    </div>`;
  }

  function toggleSwitch(attrs, checked, label = '') {
    return `<button type="button" ${attrs} role="switch" aria-checked="${checked}" aria-label="${esc(label)}" title="${esc(label)}"
      class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${checked ? 'bg-emerald-500' : 'bg-surface-700'}">
      <span class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${checked ? 'translate-x-4' : 'translate-x-0.5'}"></span>
    </button>`;
  }

  function flashSaved() {
    const el = $('admSaved');
    if (!el) return;
    el.classList.remove('opacity-0');
    clearTimeout(st.savedTimer);
    st.savedTimer = setTimeout(() => el.classList.add('opacity-0'), 1400);
  }

  /* ------------------------------------------------------------------ */
  /* Süre tespiti                                                        */
  /* ------------------------------------------------------------------ */

  function probeMedia(src, isAudio) {
    return new Promise((resolve) => {
      const el = document.createElement(isAudio ? 'audio' : 'video');
      el.preload = 'metadata';
      el.muted = true;
      const done = (v) => {
        clearTimeout(timer);
        el.removeAttribute('src');
        try { el.load(); } catch (_) { /* yoksay */ }
        resolve(v);
      };
      const timer = setTimeout(() => done(null), 15000);
      el.onloadedmetadata = () => done(isFinite(el.duration) && el.duration > 0 ? el.duration : null);
      el.onerror = () => done(null);
      el.src = src;
    });
  }

  function probeHls(url) {
    return new Promise((resolve) => {
      if (!window.Hls || !window.Hls.isSupported()) return resolve(probeMedia(url, false));
      const hls = new window.Hls({ autoStartLoad: true });
      const done = (v) => {
        clearTimeout(timer);
        try { hls.destroy(); } catch (_) { /* yoksay */ }
        resolve(v);
      };
      const timer = setTimeout(() => done(null), 15000);
      hls.on(window.Hls.Events.LEVEL_LOADED, (_e, data) => done(data.details.live ? Infinity : data.details.totalduration));
      hls.on(window.Hls.Events.ERROR, (_e, data) => data.fatal && done(null));
      hls.loadSource(url);
    });
  }

  async function probeYouTube(videoId) {
    try {
      const YT = await XTV.loadYouTubeApi();
      return await new Promise((resolve) => {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:-9999px;top:0;width:200px;height:120px;';
        const target = document.createElement('div');
        host.appendChild(target);
        document.body.appendChild(host);
        let p;
        const done = (v) => {
          clearTimeout(timer);
          try { p && p.destroy(); } catch (_) { /* yoksay */ }
          host.remove();
          resolve(v);
        };
        const timer = setTimeout(() => done(null), 15000);
        p = new YT.Player(target, {
          videoId,
          playerVars: { mute: 1, autoplay: 0, controls: 0 },
          events: {
            onReady: (e) => {
              const d = e.target.getDuration();
              if (d) return done(d);
              e.target.mute();
              e.target.playVideo();
            },
            onStateChange: (e) => {
              const d = e.target.getDuration();
              if (d) done(d);
            },
            onError: () => done(null)
          }
        });
      });
    } catch (_) {
      return null;
    }
  }

  async function probeDuration(url, media) {
    const type = XTV.detectType(url, media);
    if (type === 'youtube') return probeYouTube(XTV.youtubeId(url));
    if (type === 'hls') return probeHls(url);
    if (type === 'local') {
      try {
        const objectUrl = await store.resolveLocalUrl(url);
        return probeMedia(objectUrl, store.getLocalMime(url).startsWith('audio'));
      } catch (_) {
        return null;
      }
    }
    if (type === 'audio' || type === 'video') return probeMedia(url, type === 'audio');
    return null; // embed: süre otomatik bulunamaz
  }

  /* ------------------------------------------------------------------ */
  /* Kabuk                                                               */
  /* ------------------------------------------------------------------ */

  function renderShell() {
    const s = store.getSettings();
    const tabs = [
      ['channels', 'Kanallar'],
      ['io', 'Dışa / İçe Aktar'],
      ['settings', 'Ayarlar']
    ];
    root.innerHTML = `
      <header class="shrink-0 bg-surface-900/95 backdrop-blur border-b border-surface-700/80">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg">
              <svg class="w-5 h-5 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"/></svg>
            </div>
            <div>
              <p class="text-lg font-extrabold tracking-tight text-white">${esc(s.brandName)} <span class="text-brand-500">${esc(s.brandAccent)}</span> <span class="text-slate-400 font-semibold text-sm">Yönetim</span></p>
              <p class="text-[11px] text-slate-400">Değişiklikler otomatik kaydedilir ve yayına anında yansır <span id="admSaved" class="ml-1 text-emerald-400 font-semibold transition-opacity opacity-0">✓ Kaydedildi</span></p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <nav class="flex p-1 rounded-xl bg-surface-850 border border-surface-700" aria-label="Yönetim sekmeleri">
              ${tabs
                .map(
                  ([id, label]) =>
                    `<button type="button" data-tab="${id}" class="px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
                      st.tab === id ? 'bg-brand-600 text-white shadow' : 'text-slate-300 hover:text-white'
                    }">${label}</button>`
                )
                .join('')}
            </nav>
            <button type="button" data-action="close" class="${BTN.ghost}" title="Yayına dön (Esc)">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
              <span class="hidden sm:inline">Yayına Dön</span>
            </button>
          </div>
        </div>
      </header>
      <div id="admBody" class="flex-1 overflow-y-auto">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 py-5" id="admContent"></div>
      </div>`;
    renderTab();
  }

  function renderTab() {
    const content = $('admContent');
    if (!content) return;
    root.querySelectorAll('[data-tab]').forEach((b) => {
      const active = b.dataset.tab === st.tab;
      b.className = `px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${active ? 'bg-brand-600 text-white shadow' : 'text-slate-300 hover:text-white'}`;
    });
    if (st.tab === 'channels') renderChannelsTab(content);
    else if (st.tab === 'io') renderIoTab(content);
    else renderSettingsTab(content);
  }

  /* ------------------------------------------------------------------ */
  /* Kanallar sekmesi                                                    */
  /* ------------------------------------------------------------------ */

  function renderChannelsTab(content) {
    const channels = store.getChannels();
    if (!selected() && channels.length) st.selectedId = channels[0].id;
    content.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside class="lg:col-span-4 bg-surface-900 rounded-2xl border border-surface-700/90 p-4 space-y-3 lg:sticky lg:top-0">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="text-base font-bold text-white">Kanal Listesi</h2>
              <p class="text-xs text-slate-400">Sürükleyerek sıralayın • anahtar ile yayından kaldırın</p>
            </div>
            <span id="admChCount" class="text-xs font-semibold px-2.5 py-1 rounded-lg bg-surface-800 text-slate-300 border border-surface-700"></span>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button type="button" data-action="add-channel" data-media="tv" data-kind="playlist" class="${BTN.ghost} !px-2 flex-col !gap-0.5 !py-2.5"><span class="text-lg">📺</span><span class="text-[11px]">TV Kanalı</span></button>
            <button type="button" data-action="add-channel" data-media="radio" data-kind="playlist" class="${BTN.ghost} !px-2 flex-col !gap-0.5 !py-2.5"><span class="text-lg">📻</span><span class="text-[11px]">Radyo</span></button>
            <button type="button" data-action="add-channel" data-media="tv" data-kind="live" class="${BTN.ghost} !px-2 flex-col !gap-0.5 !py-2.5"><span class="text-lg">📡</span><span class="text-[11px]">Canlı Yayın</span></button>
          </div>
          <input id="admChSearch" type="search" class="field" placeholder="Kanallarda ara..." value="${esc(st.channelQuery)}" />
          <div id="admChList" class="space-y-2 max-h-[60vh] overflow-y-auto pr-1"></div>
          <div class="flex items-center justify-between pt-1 border-t border-surface-800">
            <button type="button" data-action="renumber" class="text-xs text-slate-400 hover:text-white underline pt-2">Numaraları 1'den sırala</button>
            <span class="text-[11px] text-slate-500 pt-2">${store.getVisibleChannels().length} yayında</span>
          </div>
        </aside>
        <div id="admEditor" class="lg:col-span-8 space-y-5"></div>
      </div>`;
    renderChannelList();
    renderEditor();
  }

  function renderChannelList() {
    const list = $('admChList');
    if (!list) return;
    const q = st.channelQuery.trim().toLocaleLowerCase('tr-TR');
    const all = store.getChannels();
    const channels = all.filter((c) => !q || `${c.name} ${c.category} ${c.number}`.toLocaleLowerCase('tr-TR').includes(q));
    $('admChCount').textContent = `${all.length} Kanal`;

    if (!channels.length) {
      list.innerHTML = `<div class="py-8 text-center text-xs text-slate-400 rounded-xl bg-surface-850/70 border border-surface-700/70">${all.length ? 'Eşleşen kanal yok' : 'Henüz kanal yok. Yukarıdan ekleyin.'}</div>`;
      return;
    }

    list.innerHTML = channels
      .map((c, i) => {
        const sel = c.id === st.selectedId;
        const meta =
          c.kind === 'live'
            ? 'Canlı yayın'
            : `${c.items.length} içerik • ${formatDuration(schedule.totalDuration(c))}`;
        return `
        <div draggable="${q ? 'false' : 'true'}" data-ch-row="${esc(c.id)}"
          class="group flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition ${
            sel ? 'bg-brand-600/15 border-brand-500' : 'bg-surface-850/80 hover:bg-surface-800 border-surface-700/70'
          } ${c.enabled ? '' : 'opacity-60'}">
          <span class="text-slate-500 cursor-grab ${q ? 'invisible' : ''}" title="Sürükle">${ICON.grip}</span>
          <div class="w-9 h-9 rounded-lg bg-gradient-to-br ${esc(c.gradient)} border border-white/10 flex items-center justify-center text-base shrink-0">${esc(c.icon)}</div>
          <div class="min-w-0 flex-1">
            <p class="text-[11px] font-bold ${sel ? 'text-brand-400' : 'text-amber-300/90'}">CH ${pad2(c.number)} • ${c.media === 'radio' ? 'Radyo' : 'TV'}</p>
            <p class="text-sm font-bold text-white truncate">${esc(c.name)}</p>
            <p class="text-[11px] text-slate-400 truncate">${esc(meta)}</p>
          </div>
          <div class="flex flex-col items-end gap-1.5">
            ${toggleSwitch(`data-action="toggle-enabled" data-id="${esc(c.id)}"`, c.enabled, c.enabled ? 'Yayında' : 'Gizli')}
            <div class="hidden sm:flex opacity-0 group-hover:opacity-100 transition">
              <button type="button" data-action="ch-up" data-id="${esc(c.id)}" class="${BTN.icon} !p-1" ${i === 0 || q ? 'disabled' : ''} title="Yukarı">${ICON.up}</button>
              <button type="button" data-action="ch-down" data-id="${esc(c.id)}" class="${BTN.icon} !p-1" ${i === channels.length - 1 || q ? 'disabled' : ''} title="Aşağı">${ICON.down}</button>
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderEditor() {
    const wrap = $('admEditor');
    if (!wrap) return;
    const c = selected();
    if (!c) {
      wrap.innerHTML = card(
        'Kanal seçilmedi',
        `<div class="py-10 text-center">
          <p class="text-4xl mb-3">📺</p>
          <p class="text-sm text-slate-300">Düzenlemek için soldan bir kanal seçin ya da yeni kanal ekleyin.</p>
          <div class="mt-4 flex justify-center gap-2">
            <button type="button" data-action="add-channel" data-media="tv" data-kind="playlist" class="${BTN.primary}">${ICON.plus} Yeni TV Kanalı</button>
            <button type="button" data-action="add-channel" data-media="radio" data-kind="playlist" class="${BTN.ghost}">${ICON.plus} Yeni Radyo</button>
          </div>
        </div>`
      );
      return;
    }

    const categories = Array.from(new Set(store.getChannels().map((x) => x.category).concat(['Haber', 'Spor', 'Müzik', 'Sinema', 'Belgesel', 'Çocuk', 'Eğlence', 'Teknoloji / Oyun', 'Dini', 'Eğitim'])));

    const header = `
      <section class="relative overflow-hidden rounded-2xl border border-surface-700/90">
        <div class="absolute inset-0 bg-gradient-to-br ${esc(c.gradient)}"></div>
        <div class="relative p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-14 h-14 rounded-2xl bg-white/10 backdrop-blur border border-white/15 flex items-center justify-center text-3xl shrink-0 overflow-hidden">${c.logo ? `<img src="${esc(c.logo)}" class="w-full h-full object-cover" alt="" onerror="this.replaceWith(document.createTextNode('${esc(c.icon)}'))">` : esc(c.icon)}</div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-black/45 text-amber-300 border border-white/10">KANAL ${pad2(c.number)}</span>
                <span class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-black/45 text-white border border-white/10">${c.kind === 'live' ? 'Canlı Yayın' : 'Yayın Akışı'} • ${c.media === 'radio' ? 'Radyo' : 'TV'}</span>
                ${c.enabled ? '' : '<span class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-700 text-slate-200">Gizli</span>'}
              </div>
              <h2 class="text-xl sm:text-2xl font-extrabold text-white truncate mt-1">${esc(c.name)}</h2>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-action="watch" class="${BTN.primary}">${ICON.play} İzle</button>
            <button type="button" data-action="duplicate" class="${BTN.ghost}" title="Kanalı çoğalt">${ICON.copy}<span class="hidden sm:inline">Çoğalt</span></button>
            <button type="button" data-action="export-channel" class="${BTN.ghost}" title="Bu kanalı M3U olarak indir">${ICON.download}<span class="hidden sm:inline">M3U</span></button>
            <button type="button" data-action="delete-channel" class="${BTN.danger}" title="Kanalı sil">${ICON.trash}<span class="hidden sm:inline">Sil</span></button>
          </div>
        </div>
      </section>`;

    const general = card(
      'Kanal Bilgileri',
      `<div class="grid grid-cols-1 sm:grid-cols-6 gap-4">
        <div class="sm:col-span-4"><label class="field-label" for="f-name">Kanal adı</label><input id="f-name" data-field="name" class="field" value="${esc(c.name)}" maxlength="80" /></div>
        <div class="sm:col-span-2"><label class="field-label" for="f-number">Kanal no</label><input id="f-number" data-field="number" type="number" min="1" max="999" class="field" value="${c.number}" /></div>
        <div class="sm:col-span-3"><label class="field-label" for="f-category">Kategori</label><input id="f-category" data-field="category" list="admCatList" class="field" value="${esc(c.category)}" maxlength="40" />
          <datalist id="admCatList">${categories.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div class="sm:col-span-3"><label class="field-label" for="f-viewers">Simüle izleyici sayısı</label><input id="f-viewers" data-field="baseViewers" type="number" min="0" class="field" value="${c.baseViewers}" /></div>
        <div class="sm:col-span-3"><span class="field-label">Yayın türü</span>${segmented('media', c.media, [['tv', '📺 TV (Video)'], ['radio', '📻 Radyo (Ses)']])}</div>
        <div class="sm:col-span-3"><span class="field-label">Kaynak</span>${segmented('kind', c.kind, [['playlist', 'Oynatma Listesi'], ['live', 'Canlı Yayın URL']])}</div>
        <div class="sm:col-span-6"><label class="field-label" for="f-desc">Açıklama</label><textarea id="f-desc" data-field="description" rows="2" class="field" maxlength="400" placeholder="Kanal hakkında kısa bilgi">${esc(c.description)}</textarea></div>
        <div class="sm:col-span-6"><label class="field-label" for="f-logo">Logo URL'si (opsiyonel)</label><input id="f-logo" data-field="logo" class="field" value="${esc(c.logo)}" placeholder="https://... veya icons/logo.png" /></div>
        <div class="sm:col-span-6">
          <span class="field-label">Simge</span>
          <div class="flex flex-wrap gap-1.5">
            ${XTV.ICONS.map((ic) => `<button type="button" data-action="set-icon" data-icon="${ic}" class="w-9 h-9 rounded-lg text-lg flex items-center justify-center border transition ${ic === c.icon ? 'bg-brand-600/20 border-brand-500' : 'bg-surface-850 border-surface-700 hover:bg-surface-800'}">${ic}</button>`).join('')}
            <input data-field="icon" class="field !w-20 text-center" value="${esc(c.icon)}" maxlength="4" title="Kendi emojinizi yazın" />
          </div>
        </div>
        <div class="sm:col-span-6">
          <span class="field-label">Renk teması</span>
          <div class="flex flex-wrap gap-2">
            ${XTV.GRADIENTS.map((g) => `<button type="button" data-action="set-gradient" data-gradient="${esc(g.value)}" title="${esc(g.label)}" class="w-10 h-10 rounded-xl bg-gradient-to-br ${g.value} border-2 transition ${g.value === c.gradient ? 'border-brand-500 scale-110' : 'border-white/10 hover:border-white/40'}"></button>`).join('')}
          </div>
        </div>
      </div>`
    );

    const source = c.kind === 'live' ? renderLiveSource(c) : renderPlaylist(c);

    const note = card(
      'Yayın Bilgisi Kutusu',
      `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div><label class="field-label">Başlık</label><input data-note="title" class="field" value="${esc(c.note ? c.note.title : '')}" placeholder="Ör. Test yayını hakkında" /></div>
        <div><label class="field-label">Kaynak</label><input data-note="source" class="field" value="${esc(c.note ? c.note.source : '')}" placeholder="Ör. içerik sahibi" /></div>
        <div class="sm:col-span-2"><label class="field-label">Not</label><textarea data-note="text" rows="2" class="field" placeholder="İzleyicilere gösterilecek not">${esc(c.note ? c.note.text : '')}</textarea></div>
      </div>`,
      'Oynatıcının altında gösterilen opsiyonel bilgi notu (telif / kaynak bilgisi için idealdir). Boş bırakırsanız gizlenir.'
    );

    wrap.innerHTML = header + general + source + note;
    startHighlight();
  }

  function renderLiveSource(c) {
    const t = XTV.detectType(c.liveUrl, c.media);
    return card(
      'Canlı Yayın Kaynağı',
      `<div class="space-y-3">
        <div>
          <label class="field-label" for="f-live">Yayın adresi</label>
          <textarea id="f-live" data-field="liveUrl" rows="2" class="field font-mono text-xs" placeholder="https://.../playlist.m3u8 • https://youtube.com/watch?v=... • Icecast/Shoutcast ses akışı • <iframe> kodu">${esc(c.liveUrl)}</textarea>
          <p class="mt-1.5 text-[11px] ${t === 'invalid' && c.liveUrl ? 'text-rose-400' : 'text-slate-400'}">Algılanan tür: <strong class="text-slate-200">${c.liveUrl ? XTV.TYPE_LABELS[t] : '—'}</strong></p>
        </div>
        <div class="rounded-xl bg-surface-850/70 border border-surface-700/70 p-3 text-xs text-slate-400 leading-relaxed">
          Canlı yayın kanalları seçilen adresi kesintisiz yayınlar (IPTV / internet radyosu gibi). HLS (.m3u8), MP3/AAC radyo akışları, YouTube canlı yayınları ve embed kodları desteklenir.
          Yayın kesilirse oynatıcı 15 saniyede bir otomatik yeniden bağlanır. Tüm canlı yayınlarınızı <button type="button" data-action="goto-io" class="text-amber-300 underline">Dışa Aktar</button> sekmesinden M3U olarak indirebilirsiniz.
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-action="watch" class="${BTN.primary}">${ICON.play} Kaynağı Test Et</button>
          <button type="button" data-action="convert-playlist" class="${BTN.ghost}">Oynatma listesine dönüştür</button>
        </div>
      </div>`,
      'Bu kanal tek bir canlı akışı yayınlar.'
    );
  }

  function renderPlaylist(c) {
    const total = schedule.totalDuration(c);
    const slot = schedule.slotAt(c);
    const missing = c.items.filter((i) => !(i.duration > 0)).length;

    const rows = c.items.length
      ? c.items
          .map((it, i) => {
            const type = XTV.detectType(it.url, c.media);
            const typeCls = {
              youtube: 'bg-red-500/15 text-red-300 border-red-500/25',
              hls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/25',
              audio: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
              video: 'bg-sky-500/15 text-sky-300 border-sky-500/25',
              local: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
              embed: 'bg-purple-500/15 text-purple-300 border-purple-500/25',
              invalid: 'bg-rose-500/15 text-rose-300 border-rose-500/25'
            }[type];
            return `
            <div draggable="true" data-item-row="${esc(it.id)}" class="group flex items-start gap-2 p-2.5 rounded-xl border bg-surface-850/70 border-surface-700/70 transition">
              <span class="pt-2 text-slate-500 cursor-grab" title="Sürükle">${ICON.grip}</span>
              <span class="pt-1.5 w-6 text-right text-xs font-mono text-slate-500 shrink-0">${i + 1}</span>
              <div class="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem] gap-2">
                <input data-item="${esc(it.id)}" data-prop="title" class="field !py-1.5" value="${esc(it.title)}" placeholder="Başlık" />
                <input data-item="${esc(it.id)}" data-prop="artist" class="field !py-1.5" value="${esc(it.artist)}" placeholder="${c.media === 'radio' ? 'Sanatçı' : 'Açıklama'}" />
                <div class="flex items-center gap-1">
                  <input data-item="${esc(it.id)}" data-prop="duration" class="field !py-1.5 !px-2 font-mono text-center ${it.duration > 0 ? '' : '!border-amber-500/70'}" value="${it.duration > 0 ? formatDuration(it.duration) : ''}" placeholder="dk:sn" title="Süre (ör. 3:45 veya 1:02:30)" />
                  <button type="button" data-action="probe-item" data-id="${esc(it.id)}" class="${BTN.icon}" title="Süreyi otomatik bul">${ICON.clock}</button>
                </div>
                <div class="sm:col-span-3 flex items-center gap-2 min-w-0">
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${typeCls}">${XTV.TYPE_LABELS[type]}</span>
                  <span class="now-badge hidden px-1.5 py-0.5 rounded text-[10px] font-bold bg-brand-600 text-white shrink-0">ŞİMDİ YAYINDA</span>
                  <input data-item="${esc(it.id)}" data-prop="url" class="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-slate-400 focus:text-white outline-none border-b border-transparent focus:border-brand-500 truncate" value="${esc(it.url)}" ${type === 'local' ? 'readonly title="Yerel dosya (bu cihazda saklanır)"' : ''} />
                </div>
              </div>
              <div class="flex flex-col sm:flex-row items-center">
                <button type="button" data-action="item-up" data-id="${esc(it.id)}" class="${BTN.icon}" ${i === 0 ? 'disabled' : ''} title="Yukarı">${ICON.up}</button>
                <button type="button" data-action="item-down" data-id="${esc(it.id)}" class="${BTN.icon}" ${i === c.items.length - 1 ? 'disabled' : ''} title="Aşağı">${ICON.down}</button>
                <button type="button" data-action="item-dup" data-id="${esc(it.id)}" class="${BTN.icon}" title="Çoğalt">${ICON.copy}</button>
                <button type="button" data-action="item-delete" data-id="${esc(it.id)}" class="${BTN.icon} hover:!text-rose-400" title="Sil">${ICON.trash}</button>
              </div>
            </div>`;
          })
          .join('')
      : `<div class="py-10 text-center rounded-xl bg-surface-850/60 border border-dashed border-surface-700">
          <p class="text-3xl mb-2">${c.media === 'radio' ? '🎵' : '🎬'}</p>
          <p class="text-sm text-slate-300 font-semibold">Yayın listesi boş</p>
          <p class="text-xs text-slate-400 mt-1">Aşağıdan bağlantı ekleyin veya bilgisayarınızdan ${c.media === 'radio' ? 'müzik' : 'video'} dosyalarını sürükleyip bırakın.</p>
        </div>`;

    const stats = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div class="p-3 rounded-xl bg-surface-850/70 border border-surface-700/70"><p class="text-[11px] text-slate-400">İçerik</p><p class="text-lg font-bold text-white">${c.items.length}</p></div>
        <div class="p-3 rounded-xl bg-surface-850/70 border border-surface-700/70"><p class="text-[11px] text-slate-400">Döngü süresi</p><p class="text-lg font-bold text-white">${formatDuration(total)}</p></div>
        <div class="p-3 rounded-xl bg-surface-850/70 border border-surface-700/70 col-span-2 min-w-0"><p class="text-[11px] text-slate-400">Şimdi yayında</p><p id="admNowPlaying" class="text-sm font-bold text-white truncate">${slot ? `${esc(slot.item.title)} <span class="text-slate-400 font-normal">• ${formatClock(slot.end)}'a kadar</span>` : '—'}</p></div>
      </div>
      ${missing ? `<div class="rounded-xl bg-amber-950/50 border border-amber-700/60 px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2"><span>${missing} içeriğin süresi bilinmiyor; süresi olmayan içerikler yayına alınmaz.</span><button type="button" data-action="probe-all" class="font-semibold underline">Tümünün süresini otomatik bul</button></div>` : ''}`;

    const toolbar = `
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-xs text-slate-400">Sıra:</span>
        ${segmented('order', c.order, [['sequential', 'Sıralı'], ['shuffle', 'Karışık']])}
        <span class="flex-1"></span>
        <button type="button" data-action="restart" class="${BTN.ghost}" title="Yayını şu andan itibaren ilk içerikten başlat">${ICON.restart}<span>Baştan Başlat</span></button>
        <button type="button" data-action="probe-all" class="${BTN.ghost}" title="Tüm sürelerini yeniden ölç">${ICON.clock}<span class="hidden sm:inline">Süreleri Ölç</span></button>
        ${c.items.length ? `<button type="button" data-action="clear-items" class="${BTN.danger}">${ICON.trash}<span class="hidden sm:inline">Listeyi Temizle</span></button>` : ''}
      </div>`;

    const addForm = `
      <div id="admDropZone" class="rounded-2xl border-2 border-dashed border-surface-700 bg-surface-850/40 p-4 space-y-3 transition">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-bold text-white">İçerik Ekle</p>
          <div class="flex flex-wrap gap-2">
            <label class="${BTN.primary} cursor-pointer">${ICON.upload} Dosya Yükle
              <input id="admFileInput" type="file" class="hidden" multiple accept="${c.media === 'radio' ? 'audio/*,video/*' : 'video/*,audio/*'}" />
            </label>
            <label class="${BTN.ghost} cursor-pointer">M3U'dan Ekle
              <input id="admM3uInput" type="file" class="hidden" accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain" />
            </label>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <textarea id="admNewUrl" rows="2" class="field sm:col-span-12 font-mono text-xs" placeholder="Bağlantı yapıştırın: MP4, WebM, MP3, M4A, HLS (.m3u8), YouTube… Birden fazla bağlantıyı her satıra bir tane gelecek şekilde toplu ekleyebilirsiniz."></textarea>
          <input id="admNewTitle" class="field sm:col-span-5" placeholder="Başlık (opsiyonel)" />
          <input id="admNewArtist" class="field sm:col-span-4" placeholder="${c.media === 'radio' ? 'Sanatçı' : 'Açıklama'} (opsiyonel)" />
          <input id="admNewDuration" class="field sm:col-span-3 font-mono" placeholder="Süre (otomatik)" />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-[11px] text-slate-400">Dosyaları buraya sürükleyip bırakabilirsiniz. Yüklenen dosyalar bu tarayıcıda saklanır ve çevrimdışı da oynatılır.</p>
          <button type="button" data-action="add-items" class="${BTN.primary}">${ICON.plus} Listeye Ekle</button>
        </div>
        <div id="admProgress" class="hidden text-xs text-slate-300 flex items-center gap-2"><span class="w-3.5 h-3.5 rounded-full border-2 border-white/20 border-t-brand-500 spinner"></span><span id="admProgressText"></span></div>
      </div>`;

    return card(
      c.media === 'radio' ? 'Radyo Yayın Listesi' : 'TV Yayın Listesi',
      `${stats}${toolbar}<div id="admItems" class="space-y-2">${rows}</div>${addForm}`,
      'İçerikler sırayla, kesintisiz ve saate göre senkron yayınlanır. Kanalı açan herkes aynı anda aynı sahneyi görür; liste bitince başa döner.'
    );
  }

  /** Şu an yayında olan içeriği listede vurgula */
  function startHighlight() {
    clearInterval(st.highlightTimer);
    const run = () => {
      const c = selected();
      if (!c || c.kind !== 'playlist' || !st.open) return;
      const slot = schedule.slotAt(c);
      root.querySelectorAll('[data-item-row]').forEach((row) => {
        const on = slot && row.dataset.itemRow === slot.item.id;
        row.classList.toggle('!border-brand-500', !!on);
        row.classList.toggle('!bg-brand-600/10', !!on);
        const badge = row.querySelector('.now-badge');
        if (badge) badge.classList.toggle('hidden', !on);
      });
      const np = $('admNowPlaying');
      if (np) np.innerHTML = slot ? `${esc(slot.item.title)} <span class="text-slate-400 font-normal">• ${formatClock(slot.end)}'a kadar</span>` : '—';
    };
    run();
    st.highlightTimer = setInterval(run, 3000);
  }

  /* ---------------------- İçerik ekleme ---------------------- */

  function setProgress(text) {
    const box = $('admProgress');
    if (!box) return;
    box.classList.toggle('hidden', !text);
    $('admProgressText').textContent = text || '';
  }

  function titleFromUrl(url) {
    try {
      const u = new URL(url, location.href);
      const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname);
      return last.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim() || url;
    } catch (_) {
      return url;
    }
  }

  async function addItemsFromForm() {
    const c = selected();
    if (!c) return;
    const raw = $('admNewUrl').value.trim();
    if (!raw) {
      ui.toast('Önce bir bağlantı yapıştırın veya dosya yükleyin', 'warn');
      return;
    }
    const urls = raw.includes('<iframe') ? [XTV.extractUrl(raw)] : raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const single = urls.length === 1;
    const manualDuration = parseDuration($('admNewDuration').value);
    const invalid = urls.filter((u) => XTV.detectType(u, c.media) === 'invalid');
    if (invalid.length) {
      ui.toast(`Geçersiz bağlantı: ${invalid[0]}`, 'error', 4500);
      return;
    }

    const newItems = [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      setProgress(`Süre ölçülüyor (${i + 1}/${urls.length}): ${titleFromUrl(url)}`);
      let duration = single && manualDuration ? manualDuration : await probeDuration(url, c.media);
      if (duration === Infinity) {
        ui.toast('Bu bağlantı bir canlı yayın. Kanal kaynağını "Canlı Yayın URL" yapmanız önerilir.', 'warn', 5000);
        duration = 0;
      }
      newItems.push(
        store.normalizeItem({
          title: single && $('admNewTitle').value.trim() ? $('admNewTitle').value.trim() : titleFromUrl(url),
          artist: single ? $('admNewArtist').value.trim() : '',
          url,
          duration: duration ? Math.round(duration * 10) / 10 : 0
        })
      );
    }
    setProgress('');
    const fresh = selected();
    if (!fresh) return;
    mutateList(fresh, (ch) => ch.items.push(...newItems), 'items-add');
    const noDur = newItems.filter((x) => !x.duration).length;
    ui.toast(`${newItems.length} içerik eklendi${noDur ? ` • ${noDur} içeriğin süresini elle girin` : ''}`, noDur ? 'warn' : 'success', 4000);
    renderEditor();
    renderChannelList();
  }

  async function addFiles(fileList) {
    const c = selected();
    if (!c || !fileList || !fileList.length) return;
    const files = Array.from(fileList).filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|aac|ogg|opus|wav|flac|mp4|webm|mov|m4v|mkv)$/i.test(f.name));
    if (!files.length) {
      ui.toast('Yalnızca video veya ses dosyaları eklenebilir', 'warn');
      return;
    }
    const added = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setProgress(`Yükleniyor (${i + 1}/${files.length}): ${f.name} • ${formatBytes(f.size)}`);
      try {
        const { url } = await store.saveMediaFile(f);
        const objectUrl = await store.resolveLocalUrl(url);
        const duration = await probeMedia(objectUrl, f.type.startsWith('audio'));
        added.push(store.normalizeItem({ title: f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' '), artist: '', url, duration: duration ? Math.round(duration * 10) / 10 : 0 }));
      } catch (err) {
        console.error(err);
        ui.toast(`${f.name} kaydedilemedi (depolama alanı dolu olabilir)`, 'error', 5000);
      }
    }
    setProgress('');
    const fresh = selected();
    if (!fresh || !added.length) return;
    mutateList(fresh, (ch) => ch.items.push(...added), 'items-add');
    ui.toast(`${added.length} dosya yayın listesine eklendi`, 'success');
    renderEditor();
    renderChannelList();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  async function addFromM3uFile(file) {
    const c = selected();
    if (!c || !file) return;
    try {
      const items = io.itemsFromM3U(await file.text()).map(store.normalizeItem);
      if (!items.length) throw new Error('Dosyada bağlantı bulunamadı');
      mutateList(c, (ch) => ch.items.push(...items), 'items-add');
      const noDur = items.filter((i) => !i.duration).length;
      ui.toast(`${items.length} içerik M3U'dan eklendi${noDur ? ` • ${noDur} tanesinin süresi bilinmiyor` : ''}`, noDur ? 'warn' : 'success', 4500);
      renderEditor();
      renderChannelList();
    } catch (err) {
      ui.toast(err.message || 'M3U okunamadı', 'error');
    }
  }

  async function probeItems(ids) {
    const c = selected();
    if (!c) return;
    let ok = 0;
    const before = schedule.slotAt(c);
    for (let i = 0; i < ids.length; i++) {
      const it = c.items.find((x) => x.id === ids[i]);
      if (!it) continue;
      setProgress(`Süre ölçülüyor (${i + 1}/${ids.length}): ${it.title || it.url}`);
      const d = await probeDuration(it.url, c.media);
      if (d && isFinite(d)) {
        it.duration = Math.round(d * 10) / 10;
        ok++;
      }
    }
    setProgress('');
    if (!schedule.rebase(c, before) && !before && schedule.totalDuration(c) > 0) c.epoch = Date.now();
    store.save('items-probe');
    ui.toast(ok === ids.length ? `${ok} içeriğin süresi güncellendi` : `${ok}/${ids.length} içeriğin süresi bulunabildi. Diğerlerini elle girin (embed bağlantılarında süre otomatik bulunamaz).`, ok === ids.length ? 'success' : 'warn', 5000);
    renderEditor();
    renderChannelList();
  }

  /* ------------------------------------------------------------------ */
  /* Dışa / İçe Aktar sekmesi                                            */
  /* ------------------------------------------------------------------ */

  function renderIoTab(content) {
    const channels = store.getChannels();
    const liveCount = channels.filter((c) => c.kind === 'live').length;
    const chOptions = channels.map((c) => `<option value="${esc(c.id)}">CH ${pad2(c.number)} — ${esc(c.name)}</option>`).join('');

    content.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        ${card(
          'Canlı Yayın Listesi (M3U / M3U8)',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400 leading-relaxed">VLC, Kodi, IPTV Smarters, TiviMate gibi uygulamalarda açılabilen çalma listesi. Canlı yayın kanalları tek kanal olarak, oynatma listesi kanalları ise içerikleriyle birlikte (kanal adı = grup) dışa aktarılır.</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button type="button" data-action="m3u-all" class="${BTN.primary}">${ICON.download} Tüm Kanallar (.m3u)</button>
              <button type="button" data-action="m3u-live" class="${BTN.ghost}" ${liveCount ? '' : 'disabled'}>${ICON.download} Yalnızca Canlı Yayınlar (${liveCount})</button>
              <button type="button" data-action="m3u8-all" class="${BTN.ghost}">${ICON.download} M3U8 (UTF-8) olarak</button>
              <button type="button" data-action="m3u-copy" class="${BTN.ghost}">${ICON.copy} Panoya Kopyala</button>
            </div>
            <div class="flex gap-2">
              <select id="ioChannelSel" class="field">${chOptions}</select>
              <button type="button" data-action="m3u-one" class="${BTN.ghost} shrink-0">${ICON.download} Kanal</button>
            </div>
          </div>`,
          'Canlı yayın listenizi indirin ve başka oynatıcılarda kullanın.'
        )}
        ${card(
          'Yayın Akışı & EPG',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400 leading-relaxed">Saat saat yayın akışını Excel'de açılabilen CSV veya IPTV uygulamalarının okuduğu XMLTV (EPG) biçiminde indirin.</p>
            <div class="flex flex-wrap gap-2">
              <select id="ioHours" class="field !w-auto">
                <option value="24">24 saat</option><option value="72">3 gün</option><option value="168">7 gün</option>
              </select>
              <button type="button" data-action="csv" class="${BTN.ghost}">${ICON.download} CSV (Excel)</button>
              <button type="button" data-action="xmltv" class="${BTN.ghost}">${ICON.download} XMLTV (EPG)</button>
            </div>
          </div>`,
          'Önümüzdeki saatlerin program listesi.'
        )}
        ${card(
          'Tam Yedek (JSON)',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400 leading-relaxed">Tüm kanalları, yayın listelerini ve ayarları tek dosyada yedekleyin; başka bir cihaza veya tarayıcıya taşıyın. <span class="text-amber-300">Yerel yüklenen dosyalar yedeğe dahil değildir</span> (yalnızca referansları kaydedilir). Güvenlik için yönetici PIN'i dışa aktarılmaz.</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" data-action="json-export" class="${BTN.primary}">${ICON.download} Yedeği İndir</button>
              <label class="${BTN.ghost} cursor-pointer">${ICON.upload} Yedekten Geri Yükle<input id="ioJsonInput" type="file" class="hidden" accept=".json,application/json" /></label>
            </div>
            <label class="flex items-center gap-2 text-xs text-slate-300"><input id="ioMerge" type="checkbox" class="accent-red-600" /> Mevcut kanallarla birleştir (işaretlemezseniz tüm liste değiştirilir)</label>
          </div>`
        )}
        ${card(
          'M3U İçe Aktar',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400 leading-relaxed">Bir IPTV / radyo listesini içe aktarın. Süresi <code class="text-slate-300">-1</code> olan girişler <strong class="text-slate-200">canlı yayın kanalı</strong>, süresi bilinen girişler <code class="text-slate-300">group-title</code>'a göre <strong class="text-slate-200">oynatma listesi kanalı</strong> olur.</p>
            <div class="flex flex-wrap gap-2">
              <label class="${BTN.primary} cursor-pointer">${ICON.upload} M3U Dosyası Seç<input id="ioM3uInput" type="file" class="hidden" accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain" /></label>
            </div>
            <div class="flex gap-2">
              <input id="ioUrl" class="field" placeholder="veya bağlantıdan: https://.../liste.m3u ya da yedek.json" />
              <button type="button" data-action="import-url" class="${BTN.ghost} shrink-0">İçe Aktar</button>
            </div>
            <p class="text-[11px] text-slate-500">Bağlantıdan içe aktarma, karşı sunucunun CORS iznine bağlıdır.</p>
          </div>`
        )}
        ${card(
          'Yerel Dosyalar & Depolama',
          `<div id="ioStorage" class="text-xs text-slate-400">Hesaplanıyor…</div>`,
          'Bu tarayıcıya yüklenen video ve müzik dosyaları.',
          `<button type="button" data-action="gc-media" class="${BTN.ghost}">Kullanılmayanları Temizle</button>`
        )}
      </div>`;
    renderStorageInfo();
  }

  async function renderStorageInfo() {
    const box = $('ioStorage');
    if (!box) return;
    try {
      const files = await store.listMediaMeta();
      let est = '';
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        est = `<div class="mb-3"><div class="flex justify-between mb-1"><span>Kullanılan alan</span><span class="text-slate-200">${formatBytes(e.usage)} / ${formatBytes(e.quota)}</span></div><div class="h-1.5 rounded-full bg-surface-700 overflow-hidden"><div class="h-full bg-brand-500" style="width:${Math.min(100, (e.usage / e.quota) * 100).toFixed(2)}%"></div></div></div>`;
      }
      const used = new Map();
      store.getChannels().forEach((c) => c.items.forEach((it) => it.url.startsWith('local:') && used.set(it.url.slice(6), c.name)));
      box.innerHTML =
        est +
        (files.length
          ? `<div class="space-y-1.5 max-h-64 overflow-y-auto pr-1">${files
              .map(
                (f) => `<div class="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-850/70 border border-surface-700/60">
                  <span>${f.type.startsWith('audio') ? '🎵' : '🎬'}</span>
                  <span class="flex-1 min-w-0 truncate text-slate-200">${esc(f.name)}</span>
                  <span class="shrink-0">${formatBytes(f.size)}</span>
                  <span class="shrink-0 ${used.has(f.id) ? 'text-emerald-300' : 'text-amber-300'}">${used.has(f.id) ? esc(used.get(f.id)) : 'Kullanılmıyor'}</span>
                </div>`
              )
              .join('')}</div>`
          : '<p>Henüz yerel dosya yüklenmedi. Kanal düzenleyicideki "Dosya Yükle" ile ekleyebilirsiniz.</p>');
    } catch (_) {
      box.textContent = 'Bu tarayıcıda yerel dosya depolaması kullanılamıyor.';
    }
  }

  function importChannels(channels, merge) {
    const data = store.getData();
    if (merge) {
      const used = new Set(data.channels.map((c) => c.number));
      let n = Math.max(0, ...used);
      channels.forEach((c) => {
        const ch = store.normalizeChannel(Object.assign({}, c, { id: XTV.uid('ch') }), 0);
        if (!c.number || used.has(ch.number)) ch.number = ++n;
        used.add(ch.number);
        ch.epoch = c.epoch || Date.now();
        data.channels.push(ch);
      });
      store.save('import');
    } else {
      store.replaceData(Object.assign({}, data, { channels }), 'import');
    }
  }

  async function importText(text, nameHint, mergeDefault) {
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = io.parseJSON(trimmed);
      const merge = mergeDefault;
      if (!merge) {
        const ok = await ui.confirmDialog({ title: 'Yedek geri yüklensin mi?', text: `${parsed.channels.length} kanal içeren yedek mevcut tüm kanalların yerine geçecek.`, okText: 'Geri Yükle' });
        if (!ok) return;
        const pin = store.getSettings().adminPinHash;
        store.replaceData(Object.assign(parsed, { settings: Object.assign(parsed.settings, { adminPinHash: pin }) }), 'import');
      } else {
        importChannels(parsed.channels, true);
      }
      ui.toast(`${parsed.channels.length} kanal içe aktarıldı`, 'success');
    } else if (trimmed.includes('#EXTM3U') || trimmed.includes('#EXTINF') || /^https?:\/\//m.test(trimmed)) {
      const channels = io.channelsFromM3U(trimmed, nameHint);
      importChannels(channels, true);
      ui.toast(`${channels.length} kanal M3U'dan eklendi`, 'success');
    } else {
      throw new Error('Dosya biçimi tanınmadı (JSON veya M3U bekleniyor).');
    }
    st.selectedId = '';
    st.tab = 'channels';
    renderShell();
  }

  /* ------------------------------------------------------------------ */
  /* Ayarlar sekmesi                                                     */
  /* ------------------------------------------------------------------ */

  function renderSettingsTab(content) {
    const s = store.getSettings();
    const channels = store.getChannels();
    content.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        ${card(
          'Marka',
          `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label class="field-label">Marka adı</label><input data-setting="brandName" class="field" value="${esc(s.brandName)}" maxlength="24" /></div>
            <div><label class="field-label">Vurgu (kırmızı kısım)</label><input data-setting="brandAccent" class="field" value="${esc(s.brandAccent)}" maxlength="12" /></div>
            <div class="sm:col-span-2"><label class="field-label">Slogan</label><input data-setting="tagline" class="field" value="${esc(s.tagline)}" maxlength="80" /></div>
          </div>`,
          'Üst menüde ve alt bilgide görünen isim.'
        )}
        ${card(
          'Yayın Ayarları',
          `<div class="space-y-4">
            <div><label class="field-label">Açılış kanalı</label>
              <select data-setting="defaultChannelId" class="field">
                <option value="">Son izlenen kanal (varsayılan)</option>
                ${channels.map((c) => `<option value="${esc(c.id)}" ${c.id === s.defaultChannelId ? 'selected' : ''}>CH ${pad2(c.number)} — ${esc(c.name)}</option>`).join('')}
              </select></div>
            <div><label class="field-label">Kanal bilgi ekranı süresi (sn)</label><input data-setting="osdSeconds" type="number" min="1" max="15" class="field" value="${s.osdSeconds}" /></div>
            <div class="flex items-center justify-between gap-3"><div><p class="text-sm text-white font-semibold">İzleyici sayacını göster</p><p class="text-xs text-slate-400">Kanal kartındaki simüle izleyici sayısı</p></div>${toggleSwitch('data-setting-toggle="showViewers"', s.showViewers, 'İzleyici sayacı')}</div>
            <div class="flex items-center justify-between gap-3"><div><p class="text-sm text-white font-semibold">Sessiz başlat</p><p class="text-xs text-slate-400">Tarayıcıların otomatik oynatma kısıtlamasına takılmamak için</p></div>${toggleSwitch('data-setting-toggle="startMuted"', s.startMuted, 'Sessiz başlat')}</div>
          </div>`
        )}
        ${card(
          'Yönetici PIN\'i',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400 leading-relaxed">Yönetim paneline girişte PIN sorulur. ${s.adminPinHash ? '<span class="text-emerald-300 font-semibold">PIN etkin.</span>' : '<span class="text-amber-300 font-semibold">Şu an PIN yok.</span>'}
            Not: Bu, sunucusuz bir uygulamada caydırıcı bir korumadır; gerçek çok kullanıcılı yetkilendirme için bir sunucu gerekir.</p>
            <div class="flex gap-2">
              <input id="setPin" type="password" inputmode="numeric" maxlength="12" class="field" placeholder="Yeni PIN (4-12 hane)" autocomplete="new-password" />
              <button type="button" data-action="set-pin" class="${BTN.primary} shrink-0">Kaydet</button>
            </div>
            ${s.adminPinHash ? `<button type="button" data-action="remove-pin" class="${BTN.danger}">PIN'i Kaldır</button>` : ''}
          </div>`
        )}
        ${card(
          'Sıfırlama',
          `<div class="space-y-3">
            <p class="text-xs text-slate-400">Bu işlemler geri alınamaz. Öncesinde "Dışa / İçe Aktar" sekmesinden yedek almanız önerilir.</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" data-action="reset-demo" class="${BTN.ghost}">Demo kanallarını geri yükle</button>
              <button type="button" data-action="delete-all" class="${BTN.danger}">Tüm kanalları sil</button>
            </div>
          </div>`
        )}
        ${card(
          'Uygulama (PWA)',
          `<div class="space-y-2 text-xs text-slate-400 leading-relaxed">
            <p>Extra TV bir Progressive Web App'tir: telefonunuza, tabletinize veya bilgisayarınıza uygulama olarak yükleyebilirsiniz. Arayüz çevrimdışı açılır; bu cihaza yüklediğiniz yerel dosyalar internet olmadan da oynatılır.</p>
            <p id="pwaStatus" class="text-slate-300"></p>
            <button type="button" data-action="install" class="${BTN.primary}">${ICON.download} Uygulamayı Yükle</button>
          </div>`
        )}
      </div>`;
    const pwa = $('pwaStatus');
    if (pwa && XTV.pwa) pwa.textContent = XTV.pwa.statusText();
  }

  /* ------------------------------------------------------------------ */
  /* Olay yönetimi                                                       */
  /* ------------------------------------------------------------------ */

  function moveChannel(id, delta) {
    const ids = store.getChannels().map((c) => c.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    store.reorderChannels(ids);
    renderChannelList();
    renderEditor();
  }

  function moveItem(id, delta) {
    const c = selected();
    const i = c.items.findIndex((x) => x.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= c.items.length) return;
    mutateList(c, (ch) => ([ch.items[i], ch.items[j]] = [ch.items[j], ch.items[i]]), 'items-reorder');
    renderEditor();
  }

  async function onClick(e) {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      st.tab = tabBtn.dataset.tab;
      renderTab();
      return;
    }

    const seg = e.target.closest('[data-seg]');
    if (seg) {
      const c = selected();
      const name = seg.dataset.seg;
      const value = seg.dataset.value;
      if (!c || c[name] === value) return;
      const patch = { [name]: value };
      if (name === 'order') {
        const before = schedule.slotAt(c);
        c.order = value;
        if (schedule.rebase(c, before)) patch.epoch = c.epoch;
      }
      if (name === 'kind' && value === 'playlist') patch.epoch = Date.now();
      if (name === 'media' && (c.icon === '📺' || c.icon === '📻')) patch.icon = value === 'radio' ? '📻' : '📺';
      store.updateChannel(c.id, patch);
      flashSaved();
      renderEditor();
      renderChannelList();
      return;
    }

    const row = e.target.closest('[data-ch-row]');
    const actionEl = e.target.closest('[data-action]');
    if (row && !actionEl) {
      st.selectedId = row.dataset.chRow;
      renderChannelList();
      renderEditor();
      if (window.innerWidth < 1024) $('admEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const toggleSetting = e.target.closest('[data-setting-toggle]');
    if (toggleSetting) {
      const key = toggleSetting.dataset.settingToggle;
      store.getSettings()[key] = !store.getSettings()[key];
      store.save('settings');
      flashSaved();
      renderTab();
      return;
    }

    if (!actionEl) return;
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;
    const c = selected();

    switch (action) {
      case 'close':
        close();
        break;
      case 'add-channel': {
        const media = actionEl.dataset.media;
        const kind = actionEl.dataset.kind;
        const n = store.nextFreeNumber();
        const ch = store.addChannel({
          name: kind === 'live' ? `Canlı Yayın ${n}` : media === 'radio' ? `Radyo ${n}` : `Kanal ${n}`,
          media,
          kind,
          icon: kind === 'live' ? '📡' : media === 'radio' ? '📻' : '📺',
          category: kind === 'live' ? 'Canlı Yayın' : media === 'radio' ? 'Müzik' : 'Genel',
          gradient: XTV.GRADIENTS[(n - 1) % XTV.GRADIENTS.length].value
        });
        st.selectedId = ch.id;
        st.channelQuery = '';
        renderChannelsTab($('admContent'));
        ui.toast(`${ch.name} oluşturuldu`, 'success');
        setTimeout(() => {
          const f = kind === 'live' ? $('f-live') : $('admNewUrl');
          if (f) f.focus();
        }, 60);
        break;
      }
      case 'toggle-enabled': {
        const ch = store.getChannel(id);
        store.updateChannel(id, { enabled: !ch.enabled });
        flashSaved();
        renderChannelList();
        if (id === st.selectedId) renderEditor();
        break;
      }
      case 'ch-up':
        moveChannel(id, -1);
        break;
      case 'ch-down':
        moveChannel(id, 1);
        break;
      case 'renumber':
        store.renumberSequential();
        renderChannelList();
        renderEditor();
        ui.toast('Kanal numaraları yeniden sıralandı', 'success');
        break;
      case 'watch':
        if (!c.enabled) store.updateChannel(c.id, { enabled: true });
        close();
        XTV.app.selectChannel(c.id, { force: true });
        break;
      case 'duplicate': {
        const copy = store.duplicateChannel(c.id);
        st.selectedId = copy.id;
        renderChannelList();
        renderEditor();
        ui.toast('Kanal çoğaltıldı', 'success');
        break;
      }
      case 'delete-channel': {
        const ok = await ui.confirmDialog({ title: `"${c.name}" silinsin mi?`, text: 'Kanal ve yayın listesi kalıcı olarak silinir. Bu kanala yüklenen yerel dosyalar da temizlenir.', okText: 'Kanalı Sil' });
        if (!ok) return;
        store.removeChannel(c.id);
        st.selectedId = '';
        renderChannelsTab($('admContent'));
        ui.toast('Kanal silindi', 'info');
        break;
      }
      case 'export-channel': {
        const { text, skippedLocal } = io.exportM3U([c], 'all');
        io.download(`${XTV.slugify(c.name)}.m3u`, text, 'audio/x-mpegurl');
        if (skippedLocal) ui.toast(`${skippedLocal} yerel dosya M3U'ya eklenmedi (yalnızca bu cihazda)`, 'warn', 4500);
        break;
      }
      case 'set-icon':
        store.updateChannel(c.id, { icon: actionEl.dataset.icon });
        flashSaved();
        renderEditor();
        renderChannelList();
        break;
      case 'set-gradient':
        store.updateChannel(c.id, { gradient: actionEl.dataset.gradient });
        flashSaved();
        renderEditor();
        renderChannelList();
        break;
      case 'goto-io':
        st.tab = 'io';
        renderTab();
        break;
      case 'convert-playlist': {
        const patch = { kind: 'playlist', epoch: Date.now() };
        if (c.liveUrl && !c.items.length) patch.items = [{ title: c.name, url: c.liveUrl, duration: 0 }];
        store.updateChannel(c.id, patch);
        renderEditor();
        renderChannelList();
        if (patch.items) probeItems([selected().items[0].id]);
        break;
      }
      case 'add-items':
        addItemsFromForm();
        break;
      case 'probe-item':
        probeItems([id]);
        break;
      case 'probe-all':
        probeItems(c.items.map((i) => i.id));
        break;
      case 'item-up':
        moveItem(id, -1);
        break;
      case 'item-down':
        moveItem(id, 1);
        break;
      case 'item-dup': {
        const i = c.items.findIndex((x) => x.id === id);
        mutateList(c, (ch) => ch.items.splice(i + 1, 0, Object.assign({}, ch.items[i], { id: XTV.uid('it') })), 'items-add');
        renderEditor();
        break;
      }
      case 'item-delete':
        mutateList(c, (ch) => (ch.items = ch.items.filter((x) => x.id !== id)), 'items-remove');
        store.garbageCollectMedia();
        renderEditor();
        renderChannelList();
        break;
      case 'clear-items': {
        const ok = await ui.confirmDialog({ title: 'Yayın listesi temizlensin mi?', text: `${c.items.length} içerik listeden kaldırılacak.`, okText: 'Temizle' });
        if (!ok) return;
        c.items = [];
        store.save('items-remove');
        store.garbageCollectMedia();
        renderEditor();
        renderChannelList();
        break;
      }
      case 'restart':
        store.updateChannel(c.id, { epoch: Date.now() });
        ui.toast('Yayın akışı ilk içerikten yeniden başladı', 'success');
        renderEditor();
        break;

      /* Dışa aktarma */
      case 'm3u-all':
      case 'm3u8-all': {
        const { text, skippedLocal } = io.exportM3U(store.getVisibleChannels(), 'all');
        io.download(`canli-yayin-listesi-${io.stamp()}.${action === 'm3u8-all' ? 'm3u8' : 'm3u'}`, text, 'audio/x-mpegurl');
        ui.toast(skippedLocal ? `İndirildi • ${skippedLocal} yerel dosya listeye eklenmedi` : 'Canlı yayın listesi indirildi', 'success', 4000);
        break;
      }
      case 'm3u-live': {
        const { text } = io.exportM3U(store.getVisibleChannels(), 'live');
        io.download(`canli-yayinlar-${io.stamp()}.m3u`, text, 'audio/x-mpegurl');
        break;
      }
      case 'm3u-one': {
        const ch = store.getChannel($('ioChannelSel').value);
        if (ch) io.download(`${XTV.slugify(ch.name)}.m3u`, io.exportM3U([ch], 'all').text, 'audio/x-mpegurl');
        break;
      }
      case 'm3u-copy':
        try {
          await navigator.clipboard.writeText(io.exportM3U(store.getVisibleChannels(), 'all').text);
          ui.toast('M3U listesi panoya kopyalandı', 'success');
        } catch (_) {
          ui.toast('Panoya erişilemedi', 'error');
        }
        break;
      case 'csv':
        io.download(`yayin-akisi-${io.stamp()}.csv`, io.exportScheduleCSV(store.getVisibleChannels(), Number($('ioHours').value)), 'text/csv');
        break;
      case 'xmltv':
        io.download('extra-tv-epg.xml', io.exportXMLTV(store.getVisibleChannels(), Number($('ioHours').value)), 'application/xml');
        break;
      case 'json-export':
        io.download(`extra-tv-yedek-${io.stamp()}.json`, io.exportJSON(), 'application/json');
        ui.toast('Yedek indirildi', 'success');
        break;
      case 'import-url': {
        const url = $('ioUrl').value.trim();
        if (!url) return;
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Sunucu yanıtı: ${res.status}`);
          await importText(await res.text(), titleFromUrl(url), true);
        } catch (err) {
          ui.toast(`İçe aktarılamadı: ${err.message}. (CORS izni olmayabilir; dosyayı indirip yükleyin.)`, 'error', 6000);
        }
        break;
      }
      case 'gc-media':
        await store.garbageCollectMedia();
        renderStorageInfo();
        ui.toast('Kullanılmayan dosyalar temizlendi', 'success');
        break;

      /* Ayarlar */
      case 'set-pin': {
        const pin = $('setPin').value.trim();
        if (!/^\d{4,12}$/.test(pin)) {
          ui.toast('PIN 4-12 haneli bir sayı olmalıdır', 'warn');
          return;
        }
        const hash = await store.hashPin(pin);
        store.getSettings().adminPinHash = hash;
        sessionStorage.setItem('xtv.admin.ok', hash);
        store.save('settings');
        ui.toast('Yönetici PIN\'i kaydedildi', 'success');
        renderTab();
        break;
      }
      case 'remove-pin':
        store.getSettings().adminPinHash = '';
        store.save('settings');
        ui.toast('PIN kaldırıldı', 'info');
        renderTab();
        break;
      case 'reset-demo': {
        const ok = await ui.confirmDialog({ title: 'Demo kanalları geri yüklensin mi?', text: 'Mevcut tüm kanallarınız silinip örnek kanallar yüklenecek.', okText: 'Geri Yükle' });
        if (!ok) return;
        const pin = store.getSettings().adminPinHash;
        store.resetToDefaults();
        store.getSettings().adminPinHash = pin;
        store.save('settings');
        st.selectedId = '';
        renderShell();
        ui.toast('Demo kanalları yüklendi', 'success');
        break;
      }
      case 'delete-all': {
        const ok = await ui.confirmDialog({ title: 'Tüm kanallar silinsin mi?', text: 'Bütün kanallar, yayın listeleri ve yüklenen dosyalar kalıcı olarak silinecek.', okText: 'Hepsini Sil' });
        if (!ok) return;
        store.getData().channels = [];
        store.save('channel-remove');
        store.garbageCollectMedia();
        st.selectedId = '';
        renderShell();
        break;
      }
      case 'install':
        if (XTV.pwa) XTV.pwa.install();
        break;
      default:
        break;
    }
  }

  function onChange(e) {
    const t = e.target;
    const c = selected();

    if (t.id === 'admFileInput') {
      addFiles(t.files);
      t.value = '';
      return;
    }
    if (t.id === 'admM3uInput') {
      addFromM3uFile(t.files[0]);
      t.value = '';
      return;
    }
    if (t.id === 'ioJsonInput' || t.id === 'ioM3uInput') {
      const file = t.files[0];
      t.value = '';
      if (!file) return;
      file
        .text()
        .then((text) => importText(text, file.name.replace(/\.[^.]+$/, ''), t.id === 'ioM3uInput' || $('ioMerge').checked))
        .catch((err) => ui.toast(err.message || 'Dosya okunamadı', 'error', 5000));
      return;
    }

    if (t.dataset.field && c) {
      let value = t.value;
      const field = t.dataset.field;
      if (field === 'number') {
        const n = parseInt(value, 10);
        const clash = store.getChannels().find((x) => x.number === n && x.id !== c.id);
        if (clash) {
          // Numara çakışırsa iki kanalın numarasını değiştir
          clash.number = c.number;
          ui.toast(`${clash.name} kanalı ${pad2(clash.number)} numarasına taşındı`, 'info');
        }
        value = n;
      }
      if (field === 'baseViewers') value = parseInt(value, 10) || 0;
      store.updateChannel(c.id, { [field]: value });
      flashSaved();
      renderChannelList();
      if (['number', 'name', 'icon', 'logo', 'liveUrl'].includes(field)) renderEditor();
      return;
    }

    if (t.dataset.note && c) {
      const note = Object.assign({ title: '', source: '', text: '' }, c.note || {});
      note[t.dataset.note] = t.value;
      store.updateChannel(c.id, { note });
      flashSaved();
      return;
    }

    if (t.dataset.item && c) {
      const it = c.items.find((x) => x.id === t.dataset.item);
      if (!it) return;
      const prop = t.dataset.prop;
      const before = schedule.slotAt(c);
      if (prop === 'duration') {
        it.duration = parseDuration(t.value);
        t.value = it.duration > 0 ? formatDuration(it.duration) : '';
      } else if (prop === 'url') {
        it.url = XTV.extractUrl(t.value);
      } else {
        it[prop] = t.value;
      }
      if (prop === 'duration' || prop === 'url') schedule.rebase(c, before);
      store.save('items-update');
      flashSaved();
      if (prop === 'duration' || prop === 'url') {
        renderEditor();
        renderChannelList();
      }
      return;
    }

    if (t.dataset.setting) {
      const key = t.dataset.setting;
      store.getSettings()[key] = key === 'osdSeconds' ? Math.min(15, Math.max(1, Number(t.value) || 4)) : t.value;
      store.save('settings');
      flashSaved();
      if (key === 'brandName' || key === 'brandAccent') renderShell();
    }
  }

  function onInput(e) {
    if (e.target.id === 'admChSearch') {
      st.channelQuery = e.target.value;
      renderChannelList();
    }
  }

  /* ---------------------- Sürükle & bırak ---------------------- */

  function onDragStart(e) {
    const chRow = e.target.closest && e.target.closest('[data-ch-row]');
    const itRow = e.target.closest && e.target.closest('[data-item-row]');
    if (e.target.matches && e.target.matches('input, textarea')) return;
    if (itRow) {
      st.dragItemId = itRow.dataset.itemRow;
      itRow.classList.add('dragging');
    } else if (chRow) {
      st.dragId = chRow.dataset.chRow;
      chRow.classList.add('dragging');
    } else return;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', st.dragItemId || st.dragId); } catch (_) { /* yoksay */ }
  }

  function onDragOver(e) {
    const zone = e.target.closest && e.target.closest('#admDropZone');
    if (zone && e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
      e.preventDefault();
      zone.classList.add('drag-over');
      return;
    }
    const row = e.target.closest && (st.dragItemId ? e.target.closest('[data-item-row]') : st.dragId ? e.target.closest('[data-ch-row]') : null);
    if (!row) return;
    e.preventDefault();
    root.querySelectorAll('.drag-over').forEach((el) => el !== row && el.classList.remove('drag-over'));
    row.classList.add('drag-over');
  }

  function onDragLeave(e) {
    const el = e.target.closest && e.target.closest('.drag-over');
    if (el && !el.contains(e.relatedTarget)) el.classList.remove('drag-over');
  }

  function onDrop(e) {
    const zone = e.target.closest && e.target.closest('#admDropZone');
    if (zone && e.dataTransfer.files && e.dataTransfer.files.length) {
      e.preventDefault();
      zone.classList.remove('drag-over');
      addFiles(e.dataTransfer.files);
      return;
    }
    if (st.dragItemId) {
      const row = e.target.closest('[data-item-row]');
      if (row) {
        e.preventDefault();
        const c = selected();
        const from = c.items.findIndex((x) => x.id === st.dragItemId);
        const to = c.items.findIndex((x) => x.id === row.dataset.itemRow);
        if (from >= 0 && to >= 0 && from !== to) {
          mutateList(c, (ch) => ch.items.splice(to, 0, ch.items.splice(from, 1)[0]), 'items-reorder');
          renderEditor();
        }
      }
    } else if (st.dragId) {
      const row = e.target.closest('[data-ch-row]');
      if (row) {
        e.preventDefault();
        const ids = store.getChannels().map((c) => c.id);
        const from = ids.indexOf(st.dragId);
        const to = ids.indexOf(row.dataset.chRow);
        if (from >= 0 && to >= 0 && from !== to) {
          ids.splice(to, 0, ids.splice(from, 1)[0]);
          store.reorderChannels(ids);
          renderChannelList();
          renderEditor();
        }
      }
    }
    onDragEnd();
  }

  function onDragEnd() {
    st.dragId = null;
    st.dragItemId = null;
    root.querySelectorAll('.dragging, .drag-over').forEach((el) => el.classList.remove('dragging', 'drag-over'));
  }

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('dragstart', onDragStart);
  root.addEventListener('dragover', onDragOver);
  root.addEventListener('dragleave', onDragLeave);
  root.addEventListener('drop', onDrop);
  root.addEventListener('dragend', onDragEnd);
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ui.topModal()) close();
    if (e.key === 'Enter' && e.target.id === 'admNewUrl' && (e.ctrlKey || e.metaKey)) addItemsFromForm();
  });

  // Başka bir sekmede yapılan değişiklikler
  window.addEventListener('xtv:change', (e) => {
    if (st.open && e.detail && e.detail.reason === 'sync') renderTab();
  });

  /* ------------------------------------------------------------------ */
  /* Aç / kapat                                                          */
  /* ------------------------------------------------------------------ */

  async function open(channelId) {
    if (st.open) {
      if (channelId) {
        st.selectedId = channelId;
        st.tab = 'channels';
        renderTab();
      }
      return;
    }
    if (!(await ui.requirePin())) {
      if (location.hash.startsWith('#admin')) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    st.open = true;
    st.selectedId = channelId || (XTV.app && XTV.app.getActiveChannel() ? XTV.app.getActiveChannel().id : st.selectedId);
    st.tab = channelId ? 'channels' : st.tab;
    renderShell();
    root.classList.remove('hidden');
    root.classList.add('flex');
    document.body.style.overflow = 'hidden';
    if (!location.hash.startsWith('#admin')) history.replaceState(null, '', '#admin');
  }

  function close() {
    st.open = false;
    clearInterval(st.highlightTimer);
    root.classList.add('hidden');
    root.classList.remove('flex');
    root.innerHTML = '';
    document.body.style.overflow = '';
    const active = XTV.app && XTV.app.getActiveChannel();
    history.replaceState(null, '', active ? `#ch=${encodeURIComponent(active.id)}` : location.pathname);
  }

  $('openAdminBtn').addEventListener('click', () => open());

  XTV.admin = { open, close, isOpen: () => st.open, probeDuration };
})();
