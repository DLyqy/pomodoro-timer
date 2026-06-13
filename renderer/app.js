// ===== Pomodoro Timer - Application Logic =====

// --- Constants ---
const DURATIONS = {
  focus: 25 * 60,       // 25 minutes in seconds
  shortBreak: 5 * 60,   // 5 minutes
  longBreak: 15 * 60,   // 15 minutes
};

const MODE_LABELS = {
  focus: '专注',
  shortBreak: '短休息',
  longBreak: '长休息',
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 90; // ~565.49

// --- State ---
let state = {
  mode: 'focus',           // 'focus' | 'shortBreak' | 'longBreak'
  timerState: 'idle',      // 'idle' | 'running' | 'paused'
  remainingSeconds: DURATIONS.focus,
  totalSeconds: DURATIONS.focus,
  endTime: null,           // Timestamp when timer will finish
  completedSessions: 0,    // 0-3 focus sessions completed in this cycle
  alwaysOnTop: false,
  tickInterval: null,
};

// --- DOM Elements ---
const el = {
  modeLabel: document.getElementById('modeLabel'),
  timeDisplay: document.getElementById('timeDisplay'),
  ringProgress: document.getElementById('ringProgress'),
  progressRing: document.querySelector('.progress-ring'),
  btnStart: document.getElementById('btnStart'),
  btnReset: document.getElementById('btnReset'),
  sessionDots: document.getElementById('sessionDots'),
  toggleAlwaysOnTop: document.getElementById('toggleAlwaysOnTop'),
};

// --- Audio Engine (Web Audio API - no external files) ---
let audioCtx = null;

function getAudioContext() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioCtx;
}

function playChime(type) {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    if (type === 'focusComplete') {
      // Triumphant ascending triad: C5 → E5 → G5, each with harmonics
      const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
      notes.forEach((freq, i) => {
        const t = now + i * 0.18;
        // Fundamental
        playTone(ctx, freq, t, 0.4, 0.25);
        // Harmonic (one octave up, quieter)
        playTone(ctx, freq * 2, t + 0.02, 0.3, 0.12);
      });
      // Final chord: all three together briefly
      notes.forEach((freq) => {
        playTone(ctx, freq, now + 0.54, 0.6, 0.18);
      });
    } else if (type === 'breakComplete') {
      // Gentle two-tone reminder
      const notes = [440, 554.37]; // A4, C#5
      notes.forEach((freq, i) => {
        playTone(ctx, freq, now + i * 0.25, 0.35, 0.22);
      });
    } else if (type === 'click') {
      // Short click for button feedback
      playTone(ctx, 880, now, 0.08, 0.08);
    }
  } catch (e) {
    // Audio not available — silently ignore
  }
}

function playTone(ctx, frequency, startTime, duration, volume) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(volume, startTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + duration);
}

// --- Persistence ---
function saveState() {
  try {
    const toSave = {
      mode: state.mode,
      completedSessions: state.completedSessions,
      alwaysOnTop: state.alwaysOnTop,
    };
    localStorage.setItem('pomodoro-state', JSON.stringify(toSave));
  } catch (e) { /* ignore */ }
}

function loadState() {
  try {
    const saved = localStorage.getItem('pomodoro-state');
    if (saved) {
      const data = JSON.parse(saved);
      state.mode = data.mode || 'focus';
      state.completedSessions = data.completedSessions || 0;
      state.alwaysOnTop = data.alwaysOnTop || false;
    }
  } catch (e) { /* ignore */ }
}

// --- Rendering ---
function formatTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function render() {
  // Time display
  el.timeDisplay.textContent = formatTime(state.remainingSeconds);

  // Ring progress
  const fraction = state.totalSeconds > 0
    ? state.remainingSeconds / state.totalSeconds
    : 0;
  const offset = RING_CIRCUMFERENCE * (1 - fraction);
  el.ringProgress.style.strokeDashoffset = offset;

  // Mode label & colors
  const isBreak = state.mode === 'shortBreak' || state.mode === 'longBreak';
  el.modeLabel.textContent = MODE_LABELS[state.mode];
  el.modeLabel.classList.toggle('break', isBreak);
  el.ringProgress.classList.toggle('break', isBreak);
  el.progressRing.classList.toggle('break', isBreak);

  // Start button
  if (state.timerState === 'running') {
    el.btnStart.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
        <rect x="4" y="3" width="5" height="14" rx="1" />
        <rect x="11" y="3" width="5" height="14" rx="1" />
      </svg>
      暂停
    `;
    el.btnStart.classList.add('running');
  } else {
    el.btnStart.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
        <polygon points="5,3 17,10 5,17" />
      </svg>
      ${state.timerState === 'paused' ? '继续' : '开始'}
    `;
    el.btnStart.classList.remove('running');
  }

  // Session dots
  renderSessionDots();

  // Always on top
  el.toggleAlwaysOnTop.checked = state.alwaysOnTop;

  // Window title
  const modeLabel = MODE_LABELS[state.mode];
  const timeLabel = formatTime(state.remainingSeconds);
  updateTitle(`${timeLabel} - ${modeLabel} - 番茄钟`);

  // Tray tooltip
  const statusText = state.timerState === 'running' ? '运行中' : state.timerState === 'paused' ? '已暂停' : '就绪';
  updateTrayTooltip(`番茄钟 - ${statusText} - ${timeLabel}`);

  // Tray menu
  updateTrayMenu(state.timerState === 'running');
}

function renderSessionDots() {
  const dots = el.sessionDots.querySelectorAll('.dot');
  dots.forEach((dot, i) => {
    dot.classList.toggle('filled', i < state.completedSessions);
  });
}

// --- IPC Helpers ---
function updateTitle(text) {
  if (window.electronAPI) {
    window.electronAPI.setTitle(text);
  } else {
    document.title = text;
  }
}

function updateTrayTooltip(text) {
  if (window.electronAPI) {
    window.electronAPI.setTrayTooltip(text);
  }
}

function updateTrayMenu(isRunning) {
  if (window.electronAPI) {
    window.electronAPI.updateTrayMenu(isRunning);
  }
}

function showNotification(title, body) {
  if (window.electronAPI) {
    window.electronAPI.showNotification(title, body);
  }
}

// --- Toast (in-app notification) ---
let toastTimer = null;

function showToast(message, type) {
  // Remove existing toast
  const existing = document.querySelector('.notification-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `notification-toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  // Trigger animation
  requestAnimationFrame(() => toast.classList.add('show'));

  // Auto-hide
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 500);
  }, 2500);
}

// --- Timer Engine ---
function startTimer() {
  if (state.timerState === 'running') return;

  if (state.timerState === 'idle' || state.timerState === 'completed') {
    // Fresh start
    state.totalSeconds = DURATIONS[state.mode];
    state.remainingSeconds = state.totalSeconds;
  }
  // If paused, remainingSeconds already holds the correct value

  state.endTime = Date.now() + state.remainingSeconds * 1000;
  state.timerState = 'running';
  render();

  // Start the tick loop
  state.tickInterval = setInterval(tick, 200); // 5Hz for smooth display
  tick(); // Immediate first tick

  playChime('click');
}

function pauseTimer() {
  if (state.timerState !== 'running') return;

  clearInterval(state.tickInterval);
  state.tickInterval = null;

  // Store exact remaining
  state.remainingSeconds = Math.max(0, Math.ceil((state.endTime - Date.now()) / 1000));
  state.timerState = 'paused';
  state.endTime = null;
  render();

  playChime('click');
}

function resetTimer() {
  clearInterval(state.tickInterval);
  state.tickInterval = null;

  state.timerState = 'idle';
  state.endTime = null;
  state.totalSeconds = DURATIONS[state.mode];
  state.remainingSeconds = state.totalSeconds;
  render();
}

function tick() {
  if (state.timerState !== 'running') return;

  const now = Date.now();
  const remaining = Math.max(0, Math.ceil((state.endTime - now) / 1000));
  state.remainingSeconds = remaining;

  if (remaining <= 0) {
    completeTimer();
    return;
  }

  render();
}

function completeTimer() {
  clearInterval(state.tickInterval);
  state.tickInterval = null;
  state.timerState = 'idle';
  state.endTime = null;
  state.remainingSeconds = 0;
  render();

  if (state.mode === 'focus') {
    // Focus session completed!
    state.completedSessions = Math.min(state.completedSessions + 1, 4);
    playChime('focusComplete');

    const count = state.completedSessions;
    showToast(`🎉 第 ${count} 个番茄完成！`, 'focus');
    showNotification('番茄钟', `第 ${count} 个番茄完成！休息一下吧~`);

    // Determine next break type
    if (state.completedSessions >= 4) {
      state.mode = 'longBreak';
      state.completedSessions = 0; // Reset cycle
    } else {
      state.mode = 'shortBreak';
    }
  } else {
    // Break completed
    playChime('breakComplete');
    showToast('⏰ 休息结束，准备专注！', 'break');
    showNotification('番茄钟', '休息结束，开始新的专注阶段！');
    state.mode = 'focus';
  }

  state.totalSeconds = DURATIONS[state.mode];
  state.remainingSeconds = state.totalSeconds;
  saveState();
  render();
}

// --- Mode Switching (manual, via session dots) ---
function switchMode(mode) {
  if (state.timerState === 'running') {
    pauseTimer();
  }
  state.mode = mode;
  state.totalSeconds = DURATIONS[mode];
  state.remainingSeconds = state.totalSeconds;
  state.timerState = 'idle';
  state.endTime = null;
  saveState();
  render();
}

// --- Event Handlers ---
el.btnStart.addEventListener('click', () => {
  if (state.timerState === 'running') {
    pauseTimer();
  } else {
    startTimer();
  }
});

el.btnReset.addEventListener('click', () => {
  resetTimer();
  playChime('click');
});

// Session dots: manual mode switching
el.sessionDots.addEventListener('click', (e) => {
  const dot = e.target.closest('.dot');
  if (!dot) return;
  const dots = Array.from(el.sessionDots.querySelectorAll('.dot'));
  const index = dots.indexOf(dot);
  if (index >= 0 && index < 4) {
    // Switch to focus mode and reset cycle position
    state.completedSessions = index;
    switchMode('focus');
    state.completedSessions = index; // restore after switchMode resets
    saveState();
    render();
  }
});

// Always on top toggle
el.toggleAlwaysOnTop.addEventListener('change', () => {
  state.alwaysOnTop = el.toggleAlwaysOnTop.checked;
  saveState();
  if (window.electronAPI) {
    window.electronAPI.setAlwaysOnTop(state.alwaysOnTop);
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // Ignore when typing in inputs
  if (e.target.tagName === 'INPUT') return;

  switch (e.code) {
    case 'Space':
      e.preventDefault();
      if (state.timerState === 'running') {
        pauseTimer();
      } else {
        startTimer();
      }
      break;
    case 'KeyR':
      e.preventDefault();
      resetTimer();
      playChime('click');
      break;
  }
});

// Tray IPC listeners
if (window.electronAPI) {
  window.electronAPI.onTrayPause(() => {
    if (state.timerState === 'running') pauseTimer();
  });
  window.electronAPI.onTrayStart(() => {
    if (state.timerState !== 'running') startTimer();
  });
}

// --- Initialization ---
function init() {
  loadState();

  // Apply saved always-on-top
  el.toggleAlwaysOnTop.checked = state.alwaysOnTop;
  if (window.electronAPI && state.alwaysOnTop) {
    window.electronAPI.setAlwaysOnTop(true);
  }

  // Set initial timer to current mode's duration
  state.totalSeconds = DURATIONS[state.mode];
  state.remainingSeconds = state.totalSeconds;
  state.timerState = 'idle';

  render();
  updateTrayMenu(false);
}

init();
