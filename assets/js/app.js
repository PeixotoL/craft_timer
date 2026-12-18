/**
 * StitchClock — Offline-First Craft Time Tracker
 *
 * Architecture Highlights:
 * 1. Timestamp-based elapsed math:
 *    When a timer starts, `activeSessionStart = Date.now()` is persisted immediately to localStorage.
 *    Total live time is always computed dynamically as `project.totalElapsedMs + (Date.now() - project.activeSessionStart)`.
 *    Even if the user locks their phone, puts Safari/Chrome in the background, or closes the browser tab completely,
 *    zero seconds are lost.
 * 2. Portable JSON schema (`version: 1`):
 *    Designed for 1-click export/import so data can be transferred seamlessly to a native Android wrapper or another device.
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'stitchclock_db_v1';
  const SETTINGS_KEY = 'stitchclock_settings_v1';

  // Application State
  let state = {
    version: 1,
    projects: []
  };

  let settings = {
    tapGuardEnabled: true,
    currentTab: 'active', // 'active' | 'finished' | 'summary'
    summaryRange: 'year',
    summaryStartDate: '',
    summaryEndDate: ''
  };

  // Transient UI State
  let expandedHistoryIds = new Set();
  let pendingFinishProjectId = null;
  let pendingSwitchTargetId = null;
  let pendingDeleteTarget = null;
  let editingProjectId = null;
  let pendingImportProjects = null;

  // Undo Stop State
  let lastStoppedUndoData = null;
  let undoIntervalId = null;
  let undoSecondsLeft = 0;

  // Hold-to-Stop State
  const HOLD_DURATION_MS = 800;
  let holdStartTimestamp = null;
  let holdRafId = null;

  // Display Ticker State
  let displayIntervalId = null;

  // DOM References
  const els = {
    projectList: document.getElementById('projectList'),
    tabActive: document.getElementById('tabActive'),
    tabFinished: document.getElementById('tabFinished'),
    tabSummary: document.getElementById('tabSummary'),
    activeCountBadge: document.getElementById('activeCountBadge'),
    finishedCountBadge: document.getElementById('finishedCountBadge'),
    summaryControls: document.getElementById('summaryControls'),
    summaryRangeSelect: document.getElementById('summaryRangeSelect'),
    customSummaryDates: document.getElementById('customSummaryDates'),
    summaryStartDate: document.getElementById('summaryStartDate'),
    summaryEndDate: document.getElementById('summaryEndDate'),
    openNewProjectBtn: document.getElementById('openNewProjectBtn'),
    newProjectModal: document.getElementById('newProjectModal'),
    closeNewProjectModal: document.getElementById('closeNewProjectModal'),
    cancelNewProjectBtn: document.getElementById('cancelNewProjectBtn'),
    newProjectForm: document.getElementById('newProjectForm'),
    projectNameInput: document.getElementById('projectNameInput'),
    projectNotesInput: document.getElementById('projectNotesInput'),
    projectFormTitle: document.getElementById('projectFormTitle'),
    projectFormSubmitBtn: document.getElementById('projectFormSubmitBtn'),
    activeDock: document.getElementById('activeDock'),
    dockProjectName: document.getElementById('dockProjectName'),
    dockSessionTimer: document.getElementById('dockSessionTimer'),
    dockGlobalTimer: document.getElementById('dockGlobalTimer'),
    tapGuardToggle: document.getElementById('tapGuardToggle'),
    tapGuardSubtext: document.getElementById('tapGuardSubtext'),
    dockStopBtn: document.getElementById('dockStopBtn'),
    dockStopLabel: document.getElementById('dockStopLabel'),
    holdProgressBar: document.getElementById('holdProgressBar'),
    undoToast: document.getElementById('undoToast'),
    undoToastText: document.getElementById('undoToastText'),
    undoStopBtn: document.getElementById('undoStopBtn'),
    undoCountdown: document.getElementById('undoCountdown'),
    finishConfirmModal: document.getElementById('finishConfirmModal'),
    finishProjectTitle: document.getElementById('finishProjectTitle'),
    finishFinalTime: document.getElementById('finishFinalTime'),
    cancelFinishBtn: document.getElementById('cancelFinishBtn'),
    confirmFinishBtn: document.getElementById('confirmFinishBtn'),
    switchTimerModal: document.getElementById('switchTimerModal'),
    switchTimerBody: document.getElementById('switchTimerBody'),
    cancelSwitchBtn: document.getElementById('cancelSwitchBtn'),
    confirmSwitchBtn: document.getElementById('confirmSwitchBtn'),
    openTransferBtn: document.getElementById('openTransferBtn'),
    transferModal: document.getElementById('transferModal'),
    closeTransferModal: document.getElementById('closeTransferModal'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    importJsonInput: document.getElementById('importJsonInput'),
    importFileLabel: document.getElementById('importFileLabel'),
    importPreviewBox: document.getElementById('importPreviewBox'),
    importSummaryText: document.getElementById('importSummaryText'),
    importMergeBtn: document.getElementById('importMergeBtn'),
    importReplaceBtn: document.getElementById('importReplaceBtn'),
    transferStatusMsg: document.getElementById('transferStatusMsg'),
    deleteConfirmModal: document.getElementById('deleteConfirmModal'),
    deleteConfirmTitle: document.getElementById('deleteConfirmTitle'),
    deleteProjectBody: document.getElementById('deleteProjectBody'),
    cancelDeleteBtn: document.getElementById('cancelDeleteBtn'),
    confirmDeleteBtn: document.getElementById('confirmDeleteBtn')
  };

  // =========================================================================
  // Utility & Formatting Functions
  // =========================================================================

  function generateId(prefix = 'proj') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  /**
   * Formats milliseconds into HH:MM:SS (supports > 99 hours cleanly)
   */
  function formatDurationHMS(ms) {
    const safeMs = Math.max(0, Math.floor(ms || 0));
    const totalSeconds = Math.floor(safeMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const hh = String(hours).padStart(2, '0');
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  /**
   * Formats milliseconds into decimal hours (e.g., "4.25 hrs")
   */
  function formatDecimalHours(ms) {
    const hrs = Math.max(0, ms || 0) / 3600000;
    return `${hrs.toFixed(2)} hrs`;
  }

  /**
   * Formats timestamps for Session History display
   */
  function formatSessionRange(startMs, endMs) {
    const startDate = new Date(startMs);
    const endDate = new Date(endMs);
    const dateStr = startDate.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric'
    });
    const timeOpts = { hour: '2-digit', minute: '2-digit' };
    const startStr = startDate.toLocaleTimeString(undefined, timeOpts);
    const endStr = endDate.toLocaleTimeString(undefined, timeOpts);
    return `${dateStr} • ${startStr} – ${endStr}`;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function escapeAttribute(str) {
    return escapeHtml(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function getCraftEmoji(craftType) {
    if (craftType === 'Crochet') return '🧶';
    if (craftType === 'Knitting') return '🪡';
    return '✨';
  }

  // =========================================================================
  // Persistence Layer (localStorage)
  // =========================================================================

  function saveState() {
    try {
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        projects: state.projects
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.error('Failed to save StitchClock state:', err);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      console.error('Failed to save settings:', err);
    }
  }

  function loadState() {
    try {
      const rawSettings = localStorage.getItem(SETTINGS_KEY);
      if (rawSettings) {
        const parsedSettings = JSON.parse(rawSettings);
        settings = { ...settings, ...parsedSettings };
      }

      const rawDb = localStorage.getItem(STORAGE_KEY);
      if (!rawDb) {
        // Very first launch: seed one helpful sample project
        const now = Date.now();
        const sampleStart = now - 45 * 60 * 1000;
        state.projects = [
          {
            id: generateId('sample'),
            name: 'Granny Square Tote Bag',
            craftType: 'Crochet',
            notes: 'Sample project • 4.0mm hook, cotton DK yarn (feel free to delete)',
            isSample: true,
            totalElapsedMs: 45 * 60 * 1000,
            isFinished: false,
            finishedAt: null,
            activeSessionStart: null,
            sessions: [
              {
                id: generateId('sess'),
                start: sampleStart,
                end: now,
                durationMs: 45 * 60 * 1000
              }
            ]
          }
        ];
        saveState();
        return;
      }

      const parsed = JSON.parse(rawDb);
      if (parsed && Array.isArray(parsed.projects)) {
        state.projects = parsed.projects.map(normalizeProject);
      }
    } catch (err) {
      console.error('Error loading StitchClock database:', err);
      state.projects = [];
    }
  }

  function normalizeProject(p) {
    return {
      id: String(p.id || generateId('proj')),
      name: String(p.name || 'Untitled Project'),
      craftType: ['Crochet', 'Knitting', 'Other'].includes(p.craftType) ? p.craftType : 'Crochet',
      notes: String(p.notes || ''),
      isSample: Boolean(p.isSample),
      totalElapsedMs: Math.max(0, Number(p.totalElapsedMs) || 0),
      isFinished: Boolean(p.isFinished),
      finishedAt: p.finishedAt || null,
      // If finished, force activeSessionStart to null
      activeSessionStart: p.isFinished ? null : (typeof p.activeSessionStart === 'number' ? p.activeSessionStart : null),
      sessions: Array.isArray(p.sessions)
        ? p.sessions.map(s => ({
            id: String(s.id || generateId('sess')),
            start: Number(s.start) || Date.now(),
            end: Number(s.end) || Date.now(),
            durationMs: Math.max(0, Number(s.durationMs) || 0)
          }))
        : []
    };
  }

  // =========================================================================
  // Core Timer Logic (Bulletproof Timestamp Math)
  // =========================================================================

  function getActiveProject() {
    return state.projects.find(p => !p.isFinished && typeof p.activeSessionStart === 'number') || null;
  }

  function getLiveTotalMs(project) {
    if (!project) return 0;
    if (!project.isFinished && typeof project.activeSessionStart === 'number') {
      return project.totalElapsedMs + Math.max(0, Date.now() - project.activeSessionStart);
    }
    return project.totalElapsedMs;
  }

  function startTimerForProject(projectId) {
    const target = state.projects.find(p => p.id === projectId);
    if (!target || target.isFinished) return;

    const currentActive = getActiveProject();
    if (currentActive && currentActive.id === projectId) {
      return; // Already running
    }

    // If another project is currently running, ask user before switching
    if (currentActive && currentActive.id !== projectId) {
      pendingSwitchTargetId = projectId;
      els.switchTimerBody.innerHTML = `You are currently timing <strong class="text-charcoal">${escapeHtml(currentActive.name)}</strong>. Would you like to stop and save that session, then start <strong class="text-charcoal">${escapeHtml(target.name)}</strong>?`;
      els.switchTimerModal.classList.remove('hidden');
      return;
    }

    // Clear any pending undo banner since a new session is starting
    dismissUndoToast();

    // Store exact start timestamp immediately
    target.activeSessionStart = Date.now();
    saveState();
    renderAll();
    syncLiveTimers();
  }

  function stopActiveTimer(showUndo = true) {
    const activeProj = getActiveProject();
    if (!activeProj) return null;

    const now = Date.now();
    const sessionStart = activeProj.activeSessionStart;
    const sessionDurationMs = Math.max(0, now - sessionStart);

    const newSession = {
      id: generateId('sess'),
      start: sessionStart,
      end: now,
      durationMs: sessionDurationMs
    };

    activeProj.totalElapsedMs += sessionDurationMs;
    activeProj.activeSessionStart = null;
    activeProj.sessions.unshift(newSession);

    saveState();
    resetHoldVisuals();
    renderAll();

    if (showUndo) {
      triggerUndoBanner({
        projectId: activeProj.id,
        projectName: activeProj.name,
        sessionId: newSession.id,
        originalStart: sessionStart,
        addedDurationMs: sessionDurationMs
      });
    }

    return activeProj;
  }

  // =========================================================================
  // Undo Stop (8-Second Accidental-Brush Recovery)
  // =========================================================================

  function triggerUndoBanner(undoData) {
    dismissUndoToast();
    lastStoppedUndoData = undoData;
    undoSecondsLeft = 8;

    els.undoToastText.textContent = `Added ${formatDurationHMS(undoData.addedDurationMs)} to ${undoData.projectName}`;
    els.undoCountdown.textContent = String(undoSecondsLeft);
    els.undoToast.classList.remove('hidden');

    undoIntervalId = setInterval(() => {
      undoSecondsLeft -= 1;
      if (undoSecondsLeft <= 0) {
        dismissUndoToast();
      } else {
        els.undoCountdown.textContent = String(undoSecondsLeft);
      }
    }, 1000);
  }

  function dismissUndoToast() {
    if (undoIntervalId) {
      clearInterval(undoIntervalId);
      undoIntervalId = null;
    }
    lastStoppedUndoData = null;
    els.undoToast.classList.add('hidden');
  }

  function executeUndoStop() {
    if (!lastStoppedUndoData) return;
    const { projectId, sessionId, originalStart, addedDurationMs } = lastStoppedUndoData;
    const proj = state.projects.find(p => p.id === projectId);

    if (proj && !proj.isFinished && !getActiveProject()) {
      // Roll back the added session and restore the exact original start timestamp
      proj.totalElapsedMs = Math.max(0, proj.totalElapsedMs - addedDurationMs);
      proj.sessions = proj.sessions.filter(s => s.id !== sessionId);
      proj.activeSessionStart = originalStart;
      saveState();
      dismissUndoToast();
      renderAll();
      syncLiveTimers();
    } else {
      dismissUndoToast();
    }
  }

  // =========================================================================
  // Tap-Guard (Press-and-Hold 0.8s Protection)
  // =========================================================================

  function updateTapGuardUI() {
    els.tapGuardToggle.checked = settings.tapGuardEnabled;
    if (settings.tapGuardEnabled) {
      els.tapGuardSubtext.textContent = 'Hold 0.8s to stop';
      els.dockStopLabel.textContent = 'Hold to Stop';
    } else {
      els.tapGuardSubtext.textContent = 'Single tap to stop';
      els.dockStopLabel.textContent = 'Stop Timer';
    }
  }

  function startHoldStop(e) {
    if (e && e.type === 'mousedown' && e.button !== 0) return;
    if (!getActiveProject()) return;

    // If Tap-Guard is disabled, stop immediately on tap/click
    if (!settings.tapGuardEnabled) {
      stopActiveTimer(true);
      return;
    }

    // Prevent duplicate triggers
    if (holdStartTimestamp !== null) return;
    holdStartTimestamp = performance.now();

    function stepHold(now) {
      if (holdStartTimestamp === null) return;
      const elapsed = now - holdStartTimestamp;
      const pct = Math.min(100, (elapsed / HOLD_DURATION_MS) * 100);
      els.holdProgressBar.style.width = `${pct}%`;

      if (elapsed >= HOLD_DURATION_MS) {
        holdStartTimestamp = null;
        holdRafId = null;
        // Optional gentle haptic vibration on supported mobile browsers
        if (navigator.vibrate) {
          try { navigator.vibrate(35); } catch (_) {}
        }
        stopActiveTimer(true);
        return;
      }

      holdRafId = requestAnimationFrame(stepHold);
    }

    holdRafId = requestAnimationFrame(stepHold);
  }

  function cancelHoldStop() {
    if (holdStartTimestamp !== null) {
      resetHoldVisuals();
    }
  }

  function resetHoldVisuals() {
    holdStartTimestamp = null;
    if (holdRafId) {
      cancelAnimationFrame(holdRafId);
      holdRafId = null;
    }
    els.holdProgressBar.style.width = '0%';
  }

  // =========================================================================
  // Live Display Sync Loop + Page Visibility Sync
  // =========================================================================

  let lastSummaryRenderAt = 0;

  function syncLiveTimers() {
    const activeProj = getActiveProject();

    if (!activeProj) {
      els.activeDock.classList.add('hidden');
      return;
    }

    els.activeDock.classList.remove('hidden');
    const now = Date.now();
    if (settings.currentTab === 'summary' && now - lastSummaryRenderAt >= 5000) {
      els.projectList.innerHTML = renderSummary();
      lastSummaryRenderAt = now;
    }
    const sessionElapsedMs = Math.max(0, now - activeProj.activeSessionStart);
    const globalElapsedMs = activeProj.totalElapsedMs + sessionElapsedMs;

    els.dockProjectName.textContent = activeProj.name;
    els.dockSessionTimer.textContent = formatDurationHMS(sessionElapsedMs);
    els.dockGlobalTimer.textContent = formatDurationHMS(globalElapsedMs);

    // Also update the active project card's live time in place without full DOM rebuild
    const cardGlobalEl = document.querySelector(`[data-live-global="${activeProj.id}"]`);
    const cardDecimalEl = document.querySelector(`[data-live-decimal="${activeProj.id}"]`);
    const cardSessionEl = document.querySelector(`[data-live-session="${activeProj.id}"]`);

    if (cardGlobalEl) cardGlobalEl.textContent = formatDurationHMS(globalElapsedMs);
    if (cardDecimalEl) cardDecimalEl.textContent = formatDecimalHours(globalElapsedMs);
    if (cardSessionEl) cardSessionEl.textContent = `Current session: ${formatDurationHMS(sessionElapsedMs)}`;
  }

  function startDisplayTicker() {
    if (displayIntervalId) clearInterval(displayIntervalId);
    // Update display 4 times per second so second transitions feel crisp immediately upon wake
    displayIntervalId = setInterval(syncLiveTimers, 250);
  }

  // Immediately sync whenever user unlocks screen or returns from a pattern app
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      syncLiveTimers();
    }
  });
  window.addEventListener('focus', syncLiveTimers);
  window.addEventListener('pageshow', syncLiveTimers);

  // =========================================================================
  // Rendering UI
  // =========================================================================

  function renderAll() {
    const activeProjects = state.projects.filter(p => !p.isFinished);
    const finishedProjects = state.projects.filter(p => p.isFinished);

    els.activeCountBadge.textContent = String(activeProjects.length);
    els.finishedCountBadge.textContent = String(finishedProjects.length);

    const tabBaseClass = 'min-w-0 min-h-11 justify-center whitespace-nowrap touch-manipulation px-1 sm:px-3.5 py-2 rounded-xl text-[10px] sm:text-sm font-semibold transition flex items-center gap-1 sm:gap-1.5';
    [
      [els.tabActive, 'active'],
      [els.tabFinished, 'finished'],
      [els.tabSummary, 'summary']
    ].forEach(([tab, tabName]) => {
      const selected = settings.currentTab === tabName;
      tab.className = `${tabBaseClass} ${selected
        ? 'bg-white text-charcoal shadow-sm'
        : 'text-warmGray hover:text-charcoal'}`;
      tab.setAttribute('aria-selected', String(selected));
    });

    const showingSummary = settings.currentTab === 'summary';
    els.summaryControls.classList.toggle('hidden', !showingSummary);
    els.customSummaryDates.classList.toggle('hidden', settings.summaryRange !== 'custom');
    els.projectList.setAttribute('aria-live', showingSummary ? 'off' : 'polite');

    if (showingSummary) {
      els.projectList.innerHTML = renderSummary();
      lastSummaryRenderAt = Date.now();
    } else {
      const listToRender = settings.currentTab === 'active' ? activeProjects : finishedProjects;

      // Sort active projects so currently running project appears right at the top
      const sortedList = [...listToRender].sort((a, b) => {
        const aRunning = typeof a.activeSessionStart === 'number' ? 1 : 0;
        const bRunning = typeof b.activeSessionStart === 'number' ? 1 : 0;
        if (aRunning !== bRunning) return bRunning - aRunning;
        if (settings.currentTab === 'finished') {
          return new Date(b.finishedAt || 0) - new Date(a.finishedAt || 0);
        }
        return 0;
      });

      if (sortedList.length === 0) {
        els.projectList.innerHTML = renderEmptyState(settings.currentTab);
      } else {
        els.projectList.innerHTML = sortedList.map(renderProjectCard).join('');
      }
    }

    updateTapGuardUI();
    syncLiveTimers();
  }

  function renderEmptyState(tab) {
    if (tab === 'active') {
      return `
        <div class="bg-white rounded-3xl border border-sand p-8 text-center shadow-card">
          <div class="w-14 h-14 rounded-2xl bg-sage-light text-sage mx-auto flex items-center justify-center text-2xl mb-3">🧶</div>
          <h3 class="font-serif text-lg font-bold text-charcoal">No Active Projects</h3>
          <p class="text-sm text-warmGray mt-1 max-w-xs mx-auto">Create a crochet or knitting project to start tracking your crafting hours.</p>
          <button
            type="button"
            data-action="open-new-project"
            class="mt-4 inline-flex items-center gap-1.5 px-5 py-2.5 rounded-2xl bg-sage text-white text-sm font-semibold hover:bg-sage-dark transition"
          >
            + Create First Project
          </button>
        </div>
      `;
    }
    return `
      <div class="bg-white rounded-3xl border border-sand p-8 text-center shadow-card">
        <div class="w-14 h-14 rounded-2xl bg-linenDark text-warmGray mx-auto flex items-center justify-center text-2xl mb-3">✨</div>
        <h3 class="font-serif text-lg font-bold text-charcoal">No Finished Projects Yet</h3>
        <p class="text-sm text-warmGray mt-1 max-w-xs mx-auto">When you bind off or weave in your final ends, finish a project to lock its lifetime stats here.</p>
      </div>
    `;
  }

  function parseSummaryDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return null;

    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (
      date.getFullYear() !== Number(match[1]) ||
      date.getMonth() !== Number(match[2]) - 1 ||
      date.getDate() !== Number(match[3])
    ) {
      return null;
    }
    return date;
  }

  function formatDateInput(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getSummaryPeriod(now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endDate = new Date(today);
    endDate.setDate(endDate.getDate() + 1);
    let startDate;

    if (settings.summaryRange === 'year') {
      startDate = new Date(today.getFullYear(), 0, 1);
    } else if (settings.summaryRange === 'last30' || settings.summaryRange === 'last90') {
      startDate = new Date(today);
      startDate.setDate(startDate.getDate() - (settings.summaryRange === 'last30' ? 29 : 89));
    } else if (settings.summaryRange === 'custom') {
      startDate = parseSummaryDate(settings.summaryStartDate);
      const inclusiveEndDate = parseSummaryDate(settings.summaryEndDate);
      if (!startDate || !inclusiveEndDate || inclusiveEndDate < startDate) return null;
      endDate.setTime(inclusiveEndDate.getTime());
      endDate.setDate(endDate.getDate() + 1);
    } else {
      startDate = new Date(today.getFullYear(), 0, 1);
    }

    const startUtc = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const endUtc = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const days = Math.round((endUtc - startUtc) / 86400000);
    const lastDate = new Date(endDate);
    lastDate.setDate(lastDate.getDate() - 1);

    return {
      startDate,
      endDate,
      startMs: startDate.getTime(),
      endMs: endDate.getTime(),
      days,
      label: `${startDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – ${lastDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
    };
  }

  function getSummarySegments(nowMs) {
    return state.projects.reduce((segments, project) => {
      const completed = project.sessions.map(session => ({
        projectId: project.id,
        start: session.start,
        end: Math.min(session.end, nowMs)
      }));

      if (typeof project.activeSessionStart === 'number' && !project.isFinished) {
        completed.push({
          projectId: project.id,
          start: project.activeSessionStart,
          end: nowMs
        });
      }
      completed.forEach(segment => segments.push(segment));
      return segments;
    }, []);
  }

  function getTimeOverlapMs(start, end, rangeStart, rangeEnd) {
    return Math.max(0, Math.min(end, rangeEnd) - Math.max(start, rangeStart));
  }

  function getSummaryBuckets(period) {
    const granularity = period.days <= 31
      ? 'day'
      : period.days <= 90
      ? 'week'
      : period.days <= 366
      ? 'month'
      : 'year';
    const buckets = [];
    let cursor = new Date(period.startDate);

    while (cursor < period.endDate) {
      const next = new Date(cursor);
      if (granularity === 'day') {
        next.setDate(next.getDate() + 1);
      } else if (granularity === 'week') {
        next.setDate(next.getDate() + 7);
      } else if (granularity === 'month') {
        next.setMonth(next.getMonth() + 1, 1);
      } else {
        next.setFullYear(next.getFullYear() + 1, 0, 1);
      }

      const bucketEnd = next < period.endDate ? next : new Date(period.endDate);
      const label = granularity === 'year'
        ? String(cursor.getFullYear())
        : granularity === 'month'
        ? cursor.toLocaleDateString(undefined, { month: 'short' })
        : cursor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      buckets.push({
        start: cursor.getTime(),
        end: bucketEnd.getTime(),
        label,
        durationMs: 0
      });
      cursor = bucketEnd;
    }

    return { granularity, buckets };
  }

  function getSummaryData(period, nowMs) {
    const projectsById = new Map(state.projects.map(project => [project.id, project]));
    const segments = getSummarySegments(nowMs);
    const projectTimes = new Map(state.projects.map(project => [project.id, 0]));
    const { granularity, buckets } = getSummaryBuckets(period);

    segments.forEach(segment => {
      const durationMs = getTimeOverlapMs(segment.start, segment.end, period.startMs, period.endMs);
      if (durationMs <= 0) return;
      projectTimes.set(segment.projectId, (projectTimes.get(segment.projectId) || 0) + durationMs);

      buckets.forEach(bucket => {
        bucket.durationMs += getTimeOverlapMs(segment.start, segment.end, bucket.start, bucket.end);
      });
    });

    const projects = Array.from(projectTimes, ([id, durationMs]) => ({
      project: projectsById.get(id),
      durationMs
    })).filter(entry => entry.project && entry.durationMs > 0);

    const projectCounts = { Knitting: 0, Crochet: 0, Other: 0 };
    projects.forEach(({ project }) => {
      const craftType = ['Knitting', 'Crochet', 'Other'].includes(project.craftType) ? project.craftType : 'Other';
      projectCounts[craftType] += 1;
    });

    return {
      projects,
      projectCounts,
      buckets,
      granularity,
      totalMs: projects.reduce((total, entry) => total + entry.durationMs, 0)
    };
  }

  function renderSummaryTimeChart(buckets, granularity) {
    const width = 640;
    const height = 220;
    const left = 46;
    const right = 12;
    const top = 18;
    const plotHeight = 145;
    const plotWidth = width - left - right;
    const maxDuration = Math.max(...buckets.map(bucket => bucket.durationMs), 0);
    const scaleMax = maxDuration > 0 ? maxDuration : 3600000;
    const slotWidth = plotWidth / Math.max(buckets.length, 1);
    const barWidth = Math.min(36, Math.max(2, slotWidth * 0.62));
    const labelStep = Math.max(1, Math.ceil(buckets.length / 7));
    const gridLines = [0, 0.5, 1].map(fraction => {
      const y = top + plotHeight * (1 - fraction);
      const hours = (scaleMax * fraction / 3600000).toFixed(fraction === 0 ? 0 : 1);
      return `
        <line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#E6DFD3" stroke-dasharray="3 4" />
        <text x="${left - 7}" y="${y + 3}" text-anchor="end" fill="#6E6964" font-size="10">${hours}h</text>
      `;
    }).join('');
    const bars = buckets.map((bucket, index) => {
      const barHeight = bucket.durationMs > 0 ? Math.max(1, bucket.durationMs / scaleMax * plotHeight) : 0;
      const x = left + index * slotWidth + (slotWidth - barWidth) / 2;
      const y = top + plotHeight - barHeight;
      const label = `${bucket.label}: ${formatDurationHMS(bucket.durationMs)}`;
      const showLabel = index % labelStep === 0 || index === buckets.length - 1;
      const labelX = left + index * slotWidth + slotWidth / 2;
      return `
        <g>
          <title>${escapeHtml(label)}</title>
          <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="3" fill="#557A66" />
          ${showLabel ? `<text x="${labelX}" y="${top + plotHeight + 20}" text-anchor="middle" fill="#6E6964" font-size="10">${escapeHtml(bucket.label)}</text>` : ''}
        </g>
      `;
    }).join('');

    return `
      <svg class="w-full h-auto" viewBox="0 0 ${width} ${height}" role="img" aria-label="Time spent by ${granularity} for the selected period">
        ${gridLines}
        ${bars}
      </svg>
    `;
  }

  function renderSummary() {
    const period = getSummaryPeriod();
    if (!period) {
      return `
        <div class="rounded-3xl border border-sand bg-white p-6 text-center shadow-card">
          <h2 class="font-serif text-lg font-bold text-charcoal">Choose a valid date range</h2>
          <p class="mt-1 text-sm text-warmGray">Select both dates and make sure the end date is not before the start date.</p>
        </div>
      `;
    }

    const data = getSummaryData(period, Date.now());
    const mostTimeProject = data.projects.reduce((most, entry) => (
      !most || entry.durationMs > most.durationMs ? entry : most
    ), null);
    const averageMs = data.projects.length ? data.totalMs / data.projects.length : 0;
    const projectTypes = [
      ['Knitting', '#557A66'],
      ['Crochet', '#C86D51'],
      ['Other', '#B99559']
    ];
    const highestTypeCount = Math.max(
      data.projectCounts.Knitting,
      data.projectCounts.Crochet,
      data.projectCounts.Other,
      1
    );
    const countBars = projectTypes.map(([type, color]) => {
      const count = data.projectCounts[type];
      return `
        <div>
          <div class="mb-1 flex items-center justify-between gap-3 text-sm">
            <span class="font-semibold text-charcoal">${type}</span>
            <span class="font-mono font-semibold text-warmGray tabular-nums">${count}</span>
          </div>
          <div class="h-2.5 overflow-hidden rounded-full bg-linenDark" role="progressbar" aria-label="${type} projects" aria-valuemin="0" aria-valuemax="${highestTypeCount}" aria-valuenow="${count}">
            <div class="h-full rounded-full transition-all" style="width: ${count ? Math.max(3, count / highestTypeCount * 100) : 0}%; background-color: ${color};"></div>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="space-y-4">
        <section class="rounded-3xl border border-sand bg-white p-5 shadow-card">
          <h2 class="font-serif text-xl font-bold text-charcoal">Your Craft Summary</h2>
          <p class="mt-1 text-xs text-warmGray">${escapeHtml(period.label)}</p>
          ${data.projects.length === 0 ? `
            <p class="mt-4 rounded-2xl bg-linen px-3.5 py-3 text-sm text-warmGray">No tracked crafting time in this period yet.</p>
          ` : ''}
          <div class="mt-4 grid grid-cols-2 gap-3">
            <div class="rounded-2xl bg-linen p-3.5">
              <p class="text-[10px] font-bold uppercase tracking-wider text-warmGray sm:text-[11px]">Total time</p>
              <p class="mt-1 font-mono text-lg font-bold text-charcoal tabular-nums sm:text-xl">${formatDurationHMS(data.totalMs)}</p>
            </div>
            <div class="rounded-2xl bg-linen p-3.5">
              <p class="text-[10px] font-bold uppercase tracking-wider text-warmGray sm:text-[11px]">Average / project</p>
              <p class="mt-1 font-mono text-lg font-bold text-charcoal tabular-nums sm:text-xl">${formatDurationHMS(averageMs)}</p>
            </div>
            <div class="rounded-2xl bg-linen p-3.5">
              <p class="text-[10px] font-bold uppercase tracking-wider text-warmGray sm:text-[11px]">Projects with time</p>
              <p class="mt-1 font-mono text-lg font-bold text-charcoal tabular-nums sm:text-xl">${data.projects.length}</p>
            </div>
            <div class="min-w-0 rounded-2xl bg-linen p-3.5">
              <p class="text-[10px] font-bold uppercase tracking-wider text-warmGray sm:text-[11px]">Most time in project</p>
              ${mostTimeProject ? `
                <p class="mt-1 truncate text-sm font-bold text-charcoal" title="${escapeAttribute(mostTimeProject.project.name)}">${escapeHtml(mostTimeProject.project.name)}</p>
                <p class="font-mono text-xs font-semibold text-sage tabular-nums">${formatDurationHMS(mostTimeProject.durationMs)}</p>
              ` : '<p class="mt-1 text-sm font-semibold text-warmGray">—</p>'}
            </div>
          </div>
        </section>

        <section class="rounded-3xl border border-sand bg-white p-5 shadow-card">
          <div class="mb-3">
            <h3 class="font-serif text-lg font-bold text-charcoal">Time spent</h3>
            <p class="text-xs text-warmGray">${data.granularity === 'day' ? 'By day' : data.granularity === 'week' ? 'By week' : data.granularity === 'month' ? 'By month' : 'By year'}</p>
          </div>
          <div class="overflow-x-auto">${renderSummaryTimeChart(data.buckets, data.granularity)}</div>
        </section>

        <section class="rounded-3xl border border-sand bg-white p-5 shadow-card">
          <div class="mb-4 flex items-end justify-between gap-3">
            <div>
              <h3 class="font-serif text-lg font-bold text-charcoal">Projects by craft</h3>
              <p class="text-xs text-warmGray">Projects with tracked time in this period</p>
            </div>
            <span class="shrink-0 rounded-full bg-linen px-2.5 py-1 text-xs font-semibold text-warmGray">${data.projects.length} total</span>
          </div>
          <div class="space-y-4">${countBars}</div>
        </section>
      </div>
    `;
  }

  function renderProjectCard(project) {
    const isRunning = !project.isFinished && typeof project.activeSessionStart === 'number';
    const liveTotalMs = getLiveTotalMs(project);
    const sessionCount = project.sessions.length;
    const isExpanded = expandedHistoryIds.has(project.id);

    const cardBorderClass = isRunning
      ? 'border-terracotta ring-2 ring-terracotta/20 bg-white'
      : project.isFinished
      ? 'border-sand bg-white/95'
      : 'border-sand bg-white';

    const finishedDateLabel = project.finishedAt
      ? new Date(project.finishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
      : '';

    return `
      <article class="rounded-3xl border ${cardBorderClass} p-5 shadow-card transition-all">
        <!-- Top Metadata Row -->
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5 mb-1.5">
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-linenDark text-charcoal">
                <span>${getCraftEmoji(project.craftType)}</span>
                <span>${escapeHtml(project.craftType)}</span>
              </span>

              ${project.isSample ? `
                <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sand/70 text-warmGray">
                  Sample
                </span>
              ` : ''}

              ${isRunning ? `
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-terracotta-light text-terracotta">
                  <span class="w-1.5 h-1.5 rounded-full bg-terracotta pulse-dot"></span>
                  <span>Timing Live</span>
                </span>
              ` : ''}

              ${project.isFinished ? `
                <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sage-light text-sage">
                  <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  <span>Completed${finishedDateLabel ? ` • ${finishedDateLabel}` : ''}</span>
                </span>
              ` : ''}
            </div>

            <h3 class="font-serif text-lg sm:text-xl font-bold text-charcoal leading-snug break-words">
              ${escapeHtml(project.name)}
            </h3>

            ${project.notes ? `
              <p class="text-xs text-warmGray mt-1 leading-relaxed break-words">${escapeHtml(project.notes)}</p>
            ` : ''}
          </div>

          <div class="flex items-start gap-1 shrink-0">
            <button
              type="button"
              data-action="edit-project"
              data-id="${escapeHtml(project.id)}"
              title="Edit Project"
              aria-label="Edit project"
              class="p-2 rounded-xl text-warmGray/70 hover:text-sage hover:bg-sage-light transition"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
              </svg>
            </button>
            <button
              type="button"
              data-action="delete-project"
              data-id="${escapeHtml(project.id)}"
              title="Delete Project"
              aria-label="Delete project"
              class="p-2 rounded-xl text-warmGray/70 hover:text-terracotta hover:bg-terracotta-light/60 transition"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </div>
        </div>

        <!-- Global Time Readout Box -->
        <div class="mt-4 p-3.5 rounded-2xl ${isRunning ? 'bg-terracotta-light/65 border border-terracotta/25' : 'bg-linen border border-sand/80'} flex items-center justify-between gap-3">
          <div>
            <div class="text-[11px] font-bold uppercase tracking-wider text-warmGray">
              ${project.isFinished ? 'Final Global Time' : 'Global Total Time'}
            </div>
            <div
              data-live-global="${escapeHtml(project.id)}"
              class="font-mono text-2xl sm:text-3xl font-bold text-charcoal tabular-nums mt-0.5"
            >
              ${formatDurationHMS(liveTotalMs)}
            </div>
            ${isRunning ? `
              <div
                data-live-session="${escapeHtml(project.id)}"
                class="text-xs font-semibold text-terracotta tabular-nums mt-0.5"
              >
                Current session: ${formatDurationHMS(Math.max(0, Date.now() - project.activeSessionStart))}
              </div>
            ` : ''}
          </div>

          <div class="text-right">
            <span
              data-live-decimal="${escapeHtml(project.id)}"
              class="inline-block px-2.5 py-1 rounded-xl bg-white border border-sand text-xs font-mono font-semibold text-charcoal tabular-nums"
            >
              ${formatDecimalHours(liveTotalMs)}
            </span>
            <div class="text-[11px] text-warmGray mt-1">
              ${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'}
            </div>
          </div>
        </div>

        <!-- Action Controls (Strictly hidden if project.isFinished === true) -->
        ${!project.isFinished ? `
          <div class="mt-4 flex items-center gap-2.5">
            ${isRunning ? `
              <div class="flex-1 py-3 px-4 rounded-2xl bg-terracotta/15 border border-terracotta/30 text-terracotta font-bold text-xs sm:text-sm text-center flex items-center justify-center gap-2">
                <span class="w-2 h-2 rounded-full bg-terracotta pulse-dot"></span>
                <span>Timer Running (Use Bottom Bar to Stop)</span>
              </div>
            ` : `
              <button
                type="button"
                data-action="start-timer"
                data-id="${escapeHtml(project.id)}"
                class="flex-1 py-3 px-4 rounded-2xl bg-sage hover:bg-sage-dark text-white font-bold text-sm shadow-sm active:scale-[0.99] transition flex items-center justify-center gap-2"
              >
                <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
                <span>Start Timer</span>
              </button>
            `}

            <button
              type="button"
              data-action="prompt-finish"
              data-id="${escapeHtml(project.id)}"
              class="py-3 px-3.5 rounded-2xl bg-linen hover:bg-linenDark border border-sand text-charcoal font-semibold text-xs sm:text-sm transition flex items-center gap-1.5 shrink-0"
              title="Mark project as finished and lock timer"
            >
              <svg class="w-4 h-4 text-sage" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>Finish Project</span>
            </button>
          </div>
        ` : `
          <div class="mt-3.5 px-3.5 py-2 rounded-xl bg-sage-light/60 border border-sage/20 text-xs text-sage-dark flex items-center gap-2">
            <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>Project finished &amp; locked — timer controls permanently disabled.</span>
          </div>
        `}

        <!-- Expandable Session History -->
        <div class="mt-3.5 pt-3 border-t border-sand/70">
          <button
            type="button"
            data-action="toggle-history"
            data-id="${escapeHtml(project.id)}"
            class="w-full flex items-center justify-between text-xs font-semibold text-warmGray hover:text-charcoal py-1 transition"
          >
            <span>Session Log (${sessionCount})</span>
            <svg class="w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          ${isExpanded ? renderSessionHistoryList(project) : ''}
        </div>
      </article>
    `;
  }

  function renderSessionHistoryList(project) {
    if (!project.sessions || project.sessions.length === 0) {
      return `
        <p class="text-xs text-warmGray/80 italic py-2">No completed sessions logged yet.</p>
      `;
    }

    return `
      <ul class="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1">
        ${project.sessions.map(sess => `
          <li class="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-xl bg-linen/80 border border-sand/50">
            <div class="min-w-0">
              <span class="block text-warmGray">${escapeHtml(formatSessionRange(sess.start, sess.end))}</span>
              <span class="font-mono font-semibold text-charcoal tabular-nums">+${formatDurationHMS(sess.durationMs)}</span>
            </div>
            <button
              type="button"
              data-action="delete-session"
              data-id="${escapeHtml(project.id)}"
              data-session-id="${escapeAttribute(sess.id)}"
              aria-label="Delete session"
              title="Delete Session"
              class="shrink-0 px-2 py-1 rounded-lg text-terracotta hover:bg-terracotta-light font-semibold transition"
            >
              Delete
            </button>
          </li>
        `).join('')}
      </ul>
    `;
  }

  // =========================================================================
  // File Transfer & Backup (JSON Export / Import + CSV)
  // =========================================================================

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportJsonTransferFile() {
    const nowIso = new Date().toISOString();
    const dateStamp = nowIso.slice(0, 10);

    const exportPayload = {
      version: 1,
      app: 'StitchClock',
      exportedAt: nowIso,
      projects: state.projects.map(p => ({
        id: p.id,
        name: p.name,
        craftType: p.craftType,
        notes: p.notes,
        totalElapsedMs: p.totalElapsedMs,
        isFinished: p.isFinished,
        finishedAt: p.finishedAt,
        activeSessionStart: p.activeSessionStart,
        sessions: p.sessions
      }))
    };

    downloadFile(
      `stitchclock-backup-${dateStamp}.json`,
      JSON.stringify(exportPayload, null, 2),
      'application/json'
    );

    showTransferStatus('Transfer file (.json) downloaded! Ready to move to another device or app.', 'success');
  }

  function exportCsvSummary() {
    const headers = ['Project Name', 'Craft Type', 'Status', 'Total Time (HH:MM:SS)', 'Total Hours (Decimal)', 'Sessions Count', 'Finished Date', 'Notes'];
    const rows = state.projects.map(p => {
      const liveMs = getLiveTotalMs(p);
      return [
        p.name,
        p.craftType,
        p.isFinished ? 'Finished' : 'In Progress',
        formatDurationHMS(liveMs),
        (liveMs / 3600000).toFixed(2),
        p.sessions.length,
        p.finishedAt ? new Date(p.finishedAt).toLocaleDateString() : '',
        p.notes
      ].map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadFile(`stitchclock-summary-${dateStamp}.csv`, csvContent, 'text/csv;charset=utf-8;');
    showTransferStatus('Summary spreadsheet (.csv) exported!', 'success');
  }

  function handleImportFileSelected(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    els.importFileLabel.textContent = file.name;
    const reader = new FileReader();

    reader.onload = function (e) {
      try {
        const parsed = JSON.parse(String(e.target.result));
        if (!parsed || !Array.isArray(parsed.projects)) {
          throw new Error('Invalid StitchClock backup structure.');
        }

        const validatedProjects = parsed.projects.map(normalizeProject);
        pendingImportProjects = validatedProjects;

        els.importSummaryText.textContent = `Found ${validatedProjects.length} ${validatedProjects.length === 1 ? 'project' : 'projects'} in "${file.name}". How would you like to import?`;
        els.importPreviewBox.classList.remove('hidden');
        els.transferStatusMsg.classList.add('hidden');
      } catch (err) {
        pendingImportProjects = null;
        els.importPreviewBox.classList.add('hidden');
        showTransferStatus('Could not read file. Please choose a valid StitchClock .json transfer file.', 'error');
      }
    };

    reader.readAsText(file);
  }

  function applyImport(mode) {
    if (!pendingImportProjects) return;

    if (mode === 'replace') {
      state.projects = pendingImportProjects;
    } else if (mode === 'merge') {
      const existingMap = new Map(state.projects.map(p => [p.id, p]));
      pendingImportProjects.forEach(incoming => {
        existingMap.set(incoming.id, incoming);
      });
      state.projects = Array.from(existingMap.values());
    }

    // Ensure at most one active running project after import
    let foundRunning = false;
    state.projects.forEach(p => {
      if (!p.isFinished && typeof p.activeSessionStart === 'number') {
        if (foundRunning) {
          p.activeSessionStart = null;
        } else {
          foundRunning = true;
        }
      }
    });

    saveState();
    renderAll();

    const count = pendingImportProjects.length;
    pendingImportProjects = null;
    els.importPreviewBox.classList.add('hidden');
    els.importJsonInput.value = '';
    els.importFileLabel.textContent = 'Choose StitchClock .json File';

    showTransferStatus(
      mode === 'replace'
        ? `Replaced library with ${count} imported ${count === 1 ? 'project' : 'projects'}.`
        : `Merged ${count} ${count === 1 ? 'project' : 'projects'} into your library.`,
      'success'
    );
  }

  function showTransferStatus(message, type) {
    els.transferStatusMsg.textContent = message;
    els.transferStatusMsg.classList.remove('hidden', 'bg-sage-light', 'text-sage-dark', 'bg-terracotta-light', 'text-terracotta');
    if (type === 'success') {
      els.transferStatusMsg.classList.add('bg-sage-light', 'text-sage-dark');
    } else {
      els.transferStatusMsg.classList.add('bg-terracotta-light', 'text-terracotta');
    }
  }

  // =========================================================================
  // Event Listeners & Interactions
  // =========================================================================

  function initializeSummaryControls() {
    if (!['active', 'finished', 'summary'].includes(settings.currentTab)) {
      settings.currentTab = 'active';
    }
    if (!['year', 'last30', 'last90', 'custom'].includes(settings.summaryRange)) {
      settings.summaryRange = 'year';
    }
    els.summaryRangeSelect.value = settings.summaryRange;
    els.summaryStartDate.value = settings.summaryStartDate;
    els.summaryEndDate.value = settings.summaryEndDate;
  }

  function setCustomSummaryDateDefaults() {
    const today = new Date();
    if (!parseSummaryDate(settings.summaryStartDate)) {
      settings.summaryStartDate = formatDateInput(new Date(today.getFullYear(), 0, 1));
    }
    if (!parseSummaryDate(settings.summaryEndDate)) {
      settings.summaryEndDate = formatDateInput(today);
    }
    els.summaryStartDate.value = settings.summaryStartDate;
    els.summaryEndDate.value = settings.summaryEndDate;
  }

  // Tabs
  els.tabActive.addEventListener('click', () => {
    settings.currentTab = 'active';
    saveSettings();
    renderAll();
  });

  els.tabSummary.addEventListener('click', () => {
    settings.currentTab = 'summary';
    saveSettings();
    renderAll();
  });

  els.summaryRangeSelect.addEventListener('change', () => {
    settings.summaryRange = els.summaryRangeSelect.value;
    if (settings.summaryRange === 'custom') {
      setCustomSummaryDateDefaults();
    }
    saveSettings();
    renderAll();
  });

  [els.summaryStartDate, els.summaryEndDate].forEach(input => {
    input.addEventListener('change', () => {
      settings.summaryStartDate = els.summaryStartDate.value;
      settings.summaryEndDate = els.summaryEndDate.value;
      saveSettings();
      renderAll();
    });
  });

  els.tabFinished.addEventListener('click', () => {
    settings.currentTab = 'finished';
    saveSettings();
    renderAll();
  });

  // New Project Modal
  function openNewProjectModal() {
    els.newProjectForm.reset();
    editingProjectId = null;
    els.projectFormTitle.textContent = 'Start a New Project';
    els.projectFormSubmitBtn.textContent = 'Create Project';
    els.newProjectModal.classList.remove('hidden');
    setTimeout(() => els.projectNameInput.focus(), 60);
  }

  function openProjectEditor(project) {
    editingProjectId = project.id;
    els.projectNameInput.value = project.name;
    els.projectNotesInput.value = project.notes;
    els.newProjectForm.querySelectorAll('input[name="craftType"]').forEach((input) => {
      input.checked = input.value === project.craftType;
    });
    els.projectFormTitle.textContent = 'Edit Project';
    els.projectFormSubmitBtn.textContent = 'Save Changes';
    els.newProjectModal.classList.remove('hidden');
    setTimeout(() => els.projectNameInput.focus(), 60);
  }

  function closeNewProjectModal() {
    els.newProjectModal.classList.add('hidden');
    editingProjectId = null;
  }

  els.openNewProjectBtn.addEventListener('click', openNewProjectModal);
  els.closeNewProjectModal.addEventListener('click', closeNewProjectModal);
  els.cancelNewProjectBtn.addEventListener('click', closeNewProjectModal);

  els.newProjectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.projectNameInput.value.trim();
    if (!name) return;

    const craftRadio = els.newProjectForm.querySelector('input[name="craftType"]:checked');
    const craftType = craftRadio ? craftRadio.value : 'Crochet';
    const notes = els.projectNotesInput.value.trim();

    if (editingProjectId) {
      const project = state.projects.find(p => p.id === editingProjectId);
      if (!project) return;
      project.name = name;
      project.craftType = craftType;
      project.notes = notes;
      saveState();
      closeNewProjectModal();
      renderAll();
      return;
    }

    const newProj = {
      id: generateId('proj'),
      name,
      craftType,
      notes,
      isSample: false,
      totalElapsedMs: 0,
      isFinished: false,
      finishedAt: null,
      activeSessionStart: null,
      sessions: []
    };

    state.projects.unshift(newProj);
    settings.currentTab = 'active';
    saveState();
    saveSettings();
    closeNewProjectModal();
    renderAll();
  });

  // Delegated Project Card Actions
  els.projectList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;

    const action = btn.getAttribute('data-action');
    const projectId = btn.getAttribute('data-id');

    if (action === 'open-new-project') {
      openNewProjectModal();
    } else if (action === 'start-timer') {
      startTimerForProject(projectId);
    } else if (action === 'toggle-history') {
      if (expandedHistoryIds.has(projectId)) {
        expandedHistoryIds.delete(projectId);
      } else {
        expandedHistoryIds.add(projectId);
      }
      renderAll();
    } else if (action === 'edit-project') {
      const proj = state.projects.find(p => p.id === projectId);
      if (!proj) return;
      openProjectEditor(proj);
    } else if (action === 'prompt-finish') {
      const proj = state.projects.find(p => p.id === projectId);
      if (!proj || proj.isFinished) return;
      pendingFinishProjectId = projectId;
      els.finishProjectTitle.textContent = proj.name;
      els.finishFinalTime.textContent = formatDurationHMS(getLiveTotalMs(proj));
      els.finishConfirmModal.classList.remove('hidden');
    } else if (action === 'delete-project') {
      const proj = state.projects.find(p => p.id === projectId);
      if (!proj) return;
      pendingDeleteTarget = { type: 'project', projectId };
      els.deleteConfirmTitle.textContent = 'Delete Project?';
      els.deleteProjectBody.innerHTML = `Are you sure you want to permanently delete <strong class="text-charcoal">${escapeHtml(proj.name)}</strong>?`;
      els.confirmDeleteBtn.textContent = 'Delete Project';
      els.deleteConfirmModal.classList.remove('hidden');
    } else if (action === 'delete-session') {
      const proj = state.projects.find(p => p.id === projectId);
      const sessionId = btn.getAttribute('data-session-id');
      const session = proj && proj.sessions.find(item => item.id === sessionId);
      if (!proj || !session) return;
      pendingDeleteTarget = { type: 'session', projectId, sessionId };
      els.deleteConfirmTitle.textContent = 'Delete Session?';
      els.deleteProjectBody.innerHTML = `Delete this session from <strong class="text-charcoal">${escapeHtml(proj.name)}</strong>? Its time will be removed from the project total.`;
      els.confirmDeleteBtn.textContent = 'Delete Session';
      els.deleteConfirmModal.classList.remove('hidden');
    }
  });

  // Finish Project Confirmation Handlers
  els.cancelFinishBtn.addEventListener('click', () => {
    pendingFinishProjectId = null;
    els.finishConfirmModal.classList.add('hidden');
  });

  els.confirmFinishBtn.addEventListener('click', () => {
    if (!pendingFinishProjectId) return;
    const proj = state.projects.find(p => p.id === pendingFinishProjectId);
    if (proj && !proj.isFinished) {
      // If this project is currently timing, stop & commit its final session first
      if (typeof proj.activeSessionStart === 'number') {
        stopActiveTimer(false);
      }
      proj.isFinished = true;
      proj.activeSessionStart = null;
      proj.finishedAt = new Date().toISOString();
      saveState();
    }
    pendingFinishProjectId = null;
    els.finishConfirmModal.classList.add('hidden');
    renderAll();
  });

  // Switch Timer Confirmation Handlers
  els.cancelSwitchBtn.addEventListener('click', () => {
    pendingSwitchTargetId = null;
    els.switchTimerModal.classList.add('hidden');
  });

  els.confirmSwitchBtn.addEventListener('click', () => {
    const targetId = pendingSwitchTargetId;
    pendingSwitchTargetId = null;
    els.switchTimerModal.classList.add('hidden');

    if (targetId) {
      stopActiveTimer(false);
      startTimerForProject(targetId);
    }
  });

  // Delete Project Handlers
  els.cancelDeleteBtn.addEventListener('click', () => {
    pendingDeleteTarget = null;
    els.deleteConfirmModal.classList.add('hidden');
  });

  els.confirmDeleteBtn.addEventListener('click', () => {
    if (pendingDeleteTarget && pendingDeleteTarget.type === 'project') {
      state.projects = state.projects.filter(p => p.id !== pendingDeleteTarget.projectId);
      saveState();
    } else if (pendingDeleteTarget && pendingDeleteTarget.type === 'session') {
      const proj = state.projects.find(p => p.id === pendingDeleteTarget.projectId);
      if (proj) {
        const session = proj.sessions.find(item => item.id === pendingDeleteTarget.sessionId);
        if (session) {
          proj.sessions = proj.sessions.filter(item => item.id !== pendingDeleteTarget.sessionId);
          proj.totalElapsedMs = Math.max(0, proj.totalElapsedMs - session.durationMs);
          if (lastStoppedUndoData && lastStoppedUndoData.sessionId === session.id) {
            dismissUndoToast();
          }
          saveState();
        }
      }
    }
    pendingDeleteTarget = null;
    els.deleteConfirmModal.classList.add('hidden');
    renderAll();
  });

  // Tap-Guard Toggle & Hold-to-Stop Events
  els.tapGuardToggle.addEventListener('change', (e) => {
    settings.tapGuardEnabled = e.target.checked;
    saveSettings();
    resetHoldVisuals();
    updateTapGuardUI();
  });

  // Pointer / Touch / Mouse Hold Listeners on Stop Button
  els.dockStopBtn.addEventListener('mousedown', startHoldStop);
  els.dockStopBtn.addEventListener('touchstart', (e) => {
    e.preventDefault(); // Prevents ghost clicks and scrolling on button
    startHoldStop(e);
  }, { passive: false });

  window.addEventListener('mouseup', cancelHoldStop);
  window.addEventListener('touchend', cancelHoldStop);
  window.addEventListener('touchcancel', cancelHoldStop);
  els.dockStopBtn.addEventListener('mouseleave', cancelHoldStop);

  // Undo Stop Button
  els.undoStopBtn.addEventListener('click', executeUndoStop);

  // Transfer / Backup Modal Events
  els.openTransferBtn.addEventListener('click', () => {
    els.transferStatusMsg.classList.add('hidden');
    els.importPreviewBox.classList.add('hidden');
    els.transferModal.classList.remove('hidden');
  });

  els.closeTransferModal.addEventListener('click', () => {
    els.transferModal.classList.add('hidden');
  });

  els.exportJsonBtn.addEventListener('click', exportJsonTransferFile);
  els.exportCsvBtn.addEventListener('click', exportCsvSummary);
  els.importJsonInput.addEventListener('change', handleImportFileSelected);
  els.importMergeBtn.addEventListener('click', () => applyImport('merge'));
  els.importReplaceBtn.addEventListener('click', () => applyImport('replace'));

  // Close modals on backdrop click
  [els.newProjectModal, els.finishConfirmModal, els.switchTimerModal, els.transferModal, els.deleteConfirmModal].forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.add('hidden');
      }
    });
  });

  // =========================================================================
  // Boot Application
  // =========================================================================
  loadState();
  initializeSummaryControls();
  renderAll();
  startDisplayTicker();
})();
