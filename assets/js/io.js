/**
 * Extra TV — Dışa / İçe Aktarma
 * JSON yedek, M3U / M3U8 çalma listesi, XMLTV yayın rehberi (EPG) ve CSV yayın akışı.
 */
(function () {
  'use strict';
  const XTV = (window.XTV = window.XTV || {});
  const { store, schedule } = XTV;

  function download(filename, content, mime = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const stamp = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  };

  const attr = (v) => String(v == null ? '' : v).replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
  const line = (v) => String(v == null ? '' : v).replace(/[\r\n,]+/g, ' ').trim();

  /** Sayfanın adresine göre göreli URL'leri mutlak yapar (harici oynatıcılarda çalışsın) */
  function absolute(url) {
    try {
      return new URL(url, location.href).href;
    } catch (_) {
      return url;
    }
  }

  /* ------------------------------------------------------------------ */
  /* JSON                                                                */
  /* ------------------------------------------------------------------ */

  function exportJSON(channels) {
    const data = store.getData();
    const payload = {
      app: 'extra-tv',
      exportedAt: new Date().toISOString(),
      version: data.version,
      settings: Object.assign({}, data.settings, { adminPinHash: '' }),
      channels: channels || data.channels
    };
    return JSON.stringify(payload, null, 2);
  }

  /** @returns normalize edilmiş veri ya da hata fırlatır */
  function parseJSON(text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (_) {
      throw new Error('Dosya geçerli bir JSON değil.');
    }
    if (Array.isArray(raw)) raw = { channels: raw };
    if (!raw || !Array.isArray(raw.channels)) throw new Error('JSON içinde "channels" listesi bulunamadı.');
    return store.normalizeData(raw);
  }

  /* ------------------------------------------------------------------ */
  /* M3U                                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * @param {Array} channels
   * @param {'all'|'live'} scope  live: yalnızca canlı yayın kanalları (IPTV uyumlu)
   */
  function exportM3U(channels, scope = 'all') {
    const out = ['#EXTM3U x-tvg-url="extra-tv-epg.xml"'];
    let skippedLocal = 0;
    channels.forEach((ch) => {
      const group = attr(ch.category);
      const logo = ch.logo ? ` tvg-logo="${attr(absolute(ch.logo))}"` : '';
      const radio = ch.media === 'radio' ? ' radio="true"' : '';
      if (ch.kind === 'live') {
        if (!ch.liveUrl || ch.liveUrl.startsWith('local:')) return;
        out.push(`#EXTINF:-1 tvg-id="${attr(ch.id)}" tvg-name="${attr(ch.name)}" tvg-chno="${ch.number}" group-title="${group}"${logo}${radio},${line(ch.name)}`);
        out.push(absolute(ch.liveUrl));
        return;
      }
      if (scope === 'live') return;
      ch.items.forEach((it) => {
        if (it.url.startsWith('local:')) {
          skippedLocal++;
          return;
        }
        const title = it.artist ? `${it.artist} - ${it.title}` : it.title || it.url;
        out.push(`#EXTINF:${Math.round(it.duration) || -1} tvg-id="${attr(ch.id)}" tvg-name="${attr(ch.name)}" tvg-chno="${ch.number}" group-title="${attr(ch.name)}" xtv-category="${group}" xtv-media="${ch.media}"${logo},${line(title)}`);
        out.push(absolute(it.url));
      });
    });
    return { text: out.join('\n') + '\n', skippedLocal };
  }

  function parseAttrs(str) {
    const attrs = {};
    str.replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => {
      attrs[k.toLowerCase()] = v;
      return '';
    });
    return attrs;
  }

  /** M3U metnini {duration, title, attrs, url} listesine çevirir */
  function parseM3UEntries(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
    const entries = [];
    let pending = null;
    lines.forEach((l) => {
      if (!l) return;
      if (l.startsWith('#EXTINF')) {
        const m = l.match(/^#EXTINF:\s*(-?[\d.]+)\s*(.*)$/i);
        if (!m) return;
        const rest = m[2];
        // Başlık, tırnak dışındaki ilk virgülden sonra gelir
        let inQuote = false;
        let commaAt = -1;
        for (let i = 0; i < rest.length; i++) {
          if (rest[i] === '"') inQuote = !inQuote;
          else if (rest[i] === ',' && !inQuote) {
            commaAt = i;
            break;
          }
        }
        const attrPart = commaAt >= 0 ? rest.slice(0, commaAt) : rest;
        const title = commaAt >= 0 ? rest.slice(commaAt + 1).trim() : '';
        pending = { duration: Number(m[1]), title, attrs: parseAttrs(attrPart) };
      } else if (!l.startsWith('#')) {
        const e = pending || { duration: -1, title: '', attrs: {} };
        e.url = l;
        entries.push(e);
        pending = null;
      }
    });
    return entries;
  }

  /**
   * M3U'dan kanal listesi oluşturur:
   *  - Süresi -1 olan girişler → ayrı "Canlı Yayın" kanalı
   *  - Süresi bilinen girişler → group-title (yoksa dosya adı) ile oynatma listesi kanalı
   */
  function channelsFromM3U(text, fallbackName = 'İçe Aktarılan Liste') {
    const entries = parseM3UEntries(text);
    if (!entries.length) throw new Error('M3U dosyasında oynatılabilir bağlantı bulunamadı.');
    const channels = [];
    const playlistMap = new Map();

    entries.forEach((e) => {
      const a = e.attrs;
      const isRadio = a.radio === 'true' || a['xtv-media'] === 'radio' || XTV.detectType(e.url) === 'audio';
      if (!(e.duration > 0)) {
        channels.push({
          name: a['tvg-name'] || e.title || `Canlı ${channels.length + 1}`,
          category: a['group-title'] || 'Canlı Yayın',
          kind: 'live',
          media: isRadio ? 'radio' : 'tv',
          icon: isRadio ? '📻' : '📡',
          logo: a['tvg-logo'] || '',
          liveUrl: e.url,
          number: parseInt(a['tvg-chno'], 10) || 0,
          description: 'İçe aktarılan canlı yayın.'
        });
        return;
      }
      const groupName = a['group-title'] || fallbackName;
      if (!playlistMap.has(groupName)) {
        const ch = {
          name: groupName,
          category: a['xtv-category'] || 'Genel',
          kind: 'playlist',
          media: isRadio ? 'radio' : 'tv',
          icon: isRadio ? '🎧' : '📺',
          logo: a['tvg-logo'] || '',
          number: parseInt(a['tvg-chno'], 10) || 0,
          description: 'İçe aktarılan oynatma listesi.',
          items: []
        };
        playlistMap.set(groupName, ch);
        channels.push(ch);
      }
      let title = e.title || e.url.split('/').pop();
      let artist = '';
      const dash = title.indexOf(' - ');
      if (dash > 0) {
        artist = title.slice(0, dash);
        title = title.slice(dash + 3);
      }
      playlistMap.get(groupName).items.push({ title, artist, url: e.url, duration: e.duration });
    });
    return channels;
  }

  /** Bir kanal için M3U'dan yalnızca içerik (item) listesi çıkarır */
  function itemsFromM3U(text) {
    return parseM3UEntries(text).map((e) => {
      let title = e.title || e.url.split('/').pop();
      let artist = '';
      const dash = title.indexOf(' - ');
      if (dash > 0) {
        artist = title.slice(0, dash);
        title = title.slice(dash + 3);
      }
      return { title, artist, url: e.url, duration: e.duration > 0 ? e.duration : 0 };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Yayın akışı: CSV & XMLTV                                            */
  /* ------------------------------------------------------------------ */

  function scheduleRows(channels, hours = 24) {
    const now = Date.now();
    const until = now + hours * 3600 * 1000;
    const rows = [];
    channels.forEach((ch) => {
      if (ch.kind === 'live') {
        rows.push({ ch, start: new Date(now), end: new Date(until), title: `${ch.name} — Canlı Yayın`, desc: ch.description, live: true });
        return;
      }
      schedule.upcoming(ch, 2000, until, now).forEach((s) => {
        rows.push({ ch, start: s.start, end: s.end, title: s.item.title || 'Adsız içerik', desc: s.item.artist || '', live: false, item: s.item });
      });
    });
    return rows;
  }

  function exportScheduleCSV(channels, hours = 24) {
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const fmt = (d) => d.toLocaleString('tr-TR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const head = ['Kanal No', 'Kanal', 'Kategori', 'Tür', 'Başlangıç', 'Bitiş', 'Süre', 'Program', 'Açıklama / Sanatçı', 'Kaynak'];
    const body = scheduleRows(channels, hours).map((r) =>
      [
        r.ch.number,
        r.ch.name,
        r.ch.category,
        r.live ? 'Canlı' : r.ch.media === 'radio' ? 'Radyo' : 'TV',
        fmt(r.start),
        fmt(r.end),
        r.live ? '7/24' : XTV.formatDuration((r.end - r.start) / 1000),
        r.title,
        r.desc,
        r.live ? r.ch.liveUrl : r.item.url.startsWith('local:') ? 'Yerel dosya' : r.item.url
      ].map(q).join(';')
    );
    // Excel'in Türkçe karakterleri doğru açması için BOM eklenir
    return '\ufeff' + [head.map(q).join(';')].concat(body).join('\r\n');
  }

  function exportXMLTV(channels, hours = 24) {
    const x = (v) => XTV.esc(v);
    const t = (d) => {
      const p = (n) => String(n).padStart(2, '0');
      const off = -d.getTimezoneOffset();
      const sign = off >= 0 ? '+' : '-';
      return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())} ${sign}${p(Math.floor(Math.abs(off) / 60))}${p(Math.abs(off) % 60)}`;
    };
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE tv SYSTEM "xmltv.dtd">', '<tv generator-info-name="Extra TV">'];
    channels.forEach((ch) => {
      out.push(`  <channel id="${x(ch.id)}"><display-name lang="tr">${x(ch.name)}</display-name><display-name>${ch.number}</display-name>${ch.logo ? `<icon src="${x(absolute(ch.logo))}"/>` : ''}</channel>`);
    });
    scheduleRows(channels, hours).forEach((r) => {
      out.push(`  <programme start="${t(r.start)}" stop="${t(r.end)}" channel="${x(r.ch.id)}"><title lang="tr">${x(r.title)}</title>${r.desc ? `<desc lang="tr">${x(r.desc)}</desc>` : ''}<category lang="tr">${x(r.ch.category)}</category></programme>`);
    });
    out.push('</tv>');
    return out.join('\n');
  }

  XTV.io = {
    download,
    stamp,
    exportJSON,
    parseJSON,
    exportM3U,
    parseM3UEntries,
    channelsFromM3U,
    itemsFromM3U,
    scheduleRows,
    exportScheduleCSV,
    exportXMLTV
  };
})();
