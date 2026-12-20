/**
 * Extra TV — Ortak arayüz yardımcıları: toast, onay penceresi, modal aç/kapat, PIN sorgusu.
 */
(function () {
  'use strict';
  const XTV = (window.XTV = window.XTV || {});
  const $ = (id) => document.getElementById(id);

  const TOAST_STYLES = {
    info: 'bg-sky-950/95 border-sky-700/70 text-sky-100',
    success: 'bg-emerald-950/95 border-emerald-700/70 text-emerald-100',
    warn: 'bg-amber-950/95 border-amber-700/70 text-amber-100',
    error: 'bg-rose-950/95 border-rose-700/70 text-rose-100'
  };

  function toast(message, type = 'info', ms = 3200) {
    const host = $('toastHost');
    const el = document.createElement('div');
    el.className = `toast-in pointer-events-auto max-w-sm w-full sm:w-auto px-4 py-2.5 rounded-xl border shadow-2xl text-sm ${TOAST_STYLES[type] || TOAST_STYLES.info}`;
    el.setAttribute('role', 'status');
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .25s';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 260);
    }, ms);
  }

  const openStack = [];

  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove('hidden');
    el.classList.add('flex');
    if (!openStack.includes(id)) openStack.push(id);
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
    const i = openStack.indexOf(id);
    if (i >= 0) openStack.splice(i, 1);
  }

  const isOpen = (id) => !$(id).classList.contains('hidden');
  const topModal = () => openStack[openStack.length - 1] || null;

  function confirmDialog({ title = 'Emin misiniz?', text = '', okText = 'Onayla', danger = true } = {}) {
    return new Promise((resolve) => {
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      const ok = $('confirmOk');
      ok.textContent = okText;
      ok.className = `px-4 py-2 rounded-xl text-sm font-semibold text-white transition ${danger ? 'bg-brand-600 hover:bg-brand-500' : 'bg-emerald-600 hover:bg-emerald-500'}`;
      openModal('confirmModal');
      const done = (val) => {
        closeModal('confirmModal');
        ok.removeEventListener('click', onOk);
        $('confirmCancel').removeEventListener('click', onCancel);
        resolve(val);
      };
      const onOk = () => done(true);
      const onCancel = () => done(false);
      ok.addEventListener('click', onOk);
      $('confirmCancel').addEventListener('click', onCancel);
      setTimeout(() => ok.focus(), 30);
    });
  }

  /** Yönetici PIN'i tanımlıysa sorar; doğruysa true döner */
  function requirePin() {
    const hash = XTV.store.getSettings().adminPinHash;
    if (!hash || sessionStorage.getItem('xtv.admin.ok') === hash) return Promise.resolve(true);
    return new Promise((resolve) => {
      const input = $('pinInput');
      const err = $('pinError');
      input.value = '';
      err.classList.add('hidden');
      openModal('pinModal');
      setTimeout(() => input.focus(), 30);
      const form = $('pinForm');
      const cleanup = (val) => {
        closeModal('pinModal');
        form.removeEventListener('submit', onSubmit);
        $('pinCancel').removeEventListener('click', onCancel);
        resolve(val);
      };
      const onSubmit = async (e) => {
        e.preventDefault();
        const h = await XTV.store.hashPin(input.value.trim());
        if (h === hash) {
          sessionStorage.setItem('xtv.admin.ok', hash);
          cleanup(true);
        } else {
          err.classList.remove('hidden');
          input.select();
        }
      };
      const onCancel = () => cleanup(false);
      form.addEventListener('submit', onSubmit);
      $('pinCancel').addEventListener('click', onCancel);
    });
  }

  // Ortak: data-close-modal düğmeleri ve arka plana tıklama
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close-modal]');
    if (closer) closeModal(closer.getAttribute('data-close-modal'));
    ['scheduleModal', 'shortcutsModal', 'streamModal'].forEach((id) => {
      if (e.target.id === id) closeModal(id);
    });
  });

  XTV.ui = { toast, openModal, closeModal, isOpen, topModal, confirmDialog, requirePin, $ };
})();
