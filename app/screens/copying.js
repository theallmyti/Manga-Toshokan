// The full screen shown while the library saved on this phone is copied into a new account.
// It covers the tabs, and its ring is the pull-to-refresh stamp, filled by how much is copied.

/** The screen's markup. Input: series copied so far and in all. Result: an HTML string. */
export function copyingHTML(done, total) {
  const part = total ? Math.min(1, done / total) : 0;
  return `<div class="copy-ring" role="progressbar" aria-label="Copying your library" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" style="--p:${part}"><svg viewBox="0 0 72 72" aria-hidden="true"><circle class="track" cx="36" cy="36" r="33"/><circle class="fill" cx="36" cy="36" r="33"/></svg><span aria-hidden="true">読</span></div><h1>Copying your library</h1><p class="copy-count">${done} of ${total} series</p><p class="muted">Keep the app open until this finishes.</p>`;
}

/** Opens the screen over the app. Input: document and series in all. Result: { show(done), close() }. */
export function openCopying(doc, total) {
  const host = doc.createElement('div');
  host.id = 'copying';
  host.innerHTML = copyingHTML(0, total);
  doc.body.append(host);
  /** Moves the ring and the count; the parts stay, so the ring slides instead of jumping. */
  const show = (done) => {
    const ring = host.querySelector('.copy-ring');
    const count = host.querySelector('.copy-count');
    ring?.style.setProperty('--p', total ? Math.min(1, done / total) : 0);
    ring?.setAttribute('aria-valuenow', String(done));
    if (count) count.textContent = `${done} of ${total} series`;
  };
  return { show, close: () => host.remove() };
}
