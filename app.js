'use strict';
(() => {
  if (window.self !== window.top && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') {
    let crossOrigin = true;
    try { crossOrigin = window.top.location.origin !== window.location.origin; } catch { crossOrigin = true; }
    if (crossOrigin) {
      document.documentElement.style.display = 'none';
      try { window.top.location.replace(window.location.href); } catch {}
      return;
    }
  }
  const isEn = document.documentElement.lang === 'en';
  const root = document.documentElement;
  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function showToast(msg) {
    if (!toastEl) return;
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.add('visible');
    toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 3000);
  }

  // Theme & Floating Text State (synced with giahuydevtrai.online preferences!)
  let dark = true;
  let floatPaused = false;
  try {
    dark = sessionStorage.getItem('giahuy.theme.v3') !== 'light';
    floatPaused = sessionStorage.getItem('giahuy.floatPaused') === 'true';
  } catch { /* ignore */ }

  function applyPrefs() {
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.floatPaused = String(floatPaused);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a0e18' : '#f2f5fb');
    document.querySelectorAll('[data-toggle-theme-label]').forEach((el) => {
      el.textContent = isEn
        ? (dark ? 'Switch to light theme' : 'Switch to dark theme')
        : (dark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối');
    });
    document.querySelectorAll('[data-toggle-float-label]').forEach((el) => {
      el.textContent = isEn
        ? (floatPaused ? 'Resume floating text' : 'Pause floating text')
        : (floatPaused ? 'Bật lại hiệu ứng trôi nổi' : 'Tạm dừng hiệu ứng trôi nổi');
    });
  }
  applyPrefs();

  document.querySelectorAll('[data-toggle-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dark = !dark;
      try { sessionStorage.setItem('giahuy.theme.v3', dark ? 'dark' : 'light'); } catch { /* ignore */ }
      applyPrefs();
      closePopovers();
    });
  });

  document.querySelectorAll('[data-toggle-float]').forEach((btn) => {
    btn.addEventListener('click', () => {
      floatPaused = !floatPaused;
      try { sessionStorage.setItem('giahuy.floatPaused', String(floatPaused)); } catch { /* ignore */ }
      applyPrefs();
      closePopovers();
    });
  });

  // Tactile click ripple on every button
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.button');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 0.85;
    const ripple = document.createElement('span');
    ripple.className = 'ui-ripple';
    ripple.style.width = size + 'px';
    ripple.style.height = size + 'px';
    ripple.style.left = (e.clientX - rect.left) + 'px';
    ripple.style.top = (e.clientY - rect.top) + 'px';
    btn.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  });

  // Mouse-tracking Spotlight glow on .bento cards + subtle parallax on floating stickers
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest('.bento');
    if (card) {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
    }
    const stage = e.target.closest('.sticker-stage');
    if (stage && !floatPaused) {
      const r = stage.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      stage.querySelectorAll('.floating-sticker').forEach((st, idx) => {
        const depth = (idx + 1) * 7;
        st.style.translate = `${(-nx * depth).toFixed(1)}px ${(-ny * depth).toFixed(1)}px`;
      });
    }
  });
  document.querySelectorAll('.sticker-stage').forEach((stage) => {
    stage.addEventListener('pointerleave', () => {
      stage.querySelectorAll('.floating-sticker').forEach((st) => {
        st.style.translate = '0px 0px';
      });
    });
  });

  // Popover Menus (Workspace + Mobile)
  function closePopovers() {
    document.querySelectorAll('.popover').forEach((p) => { p.hidden = true; });
    document.querySelectorAll('[data-popover-btn]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }
  document.querySelectorAll('[data-popover-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = document.getElementById(btn.dataset.popoverBtn);
      const willOpen = target?.hidden;
      closePopovers();
      if (target && willOpen) {
        target.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.menu-anchor')) closePopovers();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopovers();
  });

  // Sliding Spring Selected Pill + Ghost Hover Pill on .main-nav
  const nav = document.getElementById('main-nav');
  const selectedPill = document.getElementById('nav-selected-pill');
  const ghostPill = document.getElementById('nav-ghost-pill');
  const navLinks = nav ? [...nav.querySelectorAll('a')] : [];

  function positionPill(pill, link) {
    if (!pill || !link || !link.offsetWidth) return;
    pill.style.width = link.offsetWidth + 'px';
    pill.style.transform = `translateX(${link.offsetLeft}px)`;
    pill.style.opacity = '1';
  }
  function syncSelectedPill() {
    const active = navLinks.find((a) => a.getAttribute('aria-current') === 'page') || navLinks[0];
    if (active) positionPill(selectedPill, active);
  }
  navLinks.forEach((link) => {
    link.addEventListener('pointerenter', () => {
      if (link.getAttribute('aria-current') !== 'page') positionPill(ghostPill, link);
      else if (ghostPill) ghostPill.style.opacity = '0';
    });
    link.addEventListener('click', () => {
      navLinks.forEach((a) => a.removeAttribute('aria-current'));
      link.setAttribute('aria-current', 'page');
      syncSelectedPill();
      if (ghostPill) ghostPill.style.opacity = '0';
    });
  });
  nav?.addEventListener('pointerleave', () => { if (ghostPill) ghostPill.style.opacity = '0'; });
  window.addEventListener('resize', syncSelectedPill);
  requestAnimationFrame(syncSelectedPill);

  // Scrollspy updates active pill cleanly
  const sections = [...document.querySelectorAll('.section-anchor')];
  const visMap = new Map();
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((en) => visMap.set(en.target.id, en.isIntersecting));
    const cur = sections.find((s) => visMap.get(s.id));
    if (cur) {
      const target = navLinks.find((a) => a.getAttribute('href') === '#' + cur.id);
      if (target) {
        navLinks.forEach((a) => a.removeAttribute('aria-current'));
        target.setAttribute('aria-current', 'page');
        syncSelectedPill();
      }
    }
  }, { rootMargin: '-18% 0px -65% 0px', threshold: 0 });
  sections.forEach((s) => spy.observe(s));

  // Staggered Scroll Reveal (matching giahuydevtrai.online blur-to-sharp rise)
  const revealEls = [...document.querySelectorAll('.reveal')];
  const revObs = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) {
        en.target.classList.add('in-view');
        revObs.unobserve(en.target);
      }
    });
  }, { threshold: 0.08 });
  revealEls.forEach((el) => revObs.observe(el));

  // Preview Switcher (Studio Workspace vs Welcome Bento) + Zoom Lightbox
  const mainImg = document.getElementById('hero-preview-img');
  const lightbox = document.getElementById('image-dialog');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxTitle = document.getElementById('lightbox-title');

  document.querySelectorAll('[data-preview-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-preview-src]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (mainImg) mainImg.src = btn.dataset.previewSrc;
      if (lightboxImg) lightboxImg.src = btn.dataset.previewSrc;
      if (lightboxTitle && btn.dataset.previewTitle) lightboxTitle.textContent = btn.dataset.previewTitle;
    });
  });

  document.querySelectorAll('[data-open-lightbox]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (lightbox && typeof lightbox.showModal === 'function') {
        lightbox.showModal();
        document.body.classList.add('modal-open');
      }
    });
  });
  lightbox?.addEventListener('close', () => document.body.classList.remove('modal-open'));
  lightbox?.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.close(); });
  document.getElementById('btn-close-lightbox')?.addEventListener('click', () => lightbox?.close());

  // Copy buttons + Share link
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy === '__URL__' ? location.href : btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(text);
        showToast(btn.dataset.copyMsg || (isEn ? 'Copied to clipboard' : 'Đã sao chép!'));
      } catch {
        showToast(isEn ? 'Select text to copy manually' : 'Hãy bôi đen để sao chép thủ công');
      }
    });
  });

  // Ctrl+K Search Palette Modal (matching giahuydevtrai.online)
  const searchDialog = document.getElementById('search-dialog');
  const searchInput = document.getElementById('palette-input');
  const searchList = document.getElementById('palette-results');
  const searchItems = isEn
    ? [
        { title: 'Overview & Live Preview', desc: 'Interactive workspace preview, ZuuSub & LaMa AI', href: '#overview', type: 'Section', kw: 'overview preview zuusub lama hardsub' },
        { title: '3 Flexible AI Modes', desc: 'Offline 100%, Groq Free, Gemini 3.8 / 3.x 9-Model Failover', href: '#modes', type: 'AI', kw: 'gemini 3.8 3.7 3.5 503 groq offline ollama whisper' },
        { title: 'Core Studio Features', desc: 'Hardsub removal, Auto Watermark, RTX Voice Cloning, VFR Fix', href: '#features', type: 'Features', kw: 'watermark delogo blur seed-vc rtx fish elevenlabs vfr freeze' },
        { title: '2-Minute Setup Guide', desc: 'git clone, setup.bat, optional RTX CUDA Seed-VC, GHSubStudio.vbs', href: '#setup', type: 'Guide', kw: 'setup install clone bat vbs python node' },
        { title: 'Frequently Asked Questions', desc: 'Gemini 503 failover, zero-key offline, API key privacy', href: '#faq', type: 'FAQ', kw: 'faq help privacy api key security' },
        { title: 'GitHub Repository (25020616/GHSubStudio)', desc: 'MIT Open Source code & full README', href: 'https://github.com/25020616/GHSubStudio', type: 'GitHub', kw: 'github repo source code' },
        { title: 'Gia Huy Portfolio (giahuydevtrai.online)', desc: 'Explore AuraWall, AI Session Radar, Codex & more', href: 'https://giahuydevtrai.online/', type: 'Portfolio', kw: 'portfolio giahuydevtrai aurawall codex radar' }
      ]
    : [
        { title: 'Tổng quan & Xem trước giao diện', desc: 'Ảnh giao diện thật, ZuuSub Glass Pill & LaMa AI', href: '#overview', type: 'Mục', kw: 'tong quan preview zuusub lama hardsub' },
        { title: '3 Chế độ AI (Offline / Groq / Gemini 3.x)', desc: 'Tự xoay vòng 9 model Gemini 3.x chống lỗi 503 + Hybrid Rescue', href: '#modes', type: 'AI', kw: 'gemini 3.8 3.7 3.5 503 groq offline ollama whisper' },
        { title: 'Tính năng cốt lõi trong Studio', desc: 'Xóa Hardsub, Auto Watermark, Clone giọng RTX Seed-VC, Chống đơ VFR', href: '#features', type: 'Tính năng', kw: 'watermark delogo blur seed-vc rtx fish elevenlabs vfr freeze long tieng' },
        { title: 'Hướng dẫn cài đặt trong 2 phút', desc: 'git clone, chạy setup.bat, bật RTX CUDA Seed-VC & mở GHSubStudio.vbs', href: '#setup', type: 'Hướng dẫn', kw: 'cai dat setup clone bat vbs python node' },
        { title: 'Câu hỏi thường gặp (FAQ)', desc: 'Xử lý 503 Gemini, dùng không cần API key, bảo mật khóa cục bộ', href: '#faq', type: 'FAQ', kw: 'faq hoi dap bao mat api key' },
        { title: 'Mã nguồn GitHub (25020616/GHSubStudio)', desc: 'Mã nguồn mở MIT & README chi tiết', href: 'https://github.com/25020616/GHSubStudio', type: 'GitHub', kw: 'github repo ma nguon' },
        { title: 'Portfolio Gia Huy (giahuydevtrai.online)', desc: 'Xem thêm AuraWall, AI Session Radar, Codex Presence...', href: 'https://giahuydevtrai.online/', type: 'Portfolio', kw: 'portfolio giahuydevtrai aurawall codex radar' }
      ];

  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd');
  let activeIdx = 0;

  function renderPalette() {
    if (!searchList) return;
    const q = norm(searchInput?.value || '').trim();
    const terms = q ? q.split(/\s+/) : [];
    const hits = searchItems.filter((it) => terms.every((t) => norm(`${it.title} ${it.desc} ${it.kw}`).includes(t)));
    activeIdx = Math.min(activeIdx, Math.max(0, hits.length - 1));
    searchList.innerHTML = hits.length
      ? hits.map((it, i) => `
          <a class="palette-result ${i === activeIdx ? 'is-selected' : ''}" href="${it.href}" ${it.href.startsWith('http') ? 'target="_blank" rel="noopener noreferrer"' : ''} data-idx="${i}">
            <span class="palette-icon"><svg class="icon"><use href="#i-sparkles"/></svg></span>
            <span><strong>${it.title}</strong><small>${it.desc}</small></span>
            <span class="palette-type">${it.type}</span>
            <svg class="icon"><use href="#i-arrow"/></svg>
          </a>
        `).join('')
      : `<p class="muted" style="padding:14px 6px;">${isEn ? 'No matching results.' : 'Không tìm thấy kết quả phù hợp.'}</p>`;

    searchList.querySelectorAll('.palette-result').forEach((a) => {
      a.addEventListener('click', () => searchDialog?.close());
    });
  }

  function openSearch() {
    closePopovers();
    if (!searchDialog || typeof searchDialog.showModal !== 'function') return;
    searchDialog.showModal();
    document.body.classList.add('modal-open');
    if (searchInput) { searchInput.value = ''; searchInput.focus(); }
    activeIdx = 0;
    renderPalette();
  }

  document.querySelectorAll('[data-open-search]').forEach((b) => b.addEventListener('click', openSearch));
  document.getElementById('btn-close-search')?.addEventListener('click', () => searchDialog?.close());
  searchDialog?.addEventListener('close', () => document.body.classList.remove('modal-open'));
  searchDialog?.addEventListener('click', (e) => { if (e.target === searchDialog) searchDialog.close(); });
  searchInput?.addEventListener('input', () => { activeIdx = 0; renderPalette(); });
  searchInput?.addEventListener('keydown', (e) => {
    const items = [...(searchList?.querySelectorAll('.palette-result') || [])];
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      renderPalette();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[activeIdx]?.click();
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
    }
  });
})();
