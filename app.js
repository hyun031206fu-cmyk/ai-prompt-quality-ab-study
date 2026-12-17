/* ==========================================================================
   AI는 왜 내 말을 못 알아먹을까? — Interactive Deck Controller
   Vanilla JS + Anime.js v3 (self-hosted, no network required)
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- 0. Shorthands & Environment ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const hasAnime = typeof window.anime === 'function';
  const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = reduceMotionQuery.matches;

  const STAGE_W = 1280;
  const STAGE_H = 720;

  const stage = $('#deckStage');
  const slides = $$('.slide', stage);
  const total = slides.length;

  const progressFill = $('#progressFill');
  const hudDots = $('#hudDots');
  const btnPrev = $('#btnPrev');
  const btnNext = $('#btnNext');
  const btnReplay = $('#btnReplay');
  const btnOverview = $('#btnOverview');
  const btnFullscreen = $('#btnFullscreen');
  const overviewModal = $('#overviewModal');
  const overviewGrid = $('#overviewGrid');
  const closeOverviewBtn = $('#closeOverview');
  const abToggleBtn = $('#abToggleBtn');
  const promptExampleA = $('#promptExampleA');
  const promptExampleB = $('#promptExampleB');

  let current = 0;
  let isTransitioning = false;
  let transitionTl = null;
  let contentTimer = null;
  let contentAnimations = [];
  let loopAnimations = [];
  let transitionId = 0;

  /* ---------- 1. Stage Scaling ---------- */
  function fitStage() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = vw < 720 ? 8 : 28;
    const scale = Math.min((vw - pad * 2) / STAGE_W, (vh - pad * 2) / STAGE_H);
    const safeScale = Math.max(0.2, Math.min(2.2, scale));
    stage.style.setProperty('--stage-scale', safeScale.toFixed(4));
  }

  /* ---------- 2. Build Dynamic Content ---------- */
  function buildDotMatrix() {
    const matrix = $('#slide3DotMatrix');
    if (!matrix) return;
    matrix.innerHTML = '';
    const ERR_COUNT = 19;
    const OK_COUNT = 11;
    const frag = document.createDocumentFragment();

    for (let i = 0; i < ERR_COUNT + OK_COUNT; i++) {
      const dot = document.createElement('span');
      const isErr = i < ERR_COUNT;
      dot.className = `sample-dot ${isErr ? 'sample-dot--err' : 'sample-dot--ok'}`;
      dot.dataset.kind = isErr ? 'err' : 'ok';
      dot.title = isErr
        ? `샘플 ${String(i + 1).padStart(2, '0')} · 형식 위반`
        : `샘플 ${String(i + 1).padStart(2, '0')} · 형식 준수`;
      frag.appendChild(dot);
    }
    matrix.appendChild(frag);
  }

  function buildWaffle() {
    const grid = $('#slide6WaffleGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const groups = [
      { count: 21, kind: 'up', label: '개선' },
      { count: 8, kind: 'same', label: '동일' },
      { count: 1, kind: 'down', label: '하락' }
    ];
    const frag = document.createDocumentFragment();
    let n = 0;
    groups.forEach((group) => {
      for (let i = 0; i < group.count; i++) {
        n++;
        const cell = document.createElement('span');
        cell.className = `waffle-cell waffle-cell--${group.kind}`;
        cell.dataset.kind = group.kind;
        cell.title = `질문 쌍 ${String(n).padStart(2, '0')} · ${group.label}`;
        frag.appendChild(cell);
      }
    });
    grid.appendChild(frag);
  }

  function buildHudDots() {
    if (!hudDots) return;
    hudDots.innerHTML = '';
    slides.forEach((slide, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-dot';
      btn.dataset.index = String(index);
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-label', `${index + 1}번 슬라이드로 이동`);
      btn.title = `${String(index + 1).padStart(2, '0')} · ${slide.dataset.title || ''}`;
      hudDots.appendChild(btn);
    });
  }

  function buildOverview() {
    if (!overviewGrid) return;
    overviewGrid.innerHTML = '';
    slides.forEach((slide, index) => {
      const rawTitle = slide.dataset.title || `슬라이드 ${index + 1}`;
      const colonIndex = rawTitle.indexOf(':');
      const heading = colonIndex > -1 ? rawTitle.slice(0, colonIndex).trim() : rawTitle.trim();
      const desc = colonIndex > -1 ? rawTitle.slice(colonIndex + 1).trim() : '';

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'overview-item';
      item.dataset.index = String(index);
      item.innerHTML = `
        <span class="overview-num">${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
        <div class="overview-title">${heading}</div>
        <div class="overview-desc">${desc}</div>
      `;
      overviewGrid.appendChild(item);
    });
  }

  /* ---------- 3. Interactive Prompt Preview (Slide 4) ---------- */
  const PROMPT_CASES = [
    {
      question: 'A와 B의 장단점을 3가지 항목 표로 비교해 줘.',
      check2: '지정된 항목 수(3가지)가 정확한지'
    },
    {
      question: '이 논문의 방법론과 한계점을 각각 2줄씩 표로 정리해 줘.',
      check2: '지정된 항목 수와 분량(2항목 · 각 2줄)이 맞는지'
    },
    {
      question: '두 제품의 가격·성능·디자인을 4행 표로 비교해 줘.',
      check2: '지정된 행 수(4행)와 항목이 정확한지'
    }
  ];
  let promptCaseIndex = 0;

  function renderPromptCase() {
    if (!promptExampleA || !promptExampleB || !abToggleBtn) return;
    const item = PROMPT_CASES[promptCaseIndex];
    promptExampleA.textContent = `“${item.question}”`;
    promptExampleB.innerHTML = `
      “${item.question}” + <strong class="text-sage">“답하기 전에 아래 3가지를 먼저 확인해:”</strong>
      <div class="checklist-items">
        <div class="check-pill"><span class="check-num">1</span>요청한 표(Table) 구조가 맞는지</div>
        <div class="check-pill"><span class="check-num">2</span>${item.check2}</div>
        <div class="check-pill"><span class="check-num">3</span>군더더기 없는 단일 응답 형식인지</div>
      </div>
    `;
    abToggleBtn.textContent = `예시 질문 ${promptCaseIndex + 1}/${PROMPT_CASES.length} 보기 ↻`;
  }

  function cyclePromptCase() {
    if (!promptExampleA || !promptExampleB) return;
    promptCaseIndex = (promptCaseIndex + 1) % PROMPT_CASES.length;
    renderPromptCase();

    if (!hasAnime || reduceMotion) return;
    anime({
      targets: [promptExampleA, promptExampleB],
      opacity: [0.25, 1],
      translateY: [7, 0],
      duration: 420,
      delay: anime.stagger(70),
      easing: 'easeOutCubic'
    });
    const pills = $$('.check-pill', promptExampleB);
    anime({
      targets: pills,
      opacity: [0, 1],
      translateX: [-8, 0],
      duration: 380,
      delay: anime.stagger(65, { start: 140 }),
      easing: 'easeOutCubic'
    });
  }

  /* ---------- 4. Animation Helpers ---------- */
  function stopContentAnimations() {
    if (contentTimer) {
      clearTimeout(contentTimer);
      contentTimer = null;
    }
    contentAnimations.forEach((instance) => {
      if (instance && typeof instance.pause === 'function') instance.pause();
    });
    loopAnimations.forEach((instance) => {
      if (instance && typeof instance.pause === 'function') instance.pause();
    });
    contentAnimations = [];
    loopAnimations = [];
  }

  function setCountingText(el, value, decimals) {
    el.textContent = Number(value).toFixed(decimals);
  }

  /**
   * Reset animated elements of a slide to their "before" state and play
   * the whole choreography with Anime.js.
   */
  function playSlideContent(index) {
    const slide = slides[index];
    if (!slide) return;

    stopContentAnimations();

    const staggerEls = $$('.anim-stagger', slide);
    const popEls = $$('.anim-pop', slide);
    const countEls = $$('.count-up', slide);
    const hBars = $$('.hbar-grow', slide);
    const vBars = $$('.vbar-grow', slide);
    const manimPaths = $$('.manim-path', slide);
    const pctBars = $$('.bar-fill-pct', slide);
    const dots = $$('.sample-dot', slide);
    const waffleCells = $$('.waffle-cell', slide);
    const bubbles = $$('.bubble', slide);
    const checkPills = $$('.check-pill', slide);
    const equalPills = $$('.eq-pill', slide);
    const summaryPills = $$('.summary-pill', slide);
    const scoreTiles = $$('.score-tile', slide);
    const scoreDelta = $$('.score-delta-banner', slide);
    const floatingPills = $$('.floating-pill', slide);

    /* --- Instant final state when motion is reduced / library missing --- */
    if (!hasAnime || reduceMotion) {
      countEls.forEach((el) => setCountingText(el, el.dataset.to, Number(el.dataset.decimals || 0)));
      hBars.forEach((el) => el.setAttribute('width', el.dataset.targetW));
      vBars.forEach((el) => {
        el.setAttribute('y', el.dataset.targetY);
        el.setAttribute('height', el.dataset.targetH);
      });
      pctBars.forEach((el) => { el.style.width = `${el.dataset.targetPct}%`; });
      dots.concat(waffleCells).forEach((el) => { el.style.transform = 'scale(1)'; });
      return;
    }

    /* --- Prepare initial states synchronously (no flash of final state) --- */
    if (staggerEls.length) anime.set(staggerEls, { opacity: 0, translateY: 20 });
    if (popEls.length) anime.set(popEls, { opacity: 0, scale: 0.86 });

    countEls.forEach((el) => setCountingText(el, 0, Number(el.dataset.decimals || 0)));

    // Anime.js animates SVG geometry attributes directly (no `attr` wrapper).
    hBars.forEach((el) => el.setAttribute('width', '0'));
    vBars.forEach((el) => {
      el.setAttribute('y', '270');
      el.setAttribute('height', '0');
    });

    const pathLengths = new Map();
    manimPaths.forEach((path) => {
      let len = 0;
      try { len = path.getTotalLength(); } catch (err) { len = 0; }
      pathLengths.set(path, len);
      if (len > 0) anime.set(path, { strokeDasharray: len, strokeDashoffset: len });
    });

    pctBars.forEach((el) => { el.style.width = '0%'; });
    if (dots.length) anime.set(dots, { scale: 0 });
    if (waffleCells.length) anime.set(waffleCells, { scale: 0 });
    if (bubbles.length) anime.set(bubbles, { opacity: 0, translateY: 10 });
    if (checkPills.length) anime.set(checkPills, { opacity: 0, translateX: -8 });
    if (equalPills.length) anime.set(equalPills, { opacity: 0, scale: 0.9 });
    if (summaryPills.length) anime.set(summaryPills, { opacity: 0, translateY: 10 });
    if (scoreTiles.length) anime.set(scoreTiles, { opacity: 0, translateY: 14, scale: 0.94 });
    if (scoreDelta.length) anime.set(scoreDelta, { opacity: 0, translateY: 12 });

    /* --- Master entrance timeline --- */
    const master = anime.timeline({ easing: 'easeOutCubic' });

    if (staggerEls.length) {
      master.add({
        targets: staggerEls,
        opacity: [0, 1],
        translateY: [20, 0],
        duration: 640,
        delay: anime.stagger(85),
        easing: 'easeOutQuart'
      }, 40);
    }

    if (popEls.length) {
      master.add({
        targets: popEls,
        opacity: [0, 1],
        scale: [0.86, 1],
        duration: 780,
        delay: anime.stagger(110),
        easing: 'easeOutBack'
      }, 170);
    }

    /* Slide 2 — chat bubbles pop in one by one */
    if (bubbles.length) {
      master.add({
        targets: bubbles,
        opacity: [0, 1],
        translateY: [10, 0],
        duration: 480,
        delay: anime.stagger(150),
        easing: 'easeOutCubic'
      }, 480);
    }

    /* Slide 4 — checklist pills slide in */
    if (checkPills.length) {
      master.add({
        targets: checkPills,
        opacity: [0, 1],
        translateX: [-8, 0],
        duration: 430,
        delay: anime.stagger(95),
        easing: 'easeOutCubic'
      }, 560);
    }

    /* Slide 5 — score tiles & delta banner */
    if (scoreTiles.length) {
      master.add({
        targets: scoreTiles,
        opacity: [0, 1],
        translateY: [14, 0],
        scale: [0.94, 1],
        duration: 560,
        delay: anime.stagger(120),
        easing: 'easeOutBack'
      }, 560);
    }
    if (scoreDelta.length) {
      master.add({
        targets: scoreDelta,
        opacity: [0, 1],
        translateY: [12, 0],
        scale: [1.04, 1],
        duration: 560,
        easing: 'easeOutBack'
      }, 900);
    }

    /* Slide 8 — equation pills & summary pills */
    if (equalPills.length) {
      master.add({
        targets: equalPills,
        opacity: [0, 1],
        scale: [0.9, 1],
        duration: 520,
        delay: anime.stagger(130),
        easing: 'easeOutBack'
      }, 420);
    }
    if (summaryPills.length) {
      master.add({
        targets: summaryPills,
        opacity: [0, 1],
        translateY: [10, 0],
        duration: 480,
        delay: anime.stagger(110),
        easing: 'easeOutCubic'
      }, 820);
    }

    contentAnimations.push(master);

    /* --- Number count-ups --- */
    countEls.forEach((el, i) => {
      const target = parseFloat(el.dataset.to || '0');
      const decimals = Number(el.dataset.decimals || 0);
      const state = { value: 0 };

      const countAnim = anime({
        targets: state,
        value: target,
        duration: 1400,
        delay: 480 + i * 75,
        easing: 'easeOutExpo',
        update() {
          setCountingText(el, state.value, decimals);
        },
        complete() {
          setCountingText(el, target, decimals);
        }
      });
      contentAnimations.push(countAnim);
    });

    /* --- Horizontal bars (Slide 3) --- */
    hBars.forEach((el, i) => {
      const targetW = parseFloat(el.dataset.targetW || '0');
      const barAnim = anime({
        targets: el,
        width: [0, targetW],
        duration: 1250,
        delay: 480 + i * 110,
        easing: 'easeOutQuart'
      });
      contentAnimations.push(barAnim);
    });

    /* --- Vertical grouped bars (Slide 5) --- */
    vBars.forEach((el, i) => {
      const targetY = parseFloat(el.dataset.targetY || '0');
      const targetH = parseFloat(el.dataset.targetH || '0');
      const barAnim = anime({
        targets: el,
        y: [270, targetY],
        height: [0, targetH],
        duration: 1150,
        delay: 560 + i * 70,
        easing: 'easeOutQuart'
      });
      contentAnimations.push(barAnim);
    });

    /* --- SVG path drawing (Slides 6 & 8) --- */
    manimPaths.forEach((path, i) => {
      const len = pathLengths.get(path) || 0;
      if (!len) return;
      const pathAnim = anime({
        targets: path,
        strokeDashoffset: [len, 0],
        duration: 1500,
        delay: 540 + i * 250,
        easing: 'easeInOutSine'
      });
      contentAnimations.push(pathAnim);
    });

    /* --- Percentage bars (Slide 8) --- */
    pctBars.forEach((el, i) => {
      const pct = parseFloat(el.dataset.targetPct || '0');
      const barAnim = anime({
        targets: el,
        width: ['0%', `${pct}%`],
        duration: 1450,
        delay: 620 + i * 140,
        easing: 'easeOutQuart'
      });
      contentAnimations.push(barAnim);
    });

    /* --- 30-dot matrix (Slide 3) --- */
    if (dots.length) {
      const dotAnim = anime({
        targets: dots,
        scale: [0, 1],
        duration: 440,
        delay: anime.stagger(32, { start: 560 }),
        easing: 'easeOutBack'
      });
      contentAnimations.push(dotAnim);
    }

    /* --- 30-pair waffle grid (Slide 6) --- */
    if (waffleCells.length) {
      const waffleAnim = anime({
        targets: waffleCells,
        scale: [0, 1],
        duration: 430,
        delay: anime.stagger(34, { start: 500 }),
        easing: 'easeOutBack'
      });
      contentAnimations.push(waffleAnim);
    }

    /* --- Gentle ambient float for cover pills --- */
    if (floatingPills.length) {
      const floatLoop = anime({
        targets: floatingPills,
        translateY: [-4, 4],
        duration: 2300,
        delay: anime.stagger(350, { start: 1200 }),
        direction: 'alternate',
        loop: true,
        easing: 'easeInOutSine'
      });
      loopAnimations.push(floatLoop);
    }
  }

  /* ---------- 5. Slide Transitions ---------- */
  function finishTransition() {
    if (transitionTl) {
      transitionTl.pause();
      transitionTl = null;
    }
    slides.forEach((slide) => {
      slide.classList.remove('is-leaving');
      slide.style.opacity = '';
      slide.style.transform = '';
    });
    isTransitioning = false;
  }

  function updateUI(index) {
    if (progressFill) {
      progressFill.style.width = `${((index + 1) / total) * 100}%`;
    }
    $$('.hud-dot', hudDots).forEach((dot, i) => {
      const active = i === index;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $$('.overview-item', overviewGrid).forEach((item, i) => {
      item.classList.toggle('is-current', i === index);
    });
    if (btnPrev) btnPrev.disabled = index === 0;
    if (btnNext) btnNext.disabled = index === total - 1;
  }

  function goTo(index, options = {}) {
    const targetIndex = Math.max(0, Math.min(total - 1, index));
    const previousIndex = current;

    if (isTransitioning) finishTransition();
    if (targetIndex === current && !options.force) return;

    const direction = options.direction || (targetIndex >= previousIndex ? 1 : -1);
    const prevSlide = slides[previousIndex];
    const nextSlide = slides[targetIndex];

    stopContentAnimations();

    // Cancel any pending transition timeout/animation cleanly.
    const myTransitionId = ++transitionId;
    current = targetIndex;
    updateUI(targetIndex);

    // Move class states: only the incoming slide is "active".
    slides.forEach((slide, i) => {
      slide.classList.remove('is-active', 'is-leaving');
      slide.setAttribute('aria-hidden', i === targetIndex ? 'false' : 'true');
      slide.style.opacity = '';
      slide.style.transform = '';
    });
    nextSlide.classList.add('is-active');

    // No motion mode or missing library: instant cut + final content.
    if (!hasAnime || reduceMotion) {
      playSlideContent(targetIndex);
      isTransitioning = false;
      return;
    }

    prevSlide.classList.add('is-leaving');
    anime.set(prevSlide, { opacity: 1, translateX: 0 });
    anime.set(nextSlide, { opacity: 0, translateX: direction * 52 });

    isTransitioning = true;
    transitionTl = anime.timeline({
      easing: 'easeOutQuart',
      complete() {
        if (myTransitionId !== transitionId) return;
        prevSlide.classList.remove('is-leaving');
        prevSlide.style.opacity = '';
        prevSlide.style.transform = '';
        nextSlide.style.opacity = '';
        nextSlide.style.transform = '';
        isTransitioning = false;
        transitionTl = null;
      }
    });

    transitionTl
      .add({
        targets: prevSlide,
        opacity: [1, 0],
        translateX: [0, direction * -40],
        duration: 300,
        easing: 'easeInCubic'
      }, 0)
      .add({
        targets: nextSlide,
        opacity: [0, 1],
        translateX: [direction * 52, 0],
        duration: 560,
        easing: 'easeOutQuart'
      }, 90);

    // Start content choreography while the incoming slide settles in.
    contentTimer = setTimeout(() => {
      if (myTransitionId !== transitionId) return;
      playSlideContent(targetIndex);
    }, 210);
  }

  function nextSlide() {
    if (current < total - 1) goTo(current + 1, { direction: 1 });
  }

  function prevSlide() {
    if (current > 0) goTo(current - 1, { direction: -1 });
  }

  function replayCurrentSlide() {
    if (isTransitioning) finishTransition();
    playSlideContent(current);
  }

  /* ---------- 6. Overview Modal ---------- */
  function openOverview() {
    if (!overviewModal) return;
    overviewModal.classList.add('is-open');
    overviewModal.setAttribute('aria-hidden', 'false');
    if (btnOverview) btnOverview.setAttribute('aria-expanded', 'true');

    if (hasAnime && !reduceMotion) {
      const panel = $('.overview-panel', overviewModal);
      const items = $$('.overview-item', overviewGrid);
      if (panel) {
        anime({
          targets: panel,
          opacity: [0, 1],
          translateY: [18, 0],
          scale: [0.98, 1],
          duration: 420,
          easing: 'easeOutQuart'
        });
      }
      if (items.length) {
        anime({
          targets: items,
          opacity: [0, 1],
          translateY: [10, 0],
          duration: 380,
          delay: anime.stagger(32, { start: 110 }),
          easing: 'easeOutCubic'
        });
      }
    }

    const currentItem = $(`.overview-item[data-index="${current}"]`, overviewGrid);
    if (currentItem) currentItem.focus({ preventScroll: true });
  }

  function closeOverview(restoreFocus = true) {
    if (!overviewModal) return;
    overviewModal.classList.remove('is-open');
    overviewModal.setAttribute('aria-hidden', 'true');
    if (btnOverview) {
      btnOverview.setAttribute('aria-expanded', 'false');
      if (restoreFocus) btnOverview.focus({ preventScroll: true });
    }
  }

  function toggleOverview() {
    if (!overviewModal) return;
    if (overviewModal.classList.contains('is-open')) closeOverview();
    else openOverview();
  }

  /* ---------- 7. Fullscreen ---------- */
  function isFullscreen() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function toggleFullscreen() {
    const root = document.documentElement;
    if (!isFullscreen()) {
      const request = root.requestFullscreen || root.webkitRequestFullscreen;
      if (request) {
        const result = request.call(root);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      }
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document);
    }
  }

  function syncFullscreenButton() {
    if (!btnFullscreen) return;
    const full = Boolean(isFullscreen());
    btnFullscreen.textContent = full ? '⛶ 종료' : '⛶ 전체';
    btnFullscreen.title = full ? '전체 화면 종료 (F)' : '전체 화면 (F)';
  }

  /* ---------- 8. Event Wiring ---------- */
  function bindEvents() {
    window.addEventListener('resize', fitStage);
    window.addEventListener('orientationchange', () => setTimeout(fitStage, 80));

    if (reduceMotionQuery.addEventListener) {
      reduceMotionQuery.addEventListener('change', (event) => {
        reduceMotion = event.matches;
        if (reduceMotion) {
          stopContentAnimations();
          if (isTransitioning) finishTransition();
          playSlideContent(current);
        }
      });
    }

    // HUD buttons
    if (btnPrev) btnPrev.addEventListener('click', prevSlide);
    if (btnNext) btnNext.addEventListener('click', nextSlide);
    if (btnReplay) btnReplay.addEventListener('click', replayCurrentSlide);
    if (btnOverview) btnOverview.addEventListener('click', toggleOverview);
    if (btnFullscreen) btnFullscreen.addEventListener('click', toggleFullscreen);
    if (closeOverviewBtn) closeOverviewBtn.addEventListener('click', closeOverview);

    // HUD dots
    if (hudDots) {
      hudDots.addEventListener('click', (event) => {
        const dot = event.target.closest('.hud-dot');
        if (!dot) return;
        goTo(Number(dot.dataset.index));
      });
    }

    // Overview cards
    if (overviewGrid) {
      overviewGrid.addEventListener('click', (event) => {
        const item = event.target.closest('.overview-item');
        if (!item) return;
        const target = Number(item.dataset.index);
        closeOverview(false);
        goTo(target);
      });
    }

    // Click outside panel closes overview
    if (overviewModal) {
      overviewModal.addEventListener('click', (event) => {
        if (event.target === overviewModal) closeOverview();
      });
    }

    // Slide 4 interactive prompt preview
    if (abToggleBtn) abToggleBtn.addEventListener('click', cyclePromptCase);

    // Keyboard navigation
    window.addEventListener('keydown', (event) => {
      const key = event.key;
      const isOverviewOpen = overviewModal && overviewModal.classList.contains('is-open');
      const targetTag = (event.target && event.target.tagName) || '';
      const isInteractive = /^(INPUT|TEXTAREA|SELECT)$/.test(targetTag) || (event.target && event.target.isContentEditable);

      if (isOverviewOpen) {
        if (key === 'Escape' || key.toLowerCase() === 'g') {
          event.preventDefault();
          closeOverview();
        } else if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown') {
          event.preventDefault();
          closeOverview();
          nextSlide();
        } else if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp') {
          event.preventDefault();
          closeOverview();
          prevSlide();
        }
        return;
      }

      if (isInteractive) return;

      const onButton = targetTag === 'BUTTON' || targetTag === 'A';

      switch (key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
          event.preventDefault();
          nextSlide();
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
          event.preventDefault();
          prevSlide();
          break;
        case ' ':
        case 'Spacebar':
          // Keep Space working on focused buttons (e.g. prompt toggle).
          if (onButton) return;
          event.preventDefault();
          if (event.shiftKey) prevSlide();
          else nextSlide();
          break;
        case 'Home':
          event.preventDefault();
          goTo(0);
          break;
        case 'End':
          event.preventDefault();
          goTo(total - 1);
          break;
        case 'Escape':
          break;
        default:
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (key.toLowerCase() === 'r') {
            event.preventDefault();
            replayCurrentSlide();
          } else if (key.toLowerCase() === 'g') {
            event.preventDefault();
            toggleOverview();
          } else if (key.toLowerCase() === 'f') {
            event.preventDefault();
            toggleFullscreen();
          } else if (/^[1-9]$/.test(key)) {
            const target = Number(key) - 1;
            if (target < total) {
              event.preventDefault();
              goTo(target);
            }
          }
      }
    });

    // Fullscreen sync
    document.addEventListener('fullscreenchange', () => {
      syncFullscreenButton();
      setTimeout(fitStage, 60);
    });
    document.addEventListener('webkitfullscreenchange', () => {
      syncFullscreenButton();
      setTimeout(fitStage, 60);
    });

    // Touch swipe navigation (horizontal swipe on the deck)
    let touchStartX = 0;
    let touchStartY = 0;
    let touchTracking = false;

    const viewport = $('.deck-viewport') || document.body;
    viewport.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) {
        touchTracking = false;
        return;
      }
      const touch = event.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchTracking = true;
    }, { passive: true });

    viewport.addEventListener('touchend', (event) => {
      if (!touchTracking) return;
      touchTracking = false;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        if (dx < 0) nextSlide();
        else prevSlide();
      }
    }, { passive: true });
  }

  /* ---------- 9. Boot ---------- */
  function init() {
    buildDotMatrix();
    buildWaffle();
    buildHudDots();
    buildOverview();
    renderPromptCase();
    fitStage();
    bindEvents();

    // Only the first slide is initially active & exposed to assistive tech.
    slides.forEach((slide, i) => {
      slide.classList.toggle('is-active', i === 0);
      slide.setAttribute('aria-hidden', i === 0 ? 'false' : 'true');
    });
    updateUI(0);
    syncFullscreenButton();

    // Prepare first slide immediately, then let the choreography play.
    if (overviewModal) overviewModal.setAttribute('aria-hidden', 'true');
    playSlideContent(0);

    // Re-fit once webfonts finish loading (metrics can settle slightly).
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(fitStage);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
