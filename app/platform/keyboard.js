// Keyboard inset adapter (web version): measures virtual keyboard overlap and supports &kb=1 mock keyboard.
// Used by ui/keyboard.js to keep search and panels above the keyboard.

let kbHeight = 0;
let mockEl = null;
let maxViewHeight = typeof innerHeight === 'number' ? innerHeight : 0;
let lastViewWidth = typeof innerWidth === 'number' ? innerWidth : 0;

/** Returns the current measured keyboard height in pixels. */
export function getKeyboardHeight() {
  return kbHeight;
}

/** Returns the available visual viewport height above any virtual keyboard. */
export function getVisualHeight() {
  if (mockEl && kbHeight > 0) return Math.max(200, innerHeight - kbHeight);
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (vv && vv.scale < 1.01) return Math.round(vv.height);
  return Math.max(0, innerHeight - kbHeight);
}

/** Ensures the &kb=1 stand-in keyboard element exists when requested. */
function ensureMock() {
  if (mockEl || typeof document === 'undefined') return mockEl;
  const q = new URLSearchParams(location.search);
  if (q.get('kb') !== '1') return null;
  /** Builds one row of drawn keys. */
  const keys = (text) => `<div>${[...text].map((k) => `<span>${k}</span>`).join('')}</div>`;
  const el = document.createElement('div');
  el.id = 'mockKb';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = keys('1234567890')
    + keys('qwertyuiop')
    + keys('asdfghjkl')
    + keys('zxcvbnm')
    + '<div><span class="wide">?1</span><span class="wide">,</span><span class="space"></span><span class="wide">.</span></div>';
  el.addEventListener('mousedown', (e) => e.preventDefault());
  mockEl = el;
  return mockEl;
}

/** Measures what the keyboard covers, sets --kb and --vt CSS vars, and returns { size, push }. */
export function measureKeyboard() {
  if (typeof document === 'undefined') return { size: 0, push: 0 };
  if (innerWidth !== lastViewWidth || innerHeight > maxViewHeight) {
    lastViewWidth = innerWidth;
    maxViewHeight = innerHeight;
  }
  const active = document.activeElement;
  const typing = Boolean(active?.matches?.('input') || (active?.matches?.('textarea') && !active.readOnly));
  const mock = ensureMock();
  let size = 0;
  let push = 0;
  if (mock) {
    size = typing ? Math.min(300, Math.round(innerHeight * 0.55)) : 0;
    if (typing) (active.closest('dialog.panel') || document.body).append(mock);
    else mock.remove();
  } else if (window.visualViewport && visualViewport.scale < 1.01) {
    size = Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop));
    push = Math.max(0, Math.round(visualViewport.offsetTop));
    if (size < 20) size = 0;
  }
  /* Android 15 shrinks innerHeight via container padding instead of overlaying visualViewport. */
  const containerShrunk = typing && (maxViewHeight - innerHeight) >= 80;
  kbHeight = size;
  const root = document.documentElement;
  root.style.setProperty('--kb', `${size}px`);
  root.style.setProperty('--vt', `${push}px`);
  root.classList.toggle('typing', size > 0 || containerShrunk);
  return { size, push };
}
