(() => {
  'use strict';

  const STORAGE_KEYS = {
    SCRIPTS: 'cuestage_scripts_v1',
    SETTINGS: 'cuestage_settings_v1',
  };

  const DEFAULT_SCRIPT_CONTENT = `Welcome to CueStage Teleprompter.

Click "Scripts" in the top-left corner — or press E — to paste your own script, create multiple scripts, or import a .txt / .md file.

Use the Speed slider (or Up / Down arrow keys) to dial in your exact reading pace while rolling.

Need to shoot through a teleprompter beam-splitter glass? Click "Mirror V" — or press V — to flip the text into Mirror Vertical View.

Press Space to start or pause scrolling, R to jump back to the top, and F for distraction-free fullscreen mode.

You are ready to roll. Take a breath, look into the lens, and deliver your best take!`;

  const DEFAULT_SETTINGS = {
    activeScriptId: null,
    speed: 35,
    micSensitivity: 65,
    fontSize: 64,
    margin: 14,
    mirrorV: false,
    mirrorH: false,
    showGuide: true,
    countdown: false,
  };

  // DOM Elements
  const els = {
    appShell: document.getElementById('appShell'),
    openScriptsBtn: document.getElementById('openScriptsBtn'),
    resetBtn: document.getElementById('resetBtn'),
    playPauseBtn: document.getElementById('playPauseBtn'),
    playPauseLabel: document.getElementById('playPauseLabel'),
    voiceToggleBtn: document.getElementById('voiceToggleBtn'),
    voiceLabel: document.getElementById('voiceLabel'),
    voiceMeterFill: document.getElementById('voiceMeterFill'),
    mobileSettingsBtn: document.getElementById('mobileSettingsBtn'),
    settingsTray: document.getElementById('settingsTray'),
    countdownToggleBtn: document.getElementById('countdownToggleBtn'),

    speedSlider: document.getElementById('speedSlider'),
    speedValue: document.getElementById('speedValue'),
    speedDownBtn: document.getElementById('speedDownBtn'),
    speedUpBtn: document.getElementById('speedUpBtn'),

    micSensitivitySlider: document.getElementById('micSensitivitySlider'),
    micSensitivityValue: document.getElementById('micSensitivityValue'),

    fontSizeSlider: document.getElementById('fontSizeSlider'),
    fontSizeValue: document.getElementById('fontSizeValue'),

    marginSlider: document.getElementById('marginSlider'),
    marginValue: document.getElementById('marginValue'),

    mirrorVBtn: document.getElementById('mirrorVBtn'),
    mirrorHBtn: document.getElementById('mirrorHBtn'),
    guideToggleBtn: document.getElementById('guideToggleBtn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),

    progressFill: document.getElementById('progressFill'),
    prompterStage: document.getElementById('prompterStage'),
    readingGuide: document.getElementById('readingGuide'),
    scriptViewport: document.getElementById('scriptViewport'),
    scriptContent: document.getElementById('scriptContent'),

    voiceStatusPill: document.getElementById('voiceStatusPill'),
    mirrorStatusPill: document.getElementById('mirrorStatusPill'),
    scriptMetaPill: document.getElementById('scriptMetaPill'),

    countdownOverlay: document.getElementById('countdownOverlay'),
    countdownNumber: document.getElementById('countdownNumber'),
    toastBanner: document.getElementById('toastBanner'),

    // Script Studio Dialog
    scriptDialog: document.getElementById('scriptDialog'),
    newScriptBtn: document.getElementById('newScriptBtn'),
    importFileInput: document.getElementById('importFileInput'),
    scriptList: document.getElementById('scriptList'),
    scriptTitleInput: document.getElementById('scriptTitleInput'),
    deleteScriptBtn: document.getElementById('deleteScriptBtn'),
    scriptTextarea: document.getElementById('scriptTextarea'),
    editorStats: document.getElementById('editorStats'),
    clearScriptBtn: document.getElementById('clearScriptBtn'),
    useScriptBtn: document.getElementById('useScriptBtn'),
  };

  // App State
  let scripts = [];
  let settings = { ...DEFAULT_SETTINGS };
  let isPlaying = false;
  let rafId = null;
  let lastFrameTime = 0;
  let scrollPosition = 0;
  let isProgrammaticScroll = false;
  let countdownTimerId = null;
  let wakeLock = null;
  let toastTimerId = null;

  // Voice-Activated Scrolling State
  let isVoiceActive = false;
  let voiceStream = null;
  let audioCtx = null;
  let analyserNode = null;
  let timeDomainData = null;
  let voiceRafId = null;
  let lastVoiceFrameTime = 0;
  let lastVoiceHeardTime = 0;
  let voiceVelocity = 0;
  const VOICE_HOLD_MS = 600;

  /* ========================================================================
     Storage & Data Helpers
     ======================================================================== */

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `script_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function loadState() {
    try {
      const rawScripts = localStorage.getItem(STORAGE_KEYS.SCRIPTS);
      if (rawScripts) {
        const parsed = JSON.parse(rawScripts);
        if (Array.isArray(parsed) && parsed.length > 0) {
          scripts = parsed;
        }
      }
    } catch {
      scripts = [];
    }

    if (scripts.length === 0) {
      scripts = [
        {
          id: generateId(),
          title: 'Welcome Sample Script',
          content: DEFAULT_SCRIPT_CONTENT,
          updatedAt: Date.now(),
        },
      ];
    }

    try {
      const rawSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (rawSettings) {
        settings = { ...DEFAULT_SETTINGS, ...JSON.parse(rawSettings) };
      }
    } catch {
      settings = { ...DEFAULT_SETTINGS };
    }

    if (!scripts.some((s) => s.id === settings.activeScriptId)) {
      settings.activeScriptId = scripts[0].id;
    }
  }

  function saveScripts() {
    try {
      localStorage.setItem(STORAGE_KEYS.SCRIPTS, JSON.stringify(scripts));
    } catch {
      // Ignore storage quota errors
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  function getActiveScript() {
    return scripts.find((s) => s.id === settings.activeScriptId) || scripts[0];
  }

  function countWords(text) {
    const trimmed = (text || '').trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  function formatDuration(words) {
    const totalSeconds = Math.round((words / 140) * 60);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  /* ========================================================================
     Slider CSS Variable Sync (Modern Web Guidance fallback for attr())
     ======================================================================== */

  function syncSliderVisual(slider) {
    slider.style.setProperty('--attr-min', slider.min || 0);
    slider.style.setProperty('--attr-max', slider.max || 100);
    slider.style.setProperty('--control-value', slider.value);
  }

  /* ========================================================================
     Rendering & UI Updates
     ======================================================================== */

  function renderScriptOnStage() {
    const active = getActiveScript();
    const content = active ? active.content : '';
    const trimmed = content.trim();

    els.scriptContent.replaceChildren();

    if (!trimmed) {
      const emptyEl = document.createElement('p');
      emptyEl.className = 'script-empty';
      emptyEl.textContent = 'No script loaded yet. Click "Scripts" (or press E) to insert your script.';
      els.scriptContent.appendChild(emptyEl);
    } else {
      const paragraphs = trimmed.split(/\n{2,}/);
      for (const block of paragraphs) {
        const p = document.createElement('p');
        const lines = block.split('\n');
        lines.forEach((line, idx) => {
          p.appendChild(document.createTextNode(line));
          if (idx < lines.length - 1) {
            p.appendChild(document.createElement('br'));
          }
        });
        els.scriptContent.appendChild(p);
      }
    }

    const words = countWords(content);
    const title = active?.title?.trim() || 'Untitled Script';
    els.scriptMetaPill.textContent = `${title} · ${words} words · ~${formatDuration(words)}`;
    updateProgressBar();
  }

  function applySettingsToUI() {
    // Speed
    els.speedSlider.value = String(settings.speed);
    els.speedValue.textContent = String(settings.speed);
    els.speedSlider.setAttribute('aria-valuetext', `Speed ${settings.speed}`);
    syncSliderVisual(els.speedSlider);

    // Mic Sensitivity
    els.micSensitivitySlider.value = String(settings.micSensitivity);
    els.micSensitivityValue.textContent = `${settings.micSensitivity}%`;
    els.micSensitivitySlider.setAttribute('aria-valuetext', `${settings.micSensitivity} percent sensitivity`);
    syncSliderVisual(els.micSensitivitySlider);

    // Font Size
    els.fontSizeSlider.value = String(settings.fontSize);
    els.fontSizeValue.textContent = `${settings.fontSize}px`;
    els.fontSizeSlider.setAttribute('aria-valuetext', `${settings.fontSize} pixels`);
    document.documentElement.style.setProperty('--script-font-size', `${settings.fontSize}px`);
    syncSliderVisual(els.fontSizeSlider);

    // Margins
    els.marginSlider.value = String(settings.margin);
    els.marginValue.textContent = `${settings.margin}%`;
    els.marginSlider.setAttribute('aria-valuetext', `${settings.margin} percent`);
    document.documentElement.style.setProperty('--script-margin-x', `${settings.margin}%`);
    syncSliderVisual(els.marginSlider);

    // Mirror Modes
    els.prompterStage.classList.toggle('mirror-v', settings.mirrorV);
    els.prompterStage.classList.toggle('mirror-h', settings.mirrorH);
    els.mirrorVBtn.setAttribute('aria-pressed', String(settings.mirrorV));
    els.mirrorHBtn.setAttribute('aria-pressed', String(settings.mirrorH));

    if (settings.mirrorV && settings.mirrorH) {
      els.mirrorStatusPill.textContent = 'Mirror: Vertical + Horizontal';
      els.mirrorStatusPill.hidden = false;
    } else if (settings.mirrorV) {
      els.mirrorStatusPill.textContent = 'Mirror: Vertical';
      els.mirrorStatusPill.hidden = false;
    } else if (settings.mirrorH) {
      els.mirrorStatusPill.textContent = 'Mirror: Horizontal';
      els.mirrorStatusPill.hidden = false;
    } else {
      els.mirrorStatusPill.hidden = true;
    }

    // Eye-line Guide
    els.readingGuide.classList.toggle('is-hidden', !settings.showGuide);
    els.guideToggleBtn.setAttribute('aria-pressed', String(settings.showGuide));

    // Countdown
    els.countdownToggleBtn.setAttribute('aria-pressed', String(settings.countdown));
  }

  function updateProgressBar() {
    const maxScroll = els.scriptViewport.scrollHeight - els.scriptViewport.clientHeight;
    if (maxScroll <= 0) {
      els.progressFill.style.width = '0%';
      return;
    }
    const pct = Math.min(100, Math.max(0, (els.scriptViewport.scrollTop / maxScroll) * 100));
    els.progressFill.style.width = `${pct.toFixed(2)}%`;
  }

  /* ========================================================================
     Playback & Smooth Sub-Pixel Scrolling
     ======================================================================== */

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  function cancelCountdown() {
    if (countdownTimerId !== null) {
      clearInterval(countdownTimerId);
      countdownTimerId = null;
    }
    els.countdownOverlay.hidden = true;
  }

  function showToast(message, durationMs = 5000) {
    els.toastBanner.textContent = message;
    els.toastBanner.hidden = false;
    if (toastTimerId !== null) {
      clearTimeout(toastTimerId);
    }
    toastTimerId = setTimeout(() => {
      els.toastBanner.hidden = true;
      toastTimerId = null;
    }, durationMs);
  }

  /* ========================================================================
     Voice-Activated Scrolling (Web Audio API — works offline & on mobile)
     ======================================================================== */

  function getVoiceThreshold() {
    // Sensitivity 10..95 -> RMS threshold ~0.132 down to ~0.013
    return ((100 - settings.micSensitivity) / 100) * 0.14 + 0.006;
  }

  function updateVoiceUI(speaking, meterPct = 0) {
    els.voiceToggleBtn.setAttribute('aria-pressed', String(isVoiceActive));
    els.voiceToggleBtn.classList.toggle('is-speaking', isVoiceActive && speaking);
    els.voiceLabel.textContent = isVoiceActive ? (speaking ? 'Speaking' : 'Listening') : 'Voice';
    els.voiceMeterFill.style.width = `${Math.min(100, Math.max(0, meterPct)).toFixed(0)}%`;

    if (isVoiceActive) {
      els.voiceStatusPill.textContent = speaking ? 'Voice: Speaking' : 'Voice: Listening';
      els.voiceStatusPill.classList.toggle('is-speaking', speaking);
      els.voiceStatusPill.hidden = false;
    } else {
      els.voiceStatusPill.hidden = true;
      els.voiceStatusPill.classList.remove('is-speaking');
    }
  }

  async function startVoiceScroll() {
    if (isVoiceActive) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast(
        'Microphone access requires HTTPS (or localhost). Host this app on a free HTTPS URL like GitHub Pages, Netlify, or Vercel to use Voice Scroll on your phone.',
        7000
      );
      return;
    }

    pauseScrolling();

    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Please allow mic access in your browser settings to use Voice Scroll.'
          : 'Could not access microphone. Check that a mic is connected and the page is opened over HTTPS or localhost.';
      showToast(msg, 6000);
      return;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }

    const source = audioCtx.createMediaStreamSource(voiceStream);
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 512;
    analyserNode.smoothingTimeConstant = 0.25;
    source.connect(analyserNode);

    timeDomainData = new Float32Array(analyserNode.fftSize);

    const maxScroll = els.scriptViewport.scrollHeight - els.scriptViewport.clientHeight;
    if (els.scriptViewport.scrollTop >= maxScroll - 1 && maxScroll > 0) {
      els.scriptViewport.scrollTop = 0;
    }

    isVoiceActive = true;
    scrollPosition = els.scriptViewport.scrollTop;
    lastVoiceFrameTime = performance.now();
    lastVoiceHeardTime = 0;
    voiceVelocity = 0;

    els.appShell.classList.add('is-playing');
    updateVoiceUI(false, 0);
    requestWakeLock();

    voiceRafId = requestAnimationFrame(tickVoiceScroll);
  }

  function stopVoiceScroll() {
    if (!isVoiceActive && !voiceStream) return;

    isVoiceActive = false;
    voiceVelocity = 0;

    if (voiceRafId !== null) {
      cancelAnimationFrame(voiceRafId);
      voiceRafId = null;
    }

    if (voiceStream) {
      voiceStream.getTracks().forEach((track) => track.stop());
      voiceStream = null;
    }

    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }

    analyserNode = null;
    timeDomainData = null;

    if (!isPlaying) {
      els.appShell.classList.remove('is-playing');
      releaseWakeLock();
    }

    updateVoiceUI(false, 0);
  }

  function toggleVoiceScroll() {
    if (isVoiceActive) {
      stopVoiceScroll();
    } else {
      startVoiceScroll();
    }
  }

  function tickVoiceScroll(now) {
    if (!isVoiceActive || !analyserNode || !timeDomainData) return;

    const deltaSeconds = Math.min(0.1, (now - lastVoiceFrameTime) / 1000);
    lastVoiceFrameTime = now;

    analyserNode.getFloatTimeDomainData(timeDomainData);

    // Compute RMS amplitude of microphone input
    let sumSquares = 0;
    for (let i = 0; i < timeDomainData.length; i += 1) {
      const sample = timeDomainData[i];
      sumSquares += sample * sample;
    }
    const rms = Math.sqrt(sumSquares / timeDomainData.length);
    const threshold = getVoiceThreshold();

    if (rms >= threshold) {
      lastVoiceHeardTime = now;
    }

    const isSpeaking = lastVoiceHeardTime > 0 && now - lastVoiceHeardTime < VOICE_HOLD_MS;
    const targetVelocity = isSpeaking ? 1 : 0;

    // Smoothly ramp speed up/down so scrolling feels natural
    const rampRate = isSpeaking ? 10 : 6;
    voiceVelocity += (targetVelocity - voiceVelocity) * Math.min(1, deltaSeconds * rampRate);
    if (voiceVelocity < 0.01) voiceVelocity = 0;

    const meterPct = Math.min(100, (rms / (threshold * 2.5)) * 100);
    updateVoiceUI(isSpeaking, meterPct);

    if (voiceVelocity > 0) {
      const pixelsPerSecond = settings.speed * 1.8 * voiceVelocity;
      const maxScroll = els.scriptViewport.scrollHeight - els.scriptViewport.clientHeight;
      scrollPosition += pixelsPerSecond * deltaSeconds;

      if (scrollPosition >= maxScroll) {
        scrollPosition = maxScroll;
        isProgrammaticScroll = true;
        els.scriptViewport.scrollTop = maxScroll;
        isProgrammaticScroll = false;
        updateProgressBar();
        stopVoiceScroll();
        return;
      }

      isProgrammaticScroll = true;
      els.scriptViewport.scrollTop = scrollPosition;
      isProgrammaticScroll = false;
      updateProgressBar();
    }

    voiceRafId = requestAnimationFrame(tickVoiceScroll);
  }

  function startScrollingNow() {
    if (isPlaying) return;
    stopVoiceScroll();

    const maxScroll = els.scriptViewport.scrollHeight - els.scriptViewport.clientHeight;
    if (els.scriptViewport.scrollTop >= maxScroll - 1 && maxScroll > 0) {
      els.scriptViewport.scrollTop = 0;
    }

    isPlaying = true;
    scrollPosition = els.scriptViewport.scrollTop;
    lastFrameTime = performance.now();

    els.appShell.classList.add('is-playing');
    els.playPauseBtn.setAttribute('aria-pressed', 'true');
    els.playPauseLabel.textContent = 'Pause';
    requestWakeLock();

    rafId = requestAnimationFrame(tickScroll);
  }

  function pauseScrolling() {
    cancelCountdown();
    if (!isPlaying) return;

    isPlaying = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    els.appShell.classList.remove('is-playing');
    els.playPauseBtn.setAttribute('aria-pressed', 'false');
    els.playPauseLabel.textContent = 'Play';
    releaseWakeLock();
  }

  function togglePlayPause() {
    if (isVoiceActive) {
      stopVoiceScroll();
      return;
    }

    if (isPlaying || countdownTimerId !== null) {
      pauseScrolling();
      return;
    }

    if (settings.countdown) {
      let remaining = 3;
      els.countdownNumber.textContent = String(remaining);
      els.countdownOverlay.hidden = false;
      countdownTimerId = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          cancelCountdown();
          startScrollingNow();
        } else {
          els.countdownNumber.textContent = String(remaining);
        }
      }, 1000);
    } else {
      startScrollingNow();
    }
  }

  function tickScroll(now) {
    if (!isPlaying) return;

    const deltaSeconds = Math.min(0.1, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    // Speed 5..150 maps smoothly to 9..270 px/s
    const pixelsPerSecond = settings.speed * 1.8;
    const maxScroll = els.scriptViewport.scrollHeight - els.scriptViewport.clientHeight;

    scrollPosition += pixelsPerSecond * deltaSeconds;

    if (scrollPosition >= maxScroll) {
      scrollPosition = maxScroll;
      isProgrammaticScroll = true;
      els.scriptViewport.scrollTop = maxScroll;
      isProgrammaticScroll = false;
      updateProgressBar();
      pauseScrolling();
      return;
    }

    isProgrammaticScroll = true;
    els.scriptViewport.scrollTop = scrollPosition;
    isProgrammaticScroll = false;
    updateProgressBar();

    rafId = requestAnimationFrame(tickScroll);
  }

  function resetScroll() {
    pauseScrolling();
    stopVoiceScroll();
    scrollPosition = 0;
    els.scriptViewport.scrollTo({ top: 0, behavior: 'smooth' });
    updateProgressBar();
  }

  function setSpeed(nextSpeed) {
    const clamped = Math.min(150, Math.max(5, Math.round(nextSpeed)));
    settings.speed = clamped;
    applySettingsToUI();
    saveSettings();
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  /* ========================================================================
     Script Studio Modal Logic
     ======================================================================== */

  function renderScriptList() {
    els.scriptList.replaceChildren();

    for (const item of scripts) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'script-list-item';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(item.id === settings.activeScriptId));

      const titleSpan = document.createElement('span');
      titleSpan.className = 'script-item-title';
      titleSpan.textContent = item.title.trim() || 'Untitled Script';

      const metaSpan = document.createElement('span');
      metaSpan.className = 'script-item-meta';
      const words = countWords(item.content);
      metaSpan.textContent = `${words} words · ~${formatDuration(words)}`;

      btn.append(titleSpan, metaSpan);
      btn.addEventListener('click', () => selectScript(item.id));
      li.appendChild(btn);
      els.scriptList.appendChild(li);
    }
  }

  function syncEditorFromActiveScript() {
    const active = getActiveScript();
    if (!active) return;

    els.scriptTitleInput.value = active.title;
    els.scriptTextarea.value = active.content;
    updateEditorStats(active.content);
    els.deleteScriptBtn.disabled = scripts.length <= 1;
  }

  function updateEditorStats(text) {
    const words = countWords(text);
    els.editorStats.textContent = `${words} words · ~${formatDuration(words)} read time`;
  }

  function selectScript(id) {
    settings.activeScriptId = id;
    saveSettings();
    renderScriptList();
    syncEditorFromActiveScript();
    renderScriptOnStage();
    scrollPosition = 0;
    els.scriptViewport.scrollTop = 0;
    updateProgressBar();
  }

  function createNewScript(title = '', content = '') {
    const newItem = {
      id: generateId(),
      title: title || `Script ${scripts.length + 1}`,
      content,
      updatedAt: Date.now(),
    };
    scripts.unshift(newItem);
    saveScripts();
    selectScript(newItem.id);
    els.scriptTextarea.focus();
  }

  function deleteActiveScript() {
    if (scripts.length <= 1) return;
    const idx = scripts.findIndex((s) => s.id === settings.activeScriptId);
    if (idx === -1) return;

    scripts.splice(idx, 1);
    saveScripts();
    selectScript(scripts[Math.min(idx, scripts.length - 1)].id);
  }

  function openScriptStudio() {
    pauseScrolling();
    stopVoiceScroll();
    renderScriptList();
    syncEditorFromActiveScript();
    els.scriptDialog.showModal();
  }

  /* ========================================================================
     Event Listeners
     ======================================================================== */

  function bindEvents() {
    // Top bar controls
    els.openScriptsBtn.addEventListener('click', openScriptStudio);
    els.resetBtn.addEventListener('click', resetScroll);
    els.playPauseBtn.addEventListener('click', togglePlayPause);
    els.voiceToggleBtn.addEventListener('click', toggleVoiceScroll);

    els.mobileSettingsBtn.addEventListener('click', () => {
      const isOpen = els.settingsTray.classList.toggle('is-open');
      els.mobileSettingsBtn.setAttribute('aria-expanded', String(isOpen));
    });

    els.countdownToggleBtn.addEventListener('click', () => {
      settings.countdown = !settings.countdown;
      applySettingsToUI();
      saveSettings();
    });

    // Speed slider & nudge buttons
    els.speedSlider.addEventListener('input', () => {
      setSpeed(Number(els.speedSlider.value));
    });
    els.speedDownBtn.addEventListener('click', () => setSpeed(settings.speed - 5));
    els.speedUpBtn.addEventListener('click', () => setSpeed(settings.speed + 5));

    // Mic sensitivity slider
    els.micSensitivitySlider.addEventListener('input', () => {
      settings.micSensitivity = Number(els.micSensitivitySlider.value);
      applySettingsToUI();
      saveSettings();
    });

    // Font size slider
    els.fontSizeSlider.addEventListener('input', () => {
      settings.fontSize = Number(els.fontSizeSlider.value);
      applySettingsToUI();
      saveSettings();
    });

    // Margin slider
    els.marginSlider.addEventListener('input', () => {
      settings.margin = Number(els.marginSlider.value);
      applySettingsToUI();
      saveSettings();
    });

    // Mirror Vertical & Mirror Horizontal
    els.mirrorVBtn.addEventListener('click', () => {
      settings.mirrorV = !settings.mirrorV;
      applySettingsToUI();
      saveSettings();
    });

    els.mirrorHBtn.addEventListener('click', () => {
      settings.mirrorH = !settings.mirrorH;
      applySettingsToUI();
      saveSettings();
    });

    // Eye-line Guide
    els.guideToggleBtn.addEventListener('click', () => {
      settings.showGuide = !settings.showGuide;
      applySettingsToUI();
      saveSettings();
    });

    // Fullscreen
    els.fullscreenBtn.addEventListener('click', toggleFullscreen);

    // Sync manual scrolling (wheel, touch, scrollbar drag)
    els.scriptViewport.addEventListener('scroll', () => {
      if (!isProgrammaticScroll) {
        scrollPosition = els.scriptViewport.scrollTop;
      }
      updateProgressBar();
    }, { passive: true });

    // Tap on the stage toggles play/pause (ignore drags/swipes and text selections)
    let pointerDownX = 0;
    let pointerDownY = 0;
    els.scriptViewport.addEventListener('pointerdown', (e) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    }, { passive: true });

    els.scriptViewport.addEventListener('click', (e) => {
      const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (moved > 10) return;
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      togglePlayPause();
    });

    // Script Studio Editor events
    els.newScriptBtn.addEventListener('click', () => createNewScript());

    els.importFileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const cleanTitle = file.name.replace(/\.(txt|md)$/i, '');
        createNewScript(cleanTitle, text);
      };
      reader.readAsText(file);
      els.importFileInput.value = '';
    });

    els.scriptTitleInput.addEventListener('input', () => {
      const active = getActiveScript();
      if (!active) return;
      active.title = els.scriptTitleInput.value;
      active.updatedAt = Date.now();
      saveScripts();
      renderScriptList();
      renderScriptOnStage();
    });

    els.scriptTextarea.addEventListener('input', () => {
      const active = getActiveScript();
      if (!active) return;
      active.content = els.scriptTextarea.value;
      active.updatedAt = Date.now();
      saveScripts();
      updateEditorStats(active.content);
      renderScriptList();
      renderScriptOnStage();
    });

    els.deleteScriptBtn.addEventListener('click', deleteActiveScript);

    els.clearScriptBtn.addEventListener('click', () => {
      const active = getActiveScript();
      if (!active) return;
      active.content = '';
      active.updatedAt = Date.now();
      els.scriptTextarea.value = '';
      saveScripts();
      updateEditorStats('');
      renderScriptList();
      renderScriptOnStage();
      els.scriptTextarea.focus();
    });

    els.useScriptBtn.addEventListener('click', () => {
      scrollPosition = 0;
      els.scriptViewport.scrollTop = 0;
      updateProgressBar();
      els.scriptDialog.close('load');
    });

    // Reset dialog returnValue on close (Modern Web Guidance)
    els.scriptDialog.addEventListener('close', () => {
      els.scriptDialog.returnValue = '';
    });

    // Light-dismiss fallback for browsers without <dialog closedby="any">
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      els.scriptDialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, els.scriptDialog);
      });
      els.scriptDialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, els.scriptDialog)) {
          els.scriptDialog.close();
        }
      });
    }

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (els.scriptDialog.open) return;

      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          togglePlayPause();
          break;
        case 'KeyM':
          e.preventDefault();
          toggleVoiceScroll();
          break;
        case 'ArrowUp':
          e.preventDefault();
          setSpeed(settings.speed + 5);
          break;
        case 'ArrowDown':
          e.preventDefault();
          setSpeed(settings.speed - 5);
          break;
        case 'KeyV':
          e.preventDefault();
          settings.mirrorV = !settings.mirrorV;
          applySettingsToUI();
          saveSettings();
          break;
        case 'KeyH':
          e.preventDefault();
          settings.mirrorH = !settings.mirrorH;
          applySettingsToUI();
          saveSettings();
          break;
        case 'KeyG':
          e.preventDefault();
          settings.showGuide = !settings.showGuide;
          applySettingsToUI();
          saveSettings();
          break;
        case 'KeyR':
          e.preventDefault();
          resetScroll();
          break;
        case 'KeyE':
          e.preventDefault();
          openScriptStudio();
          break;
        case 'KeyF':
          e.preventDefault();
          toggleFullscreen();
          break;
      }
    });

    // Re-acquire wake lock if tab becomes visible again while playing or in voice mode
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (isPlaying || isVoiceActive)) {
        requestWakeLock();
      }
    });
  }

  /* ========================================================================
     Initialize
     ======================================================================== */

  loadState();
  applySettingsToUI();
  renderScriptOnStage();
  bindEvents();
})();
