/**
 * Extra TV — Canlı Yayın Akışı Motoru
 *
 * Her oynatma listesi kanalı, sabit bir başlangıç anından (epoch) itibaren sürekli dönen
 * bir yayın kuşağı gibi davranır. Şu anki zaman → hangi içerik, kaçıncı saniyede?
 * Böylece kanalı açan herkes (ve her cihaz) aynı anda aynı sahneyi görür: tıpkı TV/Radyo gibi.
 */
(function () {
  'use strict';
  const XTV = (window.XTV = window.XTV || {});

  /** Deterministik sözde-rastgele üreteç (mulberry32) */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /** Oynatılabilir (süresi bilinen) içerikler */
  function playableItems(channel) {
    return (channel.items || []).filter((it) => it.url && it.duration > 0);
  }

  /** Bir döngü (cycle) için içerik sırası; karışık modda her döngü farklı ama herkes için aynı */
  function orderFor(channel, items, cycle) {
    const idx = items.map((_, i) => i);
    if (channel.order !== 'shuffle' || idx.length < 2) return idx;
    const rand = rng(hashString(channel.id) ^ Math.imul(cycle + 1, 2654435761));
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    return idx;
  }

  function totalDuration(channel) {
    return playableItems(channel).reduce((sum, it) => sum + it.duration, 0);
  }

  /**
   * Verilen anda yayında olan içeriği hesaplar.
   * @returns {null | {item, cycle, position, offset, start: Date, end: Date, remaining, key}}
   */
  function slotAt(channel, when = Date.now()) {
    if (!channel || channel.kind === 'live') return null;
    const items = playableItems(channel);
    const total = items.reduce((s, it) => s + it.duration, 0);
    if (!total) return null;

    const elapsed = (when - channel.epoch) / 1000;
    const cycle = Math.floor(elapsed / total);
    let pos = elapsed - cycle * total; // 0 ≤ pos < total
    const order = orderFor(channel, items, cycle);

    for (let p = 0; p < order.length; p++) {
      const item = items[order[p]];
      if (pos < item.duration || p === order.length - 1) {
        const offset = Math.min(pos, item.duration);
        const startMs = when - offset * 1000;
        return {
          item,
          cycle,
          position: p,
          offset,
          start: new Date(startMs),
          end: new Date(startMs + item.duration * 1000),
          remaining: item.duration - offset,
          key: `${channel.id}:${cycle}:${p}:${item.id}`
        };
      }
      pos -= item.duration;
    }
    return null;
  }

  /**
   * Şu andan itibaren yayın akışını üretir.
   * @param {number} count  En fazla kaç içerik
   * @param {number} untilMs  Bu zamana kadar (opsiyonel)
   */
  function upcoming(channel, count = 10, untilMs = Infinity, from = Date.now()) {
    const first = slotAt(channel, from);
    if (!first) return [];
    const items = playableItems(channel);
    const out = [{ item: first.item, start: first.start, end: first.end, current: true }];

    let cycle = first.cycle;
    let p = first.position;
    let order = orderFor(channel, items, cycle);
    let cursor = first.end.getTime();
    let guard = 0;

    while (out.length < count && cursor < untilMs && guard++ < 5000) {
      p++;
      if (p >= order.length) {
        cycle++;
        p = 0;
        order = orderFor(channel, items, cycle);
      }
      const item = items[order[p]];
      const start = cursor;
      cursor += item.duration * 1000;
      out.push({ item, start: new Date(start), end: new Date(cursor), current: false });
    }
    return out;
  }

  /**
   * Liste değiştikten sonra (süre düzeltme, ekleme, sıralama…) şu an yayında olan içeriğin
   * aynı saniyeden devam etmesi için kanalın başlangıç anını (epoch) yeniden hesaplar.
   * Böylece izleyiciler değişiklik anında geri/ileri sıçramaz; tıpkı TV'de olduğu gibi.
   * @param before  Değişiklikten ÖNCE alınmış slotAt() sonucu
   */
  function rebase(channel, before, when = Date.now()) {
    if (!before || !channel || channel.kind === 'live') return false;
    const items = playableItems(channel);
    const idx = items.findIndex((it) => it.id === before.item.id);
    if (idx < 0) return false;
    const total = items.reduce((s, it) => s + it.duration, 0);
    const order = orderFor(channel, items, before.cycle);
    const p = order.indexOf(idx);
    let startInCycle = 0;
    for (let i = 0; i < p; i++) startInCycle += items[order[i]].duration;
    const offset = Math.min((when - before.start.getTime()) / 1000, Math.max(0, items[idx].duration - 0.5));
    channel.epoch = Math.round(when - (before.cycle * total + startInCycle + offset) * 1000);
    return true;
  }

  XTV.schedule = { slotAt, upcoming, totalDuration, playableItems, rebase };
})();
