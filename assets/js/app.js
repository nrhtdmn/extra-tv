/**
 * Extra TV — İzleyici Arayüzü
 * Kanal rehberi, oynatıcı sahnesi, kanal değiştirme (TV kumandası gibi), yayın akışı,
 * favoriler, paylaşım, uyku zamanlayıcısı ve Media Session entegrasyonu.
 */
(function () {
  'use strict';
  const XTV = window.XTV;
  const { store, schedule, io, ui, esc, formatDuration, formatClock } = XTV;
  const $ = ui.$;

  const TAB_ALL = 'Tümü';
  const TAB_FAV = '★ Favoriler';
  const TAB_TV = 'TV';
  const TAB_RADIO = 'Radyo';

  const state = {
    activeChannelId: '',
    previousChannelId: '',
    selectedCategory: TAB_ALL,
    searchQuery: '',
    override: null, // { channelId, url }
    status: 'idle',
    statusInfo: {},
    slot: null,
    numberBuffer: '',
    numberTimer: null,
    osdTimer: null,
    chromeTimer: null,
    sleepEndsAt: 0,
    sleepTimer: null,
    listTimer: null
  };

  const els = {};
  [
    'logoHomeBtn', 'brandName', 'brandAccent', 'brandTagline', 'footerBrand', 'searchInput', 'openStreamModalBtn', 'openAdminBtn', 'categoryTabs',
    'statusBanner', 'statusBannerText', 'closeBannerBtn',
    'playerStage', 'hlsVideoPlayer', 'embedIframePlayer', 'ytPlayerHost',
    'radioScreen', 'radioBg', 'radioIcon', 'radioDisc', 'radioTitle', 'radioArtist', 'radioChannel', 'radioEq',
    'simulatedScreen', 'simBgGradient', 'simLiveBadge', 'simLiveText', 'simChannelBadge', 'simSignalText', 'simCenterIcon', 'simShowTitle', 'simShowDesc', 'simModeText', 'quickTestFromPlayerBtn', 'simChannelName', 'simClock',
    'liveBug', 'liveBugName', 'osdBox', 'osdNumber', 'osdName', 'osdNow', 'osdProgress', 'numberEntry', 'numberEntryText', 'bufferSpinner', 'tapToPlay',
    'controlBar', 'ctrlProgressWrap', 'ctrlElapsed', 'ctrlProgress', 'ctrlRemaining', 'ctrlPlay', 'ctrlPlayIcon', 'ctrlPrev', 'ctrlNext', 'ctrlMute', 'ctrlMuteIcon', 'ctrlVolume',
    'ctrlLive', 'ctrlLiveDot', 'ctrlLiveText', 'ctrlNowText', 'ctrlSleep', 'ctrlSleepBadge', 'sleepMenu', 'ctrlGuide', 'ctrlPip', 'ctrlFullscreen',
    'activeChNumber', 'activeChCategory', 'activeMediaBadge', 'activeSourceBadge', 'activeChTitle', 'activeChDesc', 'viewerBox', 'viewerCount', 'favBtn', 'favIcon', 'shareBtn',
    'prevChannelBtn', 'nextChannelBtn', 'nowSlotTime', 'nowProgramName', 'nowProgramDesc', 'nowProgress', 'nextSlotTime', 'nextProgramName', 'nextProgramDesc', 'openScheduleBtn',
    'testBroadcastBox', 'testBroadcastSource', 'testBroadcastTitle', 'testBroadcastNote', 'openShortcutsBtn', 'clearCustomStreamBtn',
    'filteredCountBadge', 'sidebarChannelList', 'channelGrid', 'gridTitle', 'gridScheduleBtn', 'offlineBadge',
    'streamModal', 'closeStreamModalBtn', 'cancelStreamModalBtn', 'customStreamForm', 'streamTargetChannel', 'streamUrlInput', 'streamTypeHint', 'streamSaveToggle',
    'scheduleModal', 'scheduleChannelSelect', 'scheduleHours', 'scheduleList', 'schedDownloadCsv', 'schedDownloadXml', 'schedDownloadM3u'
  ].forEach((id) => (els[id] = $(id)));

  /* ------------------------------------------------------------------ */
  /* Yardımcılar                                                         */
  /* ------------------------------------------------------------------ */

  const pad2 = (n) => String(n).padStart(2, '0');
  const chNo = (ch) => pad2(ch.number);

  function showBanner(message, type = 'info') {
    const styles = {
      info: 'bg-sky-950/80 border-sky-700/70 text-sky-200',
      success: 'bg-emerald-950/80 border-emerald-700/70 text-emerald-200',
      warn: 'bg-amber-950/80 border-amber-700/70 text-amber-200',
      error: 'bg-rose-950/80 border-rose-700/70 text-rose-200'
    };
    els.statusBanner.className = `rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 border ${styles[type] || styles.info}`;
    els.statusBannerText.textContent = message;
    els.statusBanner.classList.remove('hidden');
  }
  const hideBanner = () => els.statusBanner.classList.add('hidden');

  const visibleChannels = () => store.getVisibleChannels();

  function getActiveChannel() {
    const list = visibleChannels();
    return list.find((c) => c.id === state.activeChannelId) || list[0] || null;
  }

  function overrideFor(ch) {
    return state.override && ch && state.override.channelId === ch.id ? state.override.url : null;
  }

  function nowLabel(ch) {
    if (overrideFor(ch)) return 'Test yayını';
    if (ch.kind === 'live') return ch.description || 'Kesintisiz canlı yayın';
    const slot = schedule.slotAt(ch);
    if (!slot) return 'Yayın listesi boş';
    return slot.item.artist && ch.media === 'radio' ? `${slot.item.artist} — ${slot.item.title}` : slot.item.title || 'Adsız içerik';
  }

  function progressOf(ch) {
    if (ch.kind === 'live' || overrideFor(ch)) return null;
    const slot = schedule.slotAt(ch);
    if (!slot) return null;
    return Math.min(100, (slot.offset / slot.item.duration) * 100);
  }

  function getFilteredChannels() {
    const q = state.searchQuery.trim().toLocaleLowerCase('tr-TR');
    const favs = store.getPrefs().favorites;
    return visibleChannels().filter((ch) => {
      const cat = state.selectedCategory;
      if (cat === TAB_FAV && !favs.includes(ch.id)) return false;
      if (cat === TAB_TV && ch.media !== 'tv') return false;
      if (cat === TAB_RADIO && ch.media !== 'radio') return false;
      if (![TAB_ALL, TAB_FAV, TAB_TV, TAB_RADIO].includes(cat) && ch.category !== cat) return false;
      if (!q) return true;
      const hay = [ch.name, ch.category, String(ch.number), ch.description, nowLabel(ch)]
        .concat(ch.items.map((i) => `${i.title} ${i.artist}`))
        .join(' ')
        .toLocaleLowerCase('tr-TR');
      return hay.includes(q);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Markalama                                                           */
  /* ------------------------------------------------------------------ */

  function applyBranding() {
    const s = store.getSettings();
    els.brandName.textContent = s.brandName;
    els.brandAccent.textContent = s.brandAccent;
    els.brandTagline.textContent = s.tagline;
    const full = `${s.brandName} ${s.brandAccent}`.trim();
    const nice = full.charAt(0) + full.slice(1).toLocaleLowerCase('tr-TR');
    els.footerBrand.textContent = nice;
    els.gridTitle.textContent = `Tüm ${nice} Kanalları`;
    els.viewerBox.classList.toggle('hidden', !s.showViewers);
  }

  /* ------------------------------------------------------------------ */
  /* Kategori sekmeleri & kanal listeleri                                */
  /* ------------------------------------------------------------------ */

  function renderCategoryTabs() {
    const channels = visibleChannels();
    const tabs = [TAB_ALL];
    if (store.getPrefs().favorites.some((id) => channels.find((c) => c.id === id))) tabs.push(TAB_FAV);
    const hasTv = channels.some((c) => c.media === 'tv');
    const hasRadio = channels.some((c) => c.media === 'radio');
    if (hasTv && hasRadio) tabs.push(TAB_TV, TAB_RADIO);
    store.getCategories().forEach((c) => !tabs.includes(c) && tabs.push(c));
    if (!tabs.includes(state.selectedCategory)) state.selectedCategory = TAB_ALL;

    els.categoryTabs.innerHTML = '';
    tabs.forEach((cat) => {
      const isActive = state.selectedCategory === cat;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(isActive));
      btn.textContent = cat;
      btn.className = isActive
        ? 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-brand-600 text-white shadow-sm shrink-0 transition'
        : 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-medium bg-surface-850 hover:bg-surface-800 text-slate-300 border border-surface-700/70 shrink-0 transition';
      btn.addEventListener('click', () => {
        state.selectedCategory = cat;
        renderCategoryTabs();
        renderChannelLists();
      });
      els.categoryTabs.appendChild(btn);
    });
  }

  function logoHtml(ch, size = 'w-10 h-10 text-lg') {
    if (ch.logo) {
      return `<div class="${size} rounded-xl bg-gradient-to-br ${esc(ch.gradient)} border border-white/10 flex items-center justify-center shrink-0 overflow-hidden"><img src="${esc(ch.logo)}" alt="" class="w-full h-full object-cover" loading="lazy" onerror="this.replaceWith(document.createTextNode('${esc(ch.icon)}'))"></div>`;
    }
    return `<div class="${size} rounded-xl bg-gradient-to-br ${esc(ch.gradient)} border border-white/10 flex items-center justify-center shrink-0">${esc(ch.icon)}</div>`;
  }

  function liveTag(ch, small = true) {
    const label = ch.media === 'radio' ? 'RADYO' : 'CANLI';
    return small
      ? `<span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase ${ch.media === 'radio' ? 'text-amber-300' : 'text-rose-400'}"><span class="w-1.5 h-1.5 rounded-full ${ch.media === 'radio' ? 'bg-amber-400' : 'bg-brand-500'} live-dot"></span>${label}</span>`
      : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${ch.media === 'radio' ? 'bg-amber-500 text-black' : 'bg-brand-600 text-white'}"><span class="w-1.5 h-1.5 rounded-full ${ch.media === 'radio' ? 'bg-black' : 'bg-white'} live-dot"></span>${label}</span>`;
  }

  function renderChannelLists() {
    const list = getFilteredChannels();
    const favs = store.getPrefs().favorites;
    els.filteredCountBadge.textContent = `${list.length} Kanal`;
    els.sidebarChannelList.innerHTML = '';
    els.channelGrid.innerHTML = '';

    if (list.length === 0) {
      const noChannels = visibleChannels().length === 0;
      const emptyHtml = `
        <div class="col-span-full py-10 px-4 text-center rounded-2xl bg-surface-850/70 border border-surface-700/80">
          <p class="text-sm font-semibold text-slate-200">${noChannels ? 'Henüz yayında kanal yok' : 'Aramanızla eşleşen kanal bulunamadı'}</p>
          <p class="text-xs text-slate-400 mt-1">${noChannels ? 'Yönetim panelinden yeni bir kanal ekleyin.' : 'Farklı bir kategori seçebilir veya arama kutusunu temizleyebilirsiniz.'}</p>
        </div>`;
      els.sidebarChannelList.innerHTML = emptyHtml;
      els.channelGrid.innerHTML = emptyHtml;
      return;
    }

    const sideFrag = document.createDocumentFragment();
    const gridFrag = document.createDocumentFragment();

    list.forEach((ch) => {
      const isSelected = ch.id === state.activeChannelId;
      const progress = progressOf(ch);
      const fav = favs.includes(ch.id);

      // 1) Kenar çubuğu satırı
      const row = document.createElement('button');
      row.type = 'button';
      row.dataset.channelId = ch.id;
      row.className = `w-full text-left p-3 rounded-xl border transition flex items-center gap-3 ${
        isSelected ? 'bg-brand-600/15 border-brand-500 text-white shadow-md shadow-red-950/30' : 'bg-surface-850/80 hover:bg-surface-800 border-surface-700/70 text-slate-200'
      }`;
      row.innerHTML = `
        ${logoHtml(ch)}
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold ${isSelected ? 'text-brand-400' : 'text-amber-300/90'} truncate">CH ${chNo(ch)} • ${esc(ch.category)}${fav ? ' <span class="text-amber-300">★</span>' : ''}</span>
            ${liveTag(ch)}
          </div>
          <p class="font-bold text-sm text-white truncate mt-0.5">${esc(ch.name)}</p>
          <p class="text-xs text-slate-400 truncate">${esc(nowLabel(ch))}</p>
          ${progress != null ? `<div class="mt-1.5 h-0.5 rounded-full bg-surface-700 overflow-hidden"><div class="h-full ${isSelected ? 'bg-brand-500' : 'bg-slate-500'}" style="width:${progress.toFixed(1)}%"></div></div>` : ''}
        </div>`;
      row.addEventListener('click', () => selectChannel(ch.id));
      sideFrag.appendChild(row);

      // 2) Alt vitrin kartı
      const card = document.createElement('article');
      card.className = `group cursor-pointer rounded-2xl border overflow-hidden transition flex flex-col justify-between ${
        isSelected ? 'bg-surface-850 border-brand-500 ring-1 ring-brand-500/50' : 'bg-surface-900 hover:bg-surface-850 border-surface-700/80'
      }`;
      card.innerHTML = `
        <div>
          <div class="relative h-28 bg-gradient-to-br ${esc(ch.gradient)} p-3.5 flex flex-col justify-between">
            ${ch.logo ? `<img src="${esc(ch.logo)}" alt="" class="absolute inset-0 w-full h-full object-cover opacity-40" loading="lazy" onerror="this.remove()">` : ''}
            <div class="relative flex items-center justify-between">
              <span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-black/45 text-white border border-white/10">CH ${chNo(ch)}</span>
              ${liveTag(ch, false)}
            </div>
            <div class="relative flex items-end justify-between">
              <span class="text-2xl drop-shadow">${esc(ch.icon)}</span>
              <span class="text-[11px] font-medium px-2 py-0.5 rounded-md bg-black/40 text-slate-200 border border-white/10">${esc(ch.category)}</span>
            </div>
            ${progress != null ? `<div class="absolute inset-x-0 bottom-0 h-0.5 bg-black/40"><div class="h-full bg-brand-500" style="width:${progress.toFixed(1)}%"></div></div>` : ''}
          </div>
          <div class="p-3.5">
            <h3 class="font-bold text-sm sm:text-base text-white group-hover:text-brand-400 transition truncate">${esc(ch.name)}</h3>
            <p class="text-xs text-slate-400 mt-1 line-clamp-2"><strong class="text-slate-300">Şimdi:</strong> ${esc(nowLabel(ch))}</p>
          </div>
        </div>
        <div class="px-3.5 pb-3.5">
          <button type="button" class="w-full py-2 rounded-xl text-xs font-semibold transition ${
            isSelected ? 'bg-brand-600 text-white' : 'bg-surface-800 hover:bg-surface-700 text-slate-200 border border-surface-700'
          }">${isSelected ? (ch.media === 'radio' ? 'Şu An Dinleniyor' : 'Şu An İzleniyor') : ch.media === 'radio' ? 'Kanalı Dinle' : 'Kanalı İzle'}</button>
        </div>`;
      card.addEventListener('click', () => {
        selectChannel(ch.id);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      gridFrag.appendChild(card);
    });

    els.sidebarChannelList.appendChild(sideFrag);
    els.channelGrid.appendChild(gridFrag);
  }

  /* ------------------------------------------------------------------ */
  /* Oynatıcı                                                            */
  /* ------------------------------------------------------------------ */

  const player = XTV.createPlayer({
    els: { video: els.hlsVideoPlayer, iframe: els.embedIframePlayer, ytHost: els.ytPlayerHost },
    onStatus: handleStatus,
    onSlot: handleSlot,
    onBehind: handleBehind,
    onProgress: handleProgress,
    onDurationLearned: (channelId, itemId, seconds) => {
      const ch = store.getChannel(channelId);
      const item = ch && ch.items.find((i) => i.id === itemId);
      if (!item) return;
      const before = schedule.slotAt(ch);
      item.duration = seconds;
      schedule.rebase(ch, before);
      store.save('duration');
    }
  });

  // Radyo ekolayzer çubukları
  (function buildEq() {
    let html = '';
    for (let i = 0; i < 28; i++) {
      const d = (0.55 + Math.random() * 0.9).toFixed(2);
      const delay = (Math.random() * -1.2).toFixed(2);
      html += `<span style="animation-duration:${d}s;animation-delay:${delay}s"></span>`;
    }
    els.radioEq.innerHTML = html;
  })();

  function sourceBadge(type, ch) {
    const map = {
      hls: ['HLS Canlı Akış', 'bg-cyan-500/15 text-cyan-300 border-cyan-500/25'],
      video: ['Video Akışı', 'bg-sky-500/15 text-sky-300 border-sky-500/25'],
      audio: ['Ses Akışı', 'bg-amber-500/15 text-amber-300 border-amber-500/25'],
      youtube: ['YouTube', 'bg-red-500/15 text-red-300 border-red-500/25'],
      embed: ['Embed / Harici Yayın', 'bg-purple-500/15 text-purple-300 border-purple-500/25'],
      local: ['Yerel Dosya', 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25']
    };
    let [label, cls] = map[type] || ['Canlı Akış', 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'];
    if (overrideFor(ch)) label = `Test • ${label}`;
    else if (ch && ch.kind === 'playlist') label = `Yayın Akışı • ${label}`;
    els.activeSourceBadge.textContent = label;
    els.activeSourceBadge.className = `px-2.5 py-0.5 rounded-md text-xs font-semibold border ${cls}`;
  }

  /** Test kartı ekranını duruma göre doldurur */
  function renderCard(mode, info = {}) {
    const ch = getActiveChannel();
    if (!ch) {
      els.simBgGradient.className = 'absolute inset-0 bg-gradient-to-br from-slate-900 via-indigo-950/70 to-surface-950 transition-all duration-500';
      els.simChannelBadge.textContent = 'YAYIN YOK';
      els.simCenterIcon.textContent = '📺';
      els.simShowTitle.textContent = 'Henüz kanal eklenmedi';
      els.simShowDesc.textContent = 'Yönetim panelinden ilk kanalınızı oluşturun, video ve müziklerinizi ekleyin.';
      els.simModeText.textContent = 'Kurulum';
      els.simChannelName.textContent = store.getSettings().brandName;
      els.simSignalText.textContent = 'Sinyal Yok';
      return;
    }
    els.simBgGradient.className = `absolute inset-0 bg-gradient-to-br ${ch.gradient} transition-all duration-500`;
    els.simChannelBadge.textContent = `CH ${chNo(ch)} • ${ch.category.toLocaleUpperCase('tr-TR')}`;
    els.simChannelName.textContent = ch.name;
    els.simCenterIcon.textContent = ch.icon;
    els.quickTestFromPlayerBtn.classList.add('hidden');

    const set = (title, desc, modeText, signal, badge = 'CANLI AKIŞ', badgeClass = 'bg-brand-600') => {
      els.simShowTitle.textContent = title;
      els.simShowDesc.textContent = desc;
      els.simModeText.textContent = modeText;
      els.simSignalText.textContent = signal;
      els.simLiveText.textContent = badge;
      els.simLiveBadge.className = `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${badgeClass} text-white shadow`;
    };

    if (mode === 'loading') {
      set(state.slot ? state.slot.item.title || ch.name : ch.name, 'Kanal sinyali alınıyor, lütfen bekleyin…', 'Bağlanıyor', 'Bağlanıyor');
    } else if (mode === 'intermission') {
      const next = info.next;
      set('Birazdan', next ? `Sıradaki program: ${next.item.title} (${formatClock(next.start)})` : 'Sıradaki program hazırlanıyor.', 'Reklam Arası', 'Ara', 'ARA', 'bg-amber-600');
    } else if (mode === 'nosignal') {
      set('Yayın Hazırlanıyor', info.reason || 'Bu kanal için henüz yayın kaynağı yok.', 'Test Kartı', 'Sinyal Yok', 'TEST KARTI', 'bg-slate-600');
      els.quickTestFromPlayerBtn.classList.remove('hidden');
    } else if (mode === 'error') {
      set('Sinyal Yok', info.reason || 'Yayın kaynağına ulaşılamıyor.', 'Bağlantı Sorunu', 'Sinyal Yok', 'SİNYAL YOK', 'bg-slate-600');
      els.quickTestFromPlayerBtn.classList.remove('hidden');
    }
  }

  function updateRadio(ch, slot) {
    els.radioBg.className = `absolute inset-0 bg-gradient-to-br ${ch.gradient} transition-all duration-500`;
    els.radioIcon.textContent = ch.icon;
    els.radioChannel.textContent = `CH ${chNo(ch)} • ${ch.name}`;
    if (slot) {
      els.radioTitle.textContent = slot.item.title || 'Adsız parça';
      els.radioArtist.textContent = slot.item.artist || ch.description || ch.category;
    } else {
      els.radioTitle.textContent = overrideFor(ch) ? 'Test Yayını' : ch.name;
      els.radioArtist.textContent = ch.description || 'Canlı radyo yayını';
    }
  }

  function handleStatus(status, info) {
    state.status = status;
    state.statusInfo = info;
    const ch = getActiveChannel();
    if (!ch) return;
    const surface = player.state.surface;
    const isAudio = info.sourceType === 'audio' || ch.media === 'radio';
    const mediaActive = ['playing', 'buffering', 'paused', 'loading', 'blocked'].includes(status) && surface !== 'card';

    // Radyo ekranı (ses yayınlarında videonun üzerine)
    const showRadio = mediaActive && surface === 'media' && isAudio;
    els.radioScreen.classList.toggle('hidden', !showRadio);
    els.radioEq.classList.toggle('paused', status !== 'playing');
    els.radioDisc.classList.toggle('paused', status !== 'playing');

    // Test kartı
    const showCard = surface === 'card' || status === 'nosignal' || status === 'error' || status === 'intermission';
    els.simulatedScreen.classList.toggle('hidden', !showCard);
    if (showCard) renderCard(status === 'loading' ? 'loading' : status, info);

    els.bufferSpinner.classList.toggle('hidden', !(status === 'buffering' || (status === 'loading' && !showCard)));
    els.tapToPlay.classList.toggle('hidden', status !== 'blocked');
    els.tapToPlay.classList.toggle('flex', status === 'blocked');
    els.liveBug.classList.toggle('hidden', !(mediaActive && !showRadio));
    els.liveBug.classList.toggle('flex', mediaActive && !showRadio);

    // Kontroller
    const controllable = player.canControl;
    els.ctrlPlay.disabled = !controllable;
    els.ctrlPlay.classList.toggle('opacity-40', !controllable);
    els.ctrlPlayIcon.innerHTML = status === 'paused' ? '<path d="M8 5v14l11-7z"/>' : '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>';
    els.ctrlPip.classList.toggle('sm:block', surface === 'media' && !isAudio && document.pictureInPictureEnabled);

    sourceBadge(info.sourceType, ch);
    if (status === 'error') showBanner(`${ch.name}: ${info.reason}`, 'warn');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = status === 'paused' ? 'paused' : 'playing';
  }

  function handleSlot(slot, ch) {
    state.slot = slot;
    updateDetails(ch, slot);
    updateRadio(ch, slot);
    updateMediaSession(ch, slot);
    els.liveBugName.textContent = `CH ${chNo(ch)} • ${ch.name}`;
    // Kanal listelerindeki "Şimdi" bilgisini tazele
    renderChannelLists();
  }

  function handleBehind(behind) {
    els.ctrlLive.className = `ml-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
      behind ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-brand-600 text-white'
    }`;
    els.ctrlLiveText.textContent = behind ? 'CANLIYA DÖN' : 'CANLI';
    els.ctrlLiveDot.className = `w-1.5 h-1.5 rounded-full ${behind ? 'bg-slate-400' : 'bg-white live-dot'}`;
  }

  function handleProgress({ live, elapsed, duration }) {
    if (live) {
      els.ctrlProgressWrap.classList.add('hidden');
      els.nowProgress.style.width = '100%';
      return;
    }
    els.ctrlProgressWrap.classList.remove('hidden');
    const pct = duration ? Math.min(100, (elapsed / duration) * 100) : 0;
    els.ctrlProgress.style.width = `${pct}%`;
    els.nowProgress.style.width = `${pct}%`;
    els.osdProgress.style.width = `${pct}%`;
    els.ctrlElapsed.textContent = formatDuration(elapsed);
    els.ctrlRemaining.textContent = `-${formatDuration(Math.max(0, duration - elapsed))}`;
  }

  /* ------------------------------------------------------------------ */
  /* Kanal detayları                                                     */
  /* ------------------------------------------------------------------ */

  function updateDetails(ch, slot) {
    els.activeChNumber.textContent = `KANAL ${chNo(ch)}`;
    els.activeChCategory.textContent = ch.category;
    els.activeMediaBadge.textContent = ch.kind === 'live' ? (ch.media === 'radio' ? 'Canlı Radyo' : 'Canlı TV') : ch.media === 'radio' ? 'Radyo' : 'TV';
    els.activeChTitle.textContent = ch.name;
    els.activeChDesc.textContent = ch.description;
    els.activeChDesc.classList.toggle('hidden', !ch.description);
    updateFavButton(ch);

    const ov = overrideFor(ch);
    els.clearCustomStreamBtn.classList.toggle('hidden', !ov);

    if (ov || ch.kind === 'live') {
      els.nowSlotTime.textContent = '7/24';
      els.nowProgramName.textContent = ov ? 'Geçici Test Yayını' : `${ch.name} Canlı Yayın`;
      els.nowProgramDesc.textContent = ov ? ov : ch.description || 'Kesintisiz canlı yayın akışı.';
      els.nextSlotTime.textContent = '—';
      els.nextProgramName.textContent = 'Canlı yayın devam ediyor';
      els.nextProgramDesc.textContent = 'Bu kanalda sabit bir yayın akışı bulunmuyor.';
      els.ctrlNowText.textContent = `${ch.name} • Canlı`;
    } else if (slot) {
      const list = schedule.upcoming(ch, 2);
      const next = list[1];
      els.nowSlotTime.textContent = `${formatClock(slot.start)} - ${formatClock(slot.end)}`;
      els.nowProgramName.textContent = slot.item.title || 'Adsız içerik';
      els.nowProgramDesc.textContent = slot.item.artist || formatDuration(slot.item.duration);
      if (next) {
        els.nextSlotTime.textContent = `${formatClock(next.start)} - ${formatClock(next.end)}`;
        els.nextProgramName.textContent = next.item.title || 'Adsız içerik';
        els.nextProgramDesc.textContent = next.item.artist || formatDuration(next.item.duration);
      }
      els.ctrlNowText.textContent = `${slot.item.artist ? slot.item.artist + ' — ' : ''}${slot.item.title}`;
    } else {
      els.nowSlotTime.textContent = '--:--';
      els.nowProgramName.textContent = 'Yayın listesi boş';
      els.nowProgramDesc.textContent = 'Yönetim panelinden bu kanala video veya müzik ekleyin.';
      els.nextSlotTime.textContent = '--:--';
      els.nextProgramName.textContent = '—';
      els.nextProgramDesc.textContent = '—';
      els.nowProgress.style.width = '0%';
      els.ctrlNowText.textContent = ch.name;
    }

    if (ch.note) {
      els.testBroadcastBox.classList.remove('hidden');
      els.testBroadcastSource.textContent = ch.note.source ? `Kaynak: ${ch.note.source}` : '';
      els.testBroadcastTitle.textContent = ch.note.title;
      els.testBroadcastNote.textContent = ch.note.text;
    } else {
      els.testBroadcastBox.classList.add('hidden');
    }
  }

  function updateFavButton(ch) {
    const fav = store.isFavorite(ch.id);
    els.favIcon.setAttribute('fill', fav ? 'currentColor' : 'none');
    els.favBtn.classList.toggle('text-amber-300', fav);
    els.favBtn.classList.toggle('text-slate-200', !fav);
    els.favBtn.title = fav ? 'Favorilerden çıkar' : 'Favorilere ekle';
  }

  function updateViewerCount() {
    const ch = getActiveChannel();
    if (!ch) return;
    const jitter = Math.floor(Math.random() * 240) - 110;
    els.viewerCount.textContent = Math.max(0, ch.baseViewers + jitter).toLocaleString('tr-TR');
  }

  /* ------------------------------------------------------------------ */
  /* Kanal seçimi                                                        */
  /* ------------------------------------------------------------------ */

  function selectChannel(channelId, { osd = true, force = false } = {}) {
    const target = visibleChannels().find((c) => c.id === channelId);
    if (!target) return;
    if (state.activeChannelId && state.activeChannelId !== target.id) state.previousChannelId = state.activeChannelId;
    if (state.override && state.override.channelId !== target.id) state.override = null;
    state.activeChannelId = target.id;
    store.setPrefs({ lastChannelId: target.id });
    hideBanner();

    const slot = target.kind === 'playlist' && !overrideFor(target) ? schedule.slotAt(target) : null;
    state.slot = slot;
    updateDetails(target, slot);
    updateRadio(target, slot);
    updateViewerCount();
    renderChannelLists();
    player.tune(target, { override: overrideFor(target), force });
    if (osd) showOsd(target);

    if (location.hash !== `#ch=${target.id}` && !location.hash.startsWith('#admin')) {
      history.replaceState(null, '', `#ch=${encodeURIComponent(target.id)}`);
    }
  }

  function stepChannel(delta) {
    const list = visibleChannels();
    if (!list.length) return;
    const idx = list.findIndex((c) => c.id === state.activeChannelId);
    const nextIdx = (idx + delta + list.length) % list.length;
    selectChannel(list[nextIdx].id);
  }

  function showOsd(ch) {
    ch = ch || getActiveChannel();
    if (!ch) return;
    els.osdNumber.textContent = chNo(ch);
    els.osdName.textContent = ch.name;
    els.osdNow.textContent = nowLabel(ch);
    const p = progressOf(ch);
    els.osdProgress.parentElement.classList.toggle('hidden', p == null);
    if (p != null) els.osdProgress.style.width = `${p}%`;
    els.osdBox.classList.remove('hidden', 'osd-in');
    void els.osdBox.offsetWidth;
    els.osdBox.classList.add('osd-in');
    clearTimeout(state.osdTimer);
    state.osdTimer = setTimeout(() => els.osdBox.classList.add('hidden'), (store.getSettings().osdSeconds || 4) * 1000);
  }

  /** TV kumandası gibi çok haneli kanal numarası girişi */
  function pushDigit(d) {
    state.numberBuffer = (state.numberBuffer + d).slice(-3);
    els.numberEntryText.textContent = state.numberBuffer.padEnd(2, '-');
    els.numberEntry.classList.remove('hidden');
    els.osdBox.classList.add('hidden');
    clearTimeout(state.numberTimer);
    const commit = () => {
      const n = parseInt(state.numberBuffer, 10);
      state.numberBuffer = '';
      els.numberEntry.classList.add('hidden');
      const ch = visibleChannels().find((c) => c.number === n);
      if (ch) selectChannel(ch.id);
      else ui.toast(`Kanal ${n} bulunamadı`, 'warn', 1800);
    };
    const maxNo = Math.max(0, ...visibleChannels().map((c) => c.number));
    // Daha fazla hane gerekmiyorsa hemen geç
    if (parseInt(state.numberBuffer + '0', 10) > maxNo || state.numberBuffer.length >= 3) state.numberTimer = setTimeout(commit, 350);
    else state.numberTimer = setTimeout(commit, 1400);
  }

  /* ------------------------------------------------------------------ */
  /* Ses, tam ekran, PiP, kontrol çubuğu                                 */
  /* ------------------------------------------------------------------ */

  function applyVolumeUi() {
    const muted = player.isMuted;
    const vol = player.state.volume;
    els.ctrlVolume.value = muted ? 0 : vol;
    els.ctrlMuteIcon.innerHTML =
      muted || vol === 0
        ? '<path d="M16.5 12A4.5 4.5 0 0014 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>'
        : '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0014 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
    store.setPrefs({ muted, volume: vol });
  }

  function toggleMute() {
    player.setMuted(!player.isMuted);
    if (!player.isMuted && state.status === 'blocked') player.resume();
    applyVolumeUi();
    ui.toast(player.isMuted ? 'Ses kapatıldı' : 'Ses açıldı', 'info', 1200);
  }

  function changeVolume(delta) {
    player.setVolume(player.state.volume + delta);
    applyVolumeUi();
  }

  function toggleFullscreen() {
    const stage = els.playerStage;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
    else if (els.hlsVideoPlayer.webkitEnterFullscreen) els.hlsVideoPlayer.webkitEnterFullscreen();
  }

  async function togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await els.hlsVideoPlayer.requestPictureInPicture();
    } catch (_) {
      ui.toast('Resim içinde resim bu yayında kullanılamıyor', 'warn');
    }
  }

  function wakeChrome() {
    els.playerStage.classList.remove('chrome-hidden');
    clearTimeout(state.chromeTimer);
    state.chromeTimer = setTimeout(() => {
      if (!els.sleepMenu.classList.contains('hidden')) return;
      if (state.status === 'playing') els.playerStage.classList.add('chrome-hidden');
    }, 3200);
  }

  /* ------------------------------------------------------------------ */
  /* Uyku zamanlayıcısı                                                  */
  /* ------------------------------------------------------------------ */

  function renderSleepMenu() {
    const options = [15, 30, 45, 60, 90, 120];
    const remaining = state.sleepEndsAt ? Math.ceil((state.sleepEndsAt - Date.now()) / 60000) : 0;
    els.sleepMenu.innerHTML =
      `<p class="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">Uyku zamanlayıcısı</p>` +
      options.map((m) => `<button type="button" data-sleep="${m}" class="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-800 text-slate-200">${m} dakika</button>`).join('') +
      (state.sleepEndsAt ? `<button type="button" data-sleep="0" class="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-800 text-rose-300">Kapat (${remaining} dk kaldı)</button>` : '');
  }

  function setSleep(minutes) {
    clearTimeout(state.sleepTimer);
    state.sleepEndsAt = minutes ? Date.now() + minutes * 60000 : 0;
    els.ctrlSleepBadge.classList.toggle('hidden', !minutes);
    els.ctrlSleepBadge.textContent = String(minutes);
    if (minutes) {
      state.sleepTimer = setTimeout(() => {
        state.sleepEndsAt = 0;
        els.ctrlSleepBadge.classList.add('hidden');
        player.stop();
        renderCard('nosignal', { reason: 'Uyku zamanlayıcısı yayını durdurdu. Devam etmek için bir kanal seçin.' });
        els.simulatedScreen.classList.remove('hidden');
        els.radioScreen.classList.add('hidden');
        ui.toast('Uyku zamanlayıcısı: yayın durduruldu', 'info');
      }, minutes * 60000);
      ui.toast(`Yayın ${minutes} dakika sonra kapanacak`, 'success');
    } else {
      ui.toast('Uyku zamanlayıcısı kapatıldı', 'info');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Media Session (kilit ekranı / kulaklık tuşları)                     */
  /* ------------------------------------------------------------------ */

  function updateMediaSession(ch, slot) {
    if (!('mediaSession' in navigator)) return;
    const brand = `${store.getSettings().brandName} ${store.getSettings().brandAccent}`;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: slot ? slot.item.title || ch.name : ch.name,
        artist: slot ? slot.item.artist || ch.name : `${brand} • Canlı`,
        album: `CH ${chNo(ch)} • ${ch.name}`,
        artwork: [
          { src: ch.logo || 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: ch.logo || 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }
        ]
      });
    } catch (_) { /* yoksay */ }
  }

  if ('mediaSession' in navigator) {
    const set = (action, fn) => {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch (_) { /* desteklenmiyor */ }
    };
    set('nexttrack', () => stepChannel(1));
    set('previoustrack', () => stepChannel(-1));
    set('play', () => player.resume());
    set('pause', () => player.togglePause());
  }

  /* ------------------------------------------------------------------ */
  /* Yayın akışı modalı                                                  */
  /* ------------------------------------------------------------------ */

  function populateScheduleSelect(selectedId) {
    const opts = [`<option value="__all">Tüm kanallar</option>`].concat(
      visibleChannels().map((c) => `<option value="${esc(c.id)}"${c.id === selectedId ? ' selected' : ''}>CH ${chNo(c)} — ${esc(c.name)}</option>`)
    );
    els.scheduleChannelSelect.innerHTML = opts.join('');
    if (!selectedId) els.scheduleChannelSelect.value = '__all';
  }

  function scheduleTargets() {
    const v = els.scheduleChannelSelect.value;
    return v === '__all' ? visibleChannels() : visibleChannels().filter((c) => c.id === v);
  }

  function renderSchedule() {
    const hours = Number(els.scheduleHours.value) || 24;
    const targets = scheduleTargets();
    const multi = targets.length > 1;
    const now = Date.now();
    const rows = io.scheduleRows(targets, hours);
    if (!rows.length) {
      els.scheduleList.innerHTML = '<p class="py-8 text-center text-sm text-slate-400">Gösterilecek yayın akışı yok.</p>';
      return;
    }
    let lastDay = '';
    let lastCh = '';
    const html = rows.slice(0, 1500).map((r) => {
      let head = '';
      if (multi && r.ch.id !== lastCh) {
        lastCh = r.ch.id;
        lastDay = '';
        head += `<div class="pt-3 pb-1 flex items-center gap-2 sticky top-0 bg-surface-900 z-10">${logoHtml(r.ch, 'w-7 h-7 text-sm')}<span class="text-sm font-bold text-white">CH ${chNo(r.ch)} • ${esc(r.ch.name)}</span></div>`;
      }
      const day = r.start.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (!r.live && day !== lastDay) {
        lastDay = day;
        head += `<p class="pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">${esc(day)}</p>`;
      }
      const isNow = r.start.getTime() <= now && r.end.getTime() > now;
      return `${head}
        <div class="flex items-center gap-3 px-3 py-2 rounded-xl border ${isNow ? 'bg-brand-600/10 border-brand-500/40' : 'bg-surface-850/60 border-surface-700/60'}">
          <span class="font-mono text-xs ${isNow ? 'text-brand-400' : 'text-slate-400'} w-24 shrink-0">${r.live ? '7/24' : `${formatClock(r.start)} - ${formatClock(r.end)}`}</span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-white truncate">${esc(r.title)}</p>
            ${r.desc ? `<p class="text-xs text-slate-400 truncate">${esc(r.desc)}</p>` : ''}
          </div>
          ${isNow ? '<span class="text-[10px] font-bold text-white bg-brand-600 px-2 py-0.5 rounded-full shrink-0">ŞİMDİ</span>' : `<span class="text-[11px] text-slate-500 shrink-0">${r.live ? '' : formatDuration((r.end - r.start) / 1000)}</span>`}
        </div>`;
    });
    els.scheduleList.innerHTML = html.join('');
  }

  function openSchedule(channelId) {
    populateScheduleSelect(channelId === undefined ? state.activeChannelId : channelId);
    renderSchedule();
    ui.openModal('scheduleModal');
  }

  /* ------------------------------------------------------------------ */
  /* Yayın testi modalı                                                  */
  /* ------------------------------------------------------------------ */

  function updateStreamHint() {
    const ch = store.getChannel(els.streamTargetChannel.value);
    const t = XTV.detectType(els.streamUrlInput.value, ch ? ch.media : 'tv');
    els.streamTypeHint.textContent = els.streamUrlInput.value.trim() ? `Algılanan tür: ${XTV.TYPE_LABELS[t]}` : 'Algılanan tür: —';
    els.streamTypeHint.className = `mt-1.5 text-[11px] ${t === 'invalid' && els.streamUrlInput.value.trim() ? 'text-rose-400' : 'text-slate-400'}`;
  }

  function openStreamModal() {
    els.streamTargetChannel.innerHTML = visibleChannels()
      .map((c) => `<option value="${esc(c.id)}"${c.id === state.activeChannelId ? ' selected' : ''}>CH ${chNo(c)} — ${esc(c.name)}</option>`)
      .join('');
    const active = getActiveChannel();
    els.streamUrlInput.value = overrideFor(active) || (active && active.kind === 'live' ? active.liveUrl : '');
    els.streamSaveToggle.checked = false;
    updateStreamHint();
    ui.openModal('streamModal');
    els.streamUrlInput.focus();
  }

  /* ------------------------------------------------------------------ */
  /* Olaylar                                                             */
  /* ------------------------------------------------------------------ */

  function isTypingTarget() {
    const a = document.activeElement;
    if (!a) return false;
    const tag = a.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || a.isContentEditable;
  }

  function bindEvents() {
    els.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderChannelLists();
    });

    els.prevChannelBtn.addEventListener('click', () => stepChannel(-1));
    els.nextChannelBtn.addEventListener('click', () => stepChannel(1));
    els.ctrlPrev.addEventListener('click', () => stepChannel(-1));
    els.ctrlNext.addEventListener('click', () => stepChannel(1));

    els.logoHomeBtn.addEventListener('click', () => {
      state.selectedCategory = TAB_ALL;
      state.searchQuery = '';
      els.searchInput.value = '';
      renderCategoryTabs();
      const s = store.getSettings();
      const first = visibleChannels().find((c) => c.id === s.defaultChannelId) || visibleChannels()[0];
      if (first) selectChannel(first.id);
    });

    els.clearCustomStreamBtn.addEventListener('click', () => {
      const ch = getActiveChannel();
      state.override = null;
      selectChannel(ch.id, { force: true });
      ui.toast(`${ch.name} normal yayın akışına döndü`, 'info');
    });

    els.openStreamModalBtn.addEventListener('click', openStreamModal);
    els.quickTestFromPlayerBtn.addEventListener('click', () => XTV.admin && XTV.admin.open(state.activeChannelId));
    els.closeStreamModalBtn.addEventListener('click', () => ui.closeModal('streamModal'));
    els.cancelStreamModalBtn.addEventListener('click', () => ui.closeModal('streamModal'));
    els.closeBannerBtn.addEventListener('click', hideBanner);
    els.streamUrlInput.addEventListener('input', updateStreamHint);
    els.streamTargetChannel.addEventListener('change', updateStreamHint);

    document.querySelectorAll('.sample-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        els.streamUrlInput.value = btn.getAttribute('data-sample-url') || '';
        updateStreamHint();
      });
    });

    els.customStreamForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const target = store.getChannel(els.streamTargetChannel.value);
      const rawVal = XTV.extractUrl(els.streamUrlInput.value);
      if (!target) return;
      if (!rawVal) {
        state.override = null;
        ui.closeModal('streamModal');
        selectChannel(target.id, { force: true });
        return;
      }
      if (XTV.detectType(rawVal, target.media) === 'invalid') {
        ui.toast('Geçerli bir .m3u8 / MP4 / MP3 adresi, embed linki veya <iframe> kodu giriniz.', 'warn');
        return;
      }
      if (els.streamSaveToggle.checked) {
        if (!(await ui.requirePin())) return;
        store.updateChannel(target.id, { kind: 'live', liveUrl: rawVal });
        state.override = null;
        ui.toast(`${target.name} artık bu adresi canlı yayınlıyor`, 'success');
      } else {
        state.override = { channelId: target.id, url: rawVal };
        ui.toast(`${target.name} üzerinde geçici test yayını başladı`, 'success');
      }
      ui.closeModal('streamModal');
      selectChannel(target.id, { force: true });
    });

    // Oynatıcı kontrolleri
    els.tapToPlay.addEventListener('click', () => {
      if (store.getSettings().startMuted === false && player.isMuted) {
        player.setMuted(false);
        applyVolumeUi();
      }
      player.resume();
      els.tapToPlay.classList.add('hidden');
      els.tapToPlay.classList.remove('flex');
    });
    els.ctrlPlay.addEventListener('click', () => player.togglePause());
    els.ctrlMute.addEventListener('click', toggleMute);
    els.ctrlVolume.addEventListener('input', (e) => {
      player.setVolume(Number(e.target.value));
      player.setMuted(Number(e.target.value) === 0);
      applyVolumeUi();
    });
    els.ctrlLive.addEventListener('click', () => player.goLive());
    els.ctrlFullscreen.addEventListener('click', toggleFullscreen);
    els.ctrlPip.addEventListener('click', togglePip);
    els.ctrlGuide.addEventListener('click', () => openSchedule());
    els.openScheduleBtn.addEventListener('click', () => openSchedule());
    els.gridScheduleBtn.addEventListener('click', () => openSchedule(null));
    els.openShortcutsBtn.addEventListener('click', () => ui.openModal('shortcutsModal'));

    els.ctrlSleep.addEventListener('click', (e) => {
      e.stopPropagation();
      renderSleepMenu();
      els.sleepMenu.classList.toggle('hidden');
    });
    els.sleepMenu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sleep]');
      if (!b) return;
      setSleep(Number(b.dataset.sleep));
      els.sleepMenu.classList.add('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#sleepMenu') && !e.target.closest('#ctrlSleep')) els.sleepMenu.classList.add('hidden');
    });

    els.playerStage.addEventListener('mousemove', wakeChrome);
    els.playerStage.addEventListener('touchstart', wakeChrome, { passive: true });
    els.playerStage.addEventListener('mouseleave', () => {
      if (state.status === 'playing') els.playerStage.classList.add('chrome-hidden');
    });
    // Video yüzeyine çift tıklama → tam ekran
    els.playerStage.addEventListener('dblclick', (e) => {
      if (e.target.closest('#controlBar')) return;
      toggleFullscreen();
    });

    els.favBtn.addEventListener('click', toggleFav);
    els.shareBtn.addEventListener('click', shareChannel);

    // Yayın akışı modalı
    els.scheduleChannelSelect.addEventListener('change', renderSchedule);
    els.scheduleHours.addEventListener('change', renderSchedule);
    els.schedDownloadCsv.addEventListener('click', () => {
      const hours = Number(els.scheduleHours.value) || 24;
      io.download(`yayin-akisi-${io.stamp()}.csv`, io.exportScheduleCSV(scheduleTargets(), hours), 'text/csv');
      ui.toast('Yayın akışı indirildi (CSV)', 'success');
    });
    els.schedDownloadXml.addEventListener('click', () => {
      const hours = Number(els.scheduleHours.value) || 24;
      io.download(`extra-tv-epg.xml`, io.exportXMLTV(scheduleTargets(), hours), 'application/xml');
      ui.toast('EPG (XMLTV) indirildi', 'success');
    });
    els.schedDownloadM3u.addEventListener('click', () => {
      const { text, skippedLocal } = io.exportM3U(scheduleTargets(), 'all');
      io.download(`canli-yayin-listesi-${io.stamp()}.m3u`, text, 'audio/x-mpegurl');
      ui.toast(skippedLocal ? `M3U indirildi (${skippedLocal} yerel dosya listeye eklenmedi)` : 'Canlı yayın listesi (M3U) indirildi', 'success');
    });

    // Klavye kısayolları
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const top = ui.topModal();
        if (top && top !== 'pinModal' && top !== 'confirmModal') {
          ui.closeModal(top);
          return;
        }
        if (!top && XTV.admin && XTV.admin.isOpen()) {
          XTV.admin.close();
          return;
        }
      }
      if (isTypingTarget() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (ui.topModal() || (XTV.admin && XTV.admin.isOpen())) return;

      const k = e.key;
      if (k === 'ArrowUp' || k === 'PageUp' || k === 'ChannelUp') {
        e.preventDefault();
        stepChannel(-1);
      } else if (k === 'ArrowDown' || k === 'PageDown' || k === 'ChannelDown') {
        e.preventDefault();
        stepChannel(1);
      } else if (/^[0-9]$/.test(k)) {
        e.preventDefault();
        pushDigit(k);
      } else if (k === 'Backspace' && state.previousChannelId) {
        e.preventDefault();
        selectChannel(state.previousChannelId);
      } else if (k === ' ' || k.toLowerCase() === 'k') {
        e.preventDefault();
        player.togglePause();
      } else if (k.toLowerCase() === 'm') {
        toggleMute();
      } else if (k.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (k.toLowerCase() === 'l') {
        player.goLive();
      } else if (k.toLowerCase() === 'i') {
        showOsd();
      } else if (k.toLowerCase() === 'g') {
        openSchedule();
      } else if (k.toLowerCase() === 's') {
        toggleFav();
      } else if (k.toLowerCase() === 'a') {
        XTV.admin && XTV.admin.open();
      } else if (k === '?') {
        ui.openModal('shortcutsModal');
      } else if (k === 'ArrowRight') {
        e.preventDefault();
        changeVolume(0.1);
      } else if (k === 'ArrowLeft') {
        e.preventDefault();
        changeVolume(-0.1);
      }
      wakeChrome();
    });

    // Veri değişiklikleri (yönetim paneli, başka sekme, içe aktarma)
    window.addEventListener('xtv:change', (e) => {
      const reason = e.detail && e.detail.reason;
      if (reason === 'duration') {
        const ch = getActiveChannel();
        if (ch) player.refresh(ch);
        return;
      }
      refreshAll();
    });
    window.addEventListener('xtv:error', (e) => showBanner(e.detail, 'error'));

    window.addEventListener('hashchange', handleHash);
    window.addEventListener('online', () => els.offlineBadge.classList.add('hidden'));
    window.addEventListener('offline', () => els.offlineBadge.classList.remove('hidden'));
  }

  function toggleFav() {
    const ch = getActiveChannel();
    if (!ch) return;
    const added = store.toggleFavorite(ch.id);
    updateFavButton(ch);
    renderCategoryTabs();
    renderChannelLists();
    ui.toast(added ? `${ch.name} favorilere eklendi` : `${ch.name} favorilerden çıkarıldı`, added ? 'success' : 'info', 1800);
  }

  async function shareChannel() {
    const ch = getActiveChannel();
    if (!ch) return;
    const url = `${location.origin}${location.pathname}#ch=${encodeURIComponent(ch.id)}`;
    const title = `${ch.name} — Canlı`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text: `${ch.name} şu an yayında: ${nowLabel(ch)}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      ui.toast('Kanal bağlantısı panoya kopyalandı', 'success');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      ui.toast(url, 'info', 6000);
    }
  }

  /** Veri değiştiğinde tüm arayüzü yeniden çizer, oynatmayı mümkünse kesmeden sürdürür */
  function refreshAll() {
    applyBranding();
    renderCategoryTabs();
    const ch = getActiveChannel();
    if (!ch) {
      player.stop();
      state.activeChannelId = '';
      renderChannelLists();
      els.simulatedScreen.classList.remove('hidden');
      els.radioScreen.classList.add('hidden');
      renderCard('nosignal');
      return;
    }
    if (ch.id !== state.activeChannelId) {
      selectChannel(ch.id, { osd: false });
      return;
    }
    const slot = ch.kind === 'playlist' && !overrideFor(ch) ? schedule.slotAt(ch) : null;
    updateDetails(ch, slot);
    updateRadio(ch, slot);
    renderChannelLists();
    player.refresh(ch);
    // Kaynak türü değiştiyse (ör. canlı ↔ liste) yeniden ayarla
    player.tune(ch, { override: overrideFor(ch) });
  }

  function handleHash() {
    const h = decodeURIComponent(location.hash || '');
    if (h.startsWith('#admin')) {
      XTV.admin && XTV.admin.open();
      return;
    }
    const m = h.match(/^#ch=(.+)$/);
    if (m && m[1] !== state.activeChannelId) {
      const byId = visibleChannels().find((c) => c.id === m[1]);
      const byNo = visibleChannels().find((c) => String(c.number) === m[1]);
      const target = byId || byNo;
      if (target) selectChannel(target.id);
    }
  }

  function startClock() {
    const update = () => (els.simClock.textContent = new Date().toLocaleTimeString('tr-TR', { hour12: false }));
    update();
    setInterval(update, 1000);
  }

  /* ------------------------------------------------------------------ */
  /* Başlatma                                                            */
  /* ------------------------------------------------------------------ */

  function init() {
    const prefs = store.getPrefs();
    const settings = store.getSettings();
    player.setVolume(prefs.volume == null ? 1 : prefs.volume);
    player.setMuted(settings.startMuted || prefs.muted);
    applyVolumeUi();

    applyBranding();
    renderCategoryTabs();
    bindEvents();
    startClock();
    if (!navigator.onLine) els.offlineBadge.classList.remove('hidden');

    // Başlangıç kanalı: bağlantıdaki #ch= > son izlenen > varsayılan > ilk
    const list = visibleChannels();
    const hash = decodeURIComponent(location.hash || '').match(/^#ch=(.+)$/);
    const pick =
      (hash && (list.find((c) => c.id === hash[1]) || list.find((c) => String(c.number) === hash[1]))) ||
      list.find((c) => c.id === prefs.lastChannelId) ||
      list.find((c) => c.id === settings.defaultChannelId) ||
      list[0];

    if (pick) selectChannel(pick.id);
    else refreshAll();

    setInterval(updateViewerCount, 4500);
    // Kenar çubuğundaki ilerleme çubukları ve "Şimdi" bilgileri
    state.listTimer = setInterval(renderChannelLists, 15000);
    if (location.hash.startsWith('#admin')) setTimeout(() => XTV.admin && XTV.admin.open(), 0);
    wakeChrome();
  }

  XTV.app = { selectChannel, getActiveChannel, openSchedule, refreshAll, showBanner, player, stepChannel };

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init);
  else init();
})();
