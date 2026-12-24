// Extracts chapter numbers and verification state from a loaded web page or HTML fixture.
// Used by tests and kept in sync with MangaBrowser.java. Pure: no network, storage or global DOM.

/**
 * Self-contained DOM extractor injected into WebView or run on parsed HTML fixtures.
 * Input: DOM-like root (`doc`) and resolved page URL (`pageUrl`).
 * Result: `{ blocked, reason, title, chapters: [{ chapter, url, text }] }`. Never reads raw HTML, cookies or storage.
 */
export function extractBrowserPage(doc, pageUrl) {
  const MAX_CHAPTER = 999999.999;
  const MAX_CHAPTERS = 300;
  const TEXT_RE = /(?:^|[\s\-\u2013\u2014:|/\[(#])(?:chapter|chap|ch\.?|episode|ep\.?)\s*[:.#\-_]?\s*(\d{1,6}(?:\.\d{1,3})?)(?=$|[\s\-\u2013\u2014:|/\])!,])/i;
  const HREF_RE = /(?:^|[/_-])(?:chapter|chap|ch|episode|ep)[-_/.]?(\d{1,6}(?:\.\d{1,3})?)(?=$|[/_.\-?#])/i;
  const CHALLENGE_SEL = '.cf-turnstile,[name="cf-turnstile-response"],input[name="cf_chl_opt"],#cf-wrapper,#challenge-form,#challenge-running,#cf-challenge-running,#challenge-stage,iframe[src*="challenges.cloudflare.com"],iframe[src*="turnstile"]';
  const CHALLENGE_TEXT_RE = /\b(browser verification|just a moment|verify you are human|please verify you are a human|checking your browser|checking if the site connection is secure|enable javascript and cookies to continue|ddos-guard)\b/i;

  const baseHref = (() => {
    const raw = pageUrl || (doc && doc.location && doc.location.href) || '';
    try {
      const u = new URL(String(raw));
      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch {
      return '';
    }
  })();

  /** Parses a strict non-negative chapter number with up to 3 decimals. */
  const strictNum = (raw) => {
    const s = String(raw ?? '').trim();
    if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(s)) return null;
    const n = Math.round(Number(s) * 1000) / 1000;
    return Number.isFinite(n) && n >= 0 && n <= MAX_CHAPTER ? n : null;
  };

  /** Extracts a chapter number from visible anchor or heading text. */
  const chapterFromText = (raw) => {
    const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    const m = TEXT_RE.exec(s);
    if (m) return strictNum(m[1]);
    const hash = /^#\s*(\d{1,6}(?:\.\d{1,3})?)(?=$|[\s\-\u2013\u2014:|])/.exec(s);
    return hash ? strictNum(hash[1]) : null;
  };

  /** Extracts a chapter number from a URL path or query parameter. */
  const chapterFromHref = (href) => {
    try {
      const u = new URL(href);
      for (const key of ['chapter', 'ch']) {
        const qp = strictNum(u.searchParams.get(key));
        if (qp !== null) return qp;
      }
      const m = HREF_RE.exec(u.pathname);
      return m ? strictNum(m[1]) : null;
    } catch {
      return null;
    }
  };

  /** Resolves a candidate link to a safe https URL or '' if unsafe/non-https. */
  const safeHttps = (raw) => {
    const s = String(raw ?? '').trim();
    if (!s || s.startsWith('#') || /^(?:javascript|data|vbscript|mailto|tel):/i.test(s)) return '';
    try {
      const u = baseHref ? new URL(s, baseHref) : new URL(s);
      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch {
      return '';
    }
  };

  const byChapter = new Map();

  /** Records one candidate chapter, keeping the cleaner URL/text when duplicates appear. */
  const add = (num, url, text) => {
    if (num === null || !Number.isFinite(num) || num < 0 || num > MAX_CHAPTER) return;
    if (!url) return;
    const cleanText = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const existing = byChapter.get(num);
    if (!existing) {
      byChapter.set(num, { chapter: num, url, text: cleanText });
      return;
    }
    const existingSpecific = existing.url !== baseHref;
    const nextSpecific = url !== baseHref;
    if ((!existingSpecific && nextSpecific) || (existingSpecific === nextSpecific && !existing.text && cleanText)) {
      byChapter.set(num, { chapter: num, url, text: cleanText || existing.text });
    }
  };

  if (doc && typeof doc.querySelectorAll === 'function') {
    for (const a of doc.querySelectorAll('a[href]')) {
      const rawHref = a.getAttribute('href');
      const href = safeHttps(rawHref);
      if (!href) continue;
      const text = String(a.textContent || '').replace(/\s+/g, ' ').trim();
      let attr = a.getAttribute('data-chapter');
      if (!attr && typeof a.closest === 'function') {
        const hostEl = a.closest('[data-chapter]');
        if (hostEl && typeof hostEl.querySelectorAll === 'function' && hostEl.querySelectorAll('a[href]').length <= 2) {
          attr = hostEl.getAttribute('data-chapter');
        }
      }
      let num = attr != null ? (strictNum(attr) ?? chapterFromText(attr)) : null;
      if (num === null) num = chapterFromText(text);
      if (num === null) num = chapterFromHref(href);
      if (num === null) {
        const bare = strictNum(text);
        if (bare !== null) {
          try {
            const path = new URL(href).pathname.replace(/\/+$/, '');
            if (path.endsWith('/' + text.trim())) num = bare;
          } catch { /* ignore */ }
        }
      }
      if (num !== null) add(num, href, text);
    }

    for (const el of doc.querySelectorAll('[data-chapter]')) {
      const attr = el.getAttribute('data-chapter');
      const num = strictNum(attr) ?? chapterFromText(attr);
      if (num === null) continue;
      const ownHref = el.tagName === 'A' ? safeHttps(el.getAttribute('href')) : '';
      const childAnchor = !ownHref && typeof el.querySelector === 'function' ? el.querySelector('a[href]') : null;
      const url = ownHref || (childAnchor ? safeHttps(childAnchor.getAttribute('href')) : '') || baseHref;
      const text = String((childAnchor && childAnchor.textContent) || el.textContent || '').replace(/\s+/g, ' ').trim();
      add(num, url, text);
    }

    /** Recursively inspects JSON-LD nodes for chapter items while skipping breadcrumbs. */
    const walkJsonLd = (node, inChapterList, depth) => {
      if (!node || typeof node !== 'object' || depth > 8) return;
      if (Array.isArray(node)) {
        for (const item of node) walkJsonLd(item, inChapterList, depth + 1);
        return;
      }
      const typeVal = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');
      if (/BreadcrumbList/i.test(typeVal)) return;
      const isChapterType = /\b(Chapter|ComicIssue|PublicationIssue|Episode)\b/i.test(typeVal);
      const isListType = /\b(ItemList|ComicStory|Book|Manga|Series)\b/i.test(typeVal);
      const url = safeHttps(node.url || node['@id']) || baseHref;
      const label = String(node.name || node.headline || '').trim();
      if (node.chapterNumber !== undefined && node.chapterNumber !== null) {
        const num = strictNum(node.chapterNumber) ?? chapterFromText(node.chapterNumber);
        if (num !== null) add(num, url, label || `Chapter ${num}`);
      } else if (isChapterType && node.issueNumber !== undefined && node.issueNumber !== null) {
        const num = strictNum(node.issueNumber) ?? chapterFromText(node.issueNumber);
        if (num !== null) add(num, url, label || `Chapter ${num}`);
      } else if (isChapterType || inChapterList) {
        const num = chapterFromText(label) ?? (node.url ? chapterFromHref(url) : null);
        if (num !== null) add(num, url, label);
      }
      if (node.hasPart) walkJsonLd(node.hasPart, true, depth + 1);
      if (node.itemListElement) walkJsonLd(node.itemListElement, isListType || inChapterList, depth + 1);
      if (node.item) walkJsonLd(node.item, inChapterList, depth + 1);
      if (node['@graph']) walkJsonLd(node['@graph'], inChapterList, depth + 1);
      if (node.mainEntity) walkJsonLd(node.mainEntity, inChapterList, depth + 1);
    };

    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        walkJsonLd(JSON.parse(script.textContent || ''), false, 0);
      } catch {
        // Ignore invalid JSON-LD blocks.
      }
    }
  }

  const title = String((doc && doc.title) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const bodyText = String((doc && doc.body && (doc.body.innerText || doc.body.textContent)) || '')
    .replace(/\s+/g, ' ').trim().slice(0, 4000);
  const hasChallengeDom = Boolean(doc && typeof doc.querySelectorAll === 'function' && doc.querySelectorAll(CHALLENGE_SEL).length > 0);
  const hasChallengeText = CHALLENGE_TEXT_RE.test(title) || CHALLENGE_TEXT_RE.test(bodyText);
  const chapters = Array.from(byChapter.values())
    .sort((a, b) => b.chapter - a.chapter)
    .slice(0, MAX_CHAPTERS);

  if ((hasChallengeText && (hasChallengeDom || chapters.length === 0)) || (hasChallengeDom && chapters.length === 0)) {
    return { blocked: true, reason: 'bot_check', title, chapters: [] };
  }
  return { blocked: false, reason: '', title, chapters };
}

/** Exact standalone function source injected into Android's WebView via evaluateJavascript. */
export const BROWSER_EXTRACT_SOURCE = extractBrowserPage.toString();

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** Decodes common HTML entities in fixture text and attributes. */
function decodeEntities(text) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
    if (code[0] !== '#') return named[code.toLowerCase()] ?? all;
    const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** Parses an HTML tag's attribute string into a lowercase map. */
function parseAttrs(raw) {
  const attrs = Object.create(null);
  const re = /([a-z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi;
  let m;
  while ((m = re.exec(raw))) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

/** Checks whether a node matches one compound selector (tag, #id, .class, [attr]). */
function matchesSimpleSelector(node, selector) {
  let rest = selector.trim();
  if (!rest) return false;
  const tagMatch = /^[a-z0-9-]+/i.exec(rest);
  if (tagMatch) {
    if (node.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest[0] === '#') {
      const m = /^#([a-z0-9_-]+)/i.exec(rest);
      if (!m || node.attrs.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '.') {
      const m = /^\.([a-z0-9_-]+)/i.exec(rest);
      if (!m || !node.classes.has(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '[') {
      const m = /^\[([a-z0-9_-]+)(?:(\*?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/i.exec(rest);
      if (!m) return false;
      const attrName = m[1].toLowerCase();
      if (!(attrName in node.attrs)) return false;
      if (m[2]) {
        const expected = m[3] ?? m[4] ?? m[5] ?? '';
        const actual = String(node.attrs[attrName] ?? '');
        if (m[2] === '*=' ? !actual.includes(expected) : actual !== expected) return false;
      }
      rest = rest.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

/** Checks whether a node matches any comma-separated simple selector. */
function matchesSelectorList(node, selectorList) {
  return selectorList.split(',').some((part) => matchesSimpleSelector(node, part));
}

/** Builds a minimal DOM-like tree from an HTML string for pure Node testing. */
function parseHtmlFixture(html) {
  const source = String(html ?? '');
  /** Creates a lightweight element node with query helpers. */
  const makeNode = (tagName, attrs, parent) => {
    const node = {
      tagName,
      attrs,
      classes: new Set(String(attrs.class || '').split(/\s+/).filter(Boolean)),
      children: [],
      parent,
      _texts: [],
      getAttribute(name) {
        const key = String(name).toLowerCase();
        return key in this.attrs ? this.attrs[key] : null;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.tagName && matchesSelectorList(cur, sel)) return cur;
          cur = cur.parent;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        /** Walks descendants in pre-order to collect selector matches. */
        const visit = (cur) => {
          for (const child of cur.children) {
            if (matchesSelectorList(child, sel)) out.push(child);
            visit(child);
          }
        };
        visit(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] ?? null;
      },
      get textContent() {
        return collectText(this, false);
      },
      get innerText() {
        return collectText(this, true);
      },
    };
    return node;
  };

  /** Collects text inside a node, optionally skipping script and style blocks. */
  const collectText = (node, visibleOnly) => {
    if (visibleOnly && (node.tagName === 'SCRIPT' || node.tagName === 'STYLE' || node.tagName === 'NOSCRIPT')) return '';
    let out = node._texts.join('');
    for (const child of node.children) out += collectText(child, visibleOnly);
    return out;
  };

  const root = makeNode('#ROOT', Object.create(null), null);
  const stack = [root];
  let pos = 0;

  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) {
      stack[stack.length - 1]._texts.push(decodeEntities(source.slice(pos)));
      break;
    }
    if (lt > pos) {
      stack[stack.length - 1]._texts.push(decodeEntities(source.slice(pos, lt)));
    }
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      pos = end === -1 ? source.length : end + 3;
      continue;
    }
    const gt = source.indexOf('>', lt + 1);
    if (gt === -1) break;
    const rawTag = source.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!rawTag || rawTag.startsWith('!')) continue;
    if (rawTag.startsWith('/')) {
      const closeTag = rawTag.slice(1).trim().toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const nameMatch = /^([a-z0-9:-]+)/i.exec(tagBody);
    if (!nameMatch) continue;
    const tagName = nameMatch[1].toUpperCase();
    const attrs = parseAttrs(tagBody.slice(nameMatch[0].length));
    const parent = stack[stack.length - 1];
    const node = makeNode(tagName, attrs, parent);
    parent.children.push(node);

    if (tagName === 'SCRIPT' || tagName === 'STYLE') {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const m = closeRe.exec(source.slice(pos));
      if (m) {
        node._texts.push(source.slice(pos, pos + m.index));
        pos += m.index + m[0].length;
      } else {
        node._texts.push(source.slice(pos));
        pos = source.length;
      }
      continue;
    }
    if (!selfClosing && !VOID_TAGS.has(tagName.toLowerCase())) {
      stack.push(node);
    }
  }

  const titleEl = root.querySelector('title');
  const bodyEl = root.querySelector('body') ?? root;
  return {
    title: titleEl ? titleEl.textContent : '',
    body: bodyEl,
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    querySelector: (sel) => root.querySelector(sel),
  };
}

/**
 * Extracts chapters and verification state from a raw HTML string and page URL.
 * Input: HTML text and the page's https URL. Result: `{ blocked, reason, title, chapters }`.
 */
export function extractChaptersFromHtml(html, pageUrl) {
  return extractBrowserPage(parseHtmlFixture(html), pageUrl);
}
