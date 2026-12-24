const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  MAX_FILE_BYTES,
  MAX_PIXELS,
  MAX_LONG_SIDE,
  inspectImageHeader,
  computeTargetSize,
  createBackgroundStore,
  createBackgroundProcessor,
  createBackgroundController,
} = require("../../www/background.js");

const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_HEADER = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeFakeIdb({ initial = undefined, saveError = null, completeAsync = false } = {}) {
  let stored = initial;
  const events = [];
  const idb = {
    open() {
      const req = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction(_name, mode) {
            const tx = { error: null };
            const store = {
              get() {
                const r = {};
                queueMicrotask(() => {
                  r.result = stored;
                  r.onsuccess?.();
                  tx.oncomplete?.();
                });
                return r;
              },
              put(val) {
                events.push(`put:${mode}`);
                const finish = () => {
                  if (saveError) {
                    tx.error = saveError;
                    tx.onabort?.();
                    return;
                  }
                  stored = val;
                  events.push("tx.complete");
                  tx.oncomplete?.();
                };
                if (completeAsync) setTimeout(finish, 0);
                else queueMicrotask(finish);
                return {};
              },
              delete() {
                events.push(`delete:${mode}`);
                queueMicrotask(() => {
                  stored = undefined;
                  events.push("tx.complete");
                  tx.oncomplete?.();
                });
                return {};
              },
            };
            return store && Object.assign(tx, { objectStore: () => store });
          },
        };
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { idb, events, getStored: () => stored };
}

test("inspectImageHeader and computeTargetSize validate raster headers, SVG, and 2560px scaling", () => {
  assert.deepEqual(inspectImageHeader(JPEG_HEADER), { ok: true, mime: "image/jpeg" });
  assert.deepEqual(inspectImageHeader(PNG_HEADER), { ok: true, mime: "image/png" });
  assert.deepEqual(inspectImageHeader(WEBP_HEADER), { ok: true, mime: "image/webp" });

  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(inspectImageHeader(svgBytes).ok, false);
  assert.match(inspectImageHeader(svgBytes).reason, /SVG/);

  const xmlSvg = new TextEncoder().encode('  <?xml version="1.0"?><svg></svg>');
  assert.equal(inspectImageHeader(xmlSvg).ok, false);

  const gifBytes = new TextEncoder().encode("GIF89a...");
  assert.equal(inspectImageHeader(gifBytes).ok, false);

  assert.deepEqual(computeTargetSize(4000, 2000, MAX_LONG_SIDE), { width: 2560, height: 1280 });
  assert.deepEqual(computeTargetSize(1500, 3000, MAX_LONG_SIDE), { width: 1280, height: 2560 });
  assert.deepEqual(computeTargetSize(1920, 1080, MAX_LONG_SIDE), { width: 1920, height: 1080 });
  assert.equal(computeTargetSize(0, 100), null);
});

test("processor rejects empty, >20MB, SVG, non-image, undecodable, and >50MP files, and re-encodes valid images", async () => {
  const encodedDims = [];
  const processor = createBackgroundProcessor({
    readHeaderBytes: async (file) => file.header,
    decodeSource: async (file) => {
      if (file.failDecode) throw new Error("decode failed");
      return { source: file, width: file.width, height: file.height, close: () => {} };
    },
    encodeToBlob: async (_src, w, h, mime) => {
      encodedDims.push({ w, h, mime });
      return { size: 123, type: mime, header: JPEG_HEADER };
    },
  });

  await assert.rejects(() => processor.decodeAndReencode({ size: 0, header: JPEG_HEADER }), /empty/);
  await assert.rejects(() => processor.decodeAndReencode({ size: MAX_FILE_BYTES + 1, header: JPEG_HEADER }), /20 MB/);
  await assert.rejects(
    () => processor.decodeAndReencode({ size: 100, header: new TextEncoder().encode("<svg></svg>") }),
    /SVG/
  );
  await assert.rejects(
    () => processor.decodeAndReencode({ size: 100, header: new TextEncoder().encode("plain text") }),
    /JPEG, PNG, or WebP/
  );
  await assert.rejects(
    () => processor.decodeAndReencode({ size: 100, header: JPEG_HEADER, failDecode: true }),
    /decode failed/
  );
  await assert.rejects(
    () => processor.decodeAndReencode({ size: 100, header: JPEG_HEADER, width: 8000, height: 7000 }),
    /50 megapixels/
  );

  assert.ok(8000 * 7000 > MAX_PIXELS);
  const out = await processor.decodeAndReencode({ size: 1000, header: PNG_HEADER, width: 4000, height: 2000 });
  assert.equal(out.type, "image/webp");
  assert.deepEqual(encodedDims.at(-1), { w: 2560, h: 1280, mime: "image/webp" });
});

test("save-then-apply order waits for IndexedDB transaction completion and calls storage.persist", async () => {
  const order = [];
  let urlCounter = 0;
  let persisted = 0;
  const fake = makeFakeIdb({ completeAsync: true });
  const rawStore = createBackgroundStore(fake.idb);
  const store = {
    load: () => rawStore.load(),
    async save(blob) {
      order.push("save:start");
      await rawStore.save(blob);
      order.push("save:complete");
    },
    remove: () => rawStore.remove(),
  };

  const ctrl = createBackgroundController({
    store,
    decodeAndReencode: async (file) => {
      order.push("encode");
      return { size: file.size, type: "image/jpeg" };
    },
    validateStoredBlob: async () => true,
    createObjectURL: () => { order.push("createObjectURL"); return `blob:mock/${++urlCounter}`; },
    revokeObjectURL: (u) => order.push(`revoke:${u}`),
    setCssUrl: (u) => order.push(`css:${u}`),
    requestPersist: () => { persisted++; order.push("persist"); },
    onStateChange: (s) => { if (s.message) order.push(`msg:${s.message}`); },
  });

  await ctrl.init();
  const ok = await ctrl.pickFile({ size: 500 });
  assert.equal(ok, true);
  assert.equal(ctrl.hasCustom(), true);
  assert.equal(ctrl.activeUrl(), "blob:mock/1");
  assert.equal(persisted, 1);

  assert.ok(order.indexOf("save:complete") > order.indexOf("save:start"));
  assert.ok(order.indexOf("createObjectURL") > order.indexOf("save:complete"));
  assert.ok(order.indexOf("css:blob:mock/1") > order.indexOf("createObjectURL"));
  assert.ok(order.indexOf("msg:Background image saved.") > order.indexOf("css:blob:mock/1"));
});

test("failure during decode or quota/unavailable storage keeps the old background intact", async () => {
  let urlCounter = 0;
  const revoked = [];
  let cssUrl = null;
  const states = [];
  const quotaErr = new Error("Quota exceeded");
  quotaErr.name = "QuotaExceededError";

  let failSave = null;
  const ctrl = createBackgroundController({
    store: {
      load: async () => null,
      save: async () => { if (failSave) throw failSave; },
      remove: async () => {},
    },
    decodeAndReencode: async (f) => {
      if (f.bad) {
        const err = new Error("Bad file");
        err.userMessage = "SVG images are not supported.";
        throw err;
      }
      return { size: 100 };
    },
    validateStoredBlob: async () => true,
    createObjectURL: () => `blob:mock/${++urlCounter}`,
    revokeObjectURL: (u) => revoked.push(u),
    setCssUrl: (u) => { cssUrl = u; },
    onStateChange: (s) => states.push(s),
  });

  await ctrl.init();
  assert.equal(await ctrl.pickFile({ size: 100 }), true);
  assert.equal(ctrl.activeUrl(), "blob:mock/1");
  assert.equal(cssUrl, "blob:mock/1");

  // Validation failure keeps old background.
  assert.equal(await ctrl.pickFile({ bad: true }), false);
  assert.equal(ctrl.activeUrl(), "blob:mock/1");
  assert.equal(cssUrl, "blob:mock/1");
  assert.deepEqual(revoked, []);
  assert.equal(states.at(-1).isError, true);

  // Quota failure (including via createBackgroundStore) keeps old background.
  const quotaIdb = makeFakeIdb({ saveError: quotaErr });
  await assert.rejects(() => createBackgroundStore(quotaIdb.idb).save({ size: 10 }), /Quota exceeded/);
  failSave = quotaErr;
  assert.equal(await ctrl.pickFile({ size: 200 }), false);
  assert.equal(ctrl.activeUrl(), "blob:mock/1");
  assert.match(states.at(-1).message, /storage space/i);

  // Unavailable IndexedDB.
  await assert.rejects(() => createBackgroundStore(undefined).load(), /unavailable/i);
  const unavailErr = new Error("Unavailable");
  unavailErr.name = "UnavailableError";
  failSave = unavailErr;
  assert.equal(await ctrl.pickFile({ size: 200 }), false);
  assert.match(states.at(-1).message, /unavailable/i);
  assert.equal(ctrl.activeUrl(), "blob:mock/1");
});

test("corrupt stored blob on startup falls back to default and removes corrupt entry without blocking", async () => {
  const fake = makeFakeIdb({ initial: { size: 42, corrupt: true } });
  const store = createBackgroundStore(fake.idb);
  let finished = 0;
  let cssUrl = "unchanged";

  const ctrl = createBackgroundController({
    store,
    decodeAndReencode: async (f) => f,
    validateStoredBlob: async () => false,
    createObjectURL: () => "blob:mock/should-not-happen",
    revokeObjectURL: () => {},
    setCssUrl: (u) => { cssUrl = u; },
    onFinishInit: () => { finished++; },
  });

  await ctrl.init();
  assert.equal(finished, 1);
  assert.equal(ctrl.hasCustom(), false);
  assert.equal(cssUrl, null);
  assert.equal(fake.getStored(), undefined);
});

test("replacing and resetting background revokes old object URLs and blocks double reset", async () => {
  let urlCounter = 0;
  const revoked = [];
  let cssUrl = null;
  const removeGate = deferred();
  let removeCalls = 0;

  const ctrl = createBackgroundController({
    store: {
      load: async () => null,
      save: async () => {},
      remove: () => { removeCalls++; return removeGate.promise; },
    },
    decodeAndReencode: async (f) => f,
    validateStoredBlob: async () => true,
    createObjectURL: () => `blob:mock/${++urlCounter}`,
    revokeObjectURL: (u) => revoked.push(u),
    setCssUrl: (u) => { cssUrl = u; },
  });

  await ctrl.pickFile({ size: 10 });
  assert.equal(cssUrl, "blob:mock/1");

  await ctrl.pickFile({ size: 20 });
  assert.equal(cssUrl, "blob:mock/2");
  assert.deepEqual(revoked, ["blob:mock/1"]);

  const firstReset = ctrl.resetToDefault();
  const secondReset = ctrl.resetToDefault();
  assert.equal(await secondReset, false);
  assert.equal(removeCalls, 1);
  removeGate.resolve();
  assert.equal(await firstReset, true);
  assert.equal(cssUrl, null);
  assert.equal(ctrl.hasCustom(), false);
  assert.deepEqual(revoked, ["blob:mock/1", "blob:mock/2"]);
});

test("quick double choice applies only the last selected image", async () => {
  const firstEncode = deferred();
  const secondEncode = deferred();
  const saved = [];
  let cssUrl = null;
  let urlCounter = 0;

  const ctrl = createBackgroundController({
    store: {
      load: async () => null,
      save: async (b) => saved.push(b.id),
      remove: async () => {},
    },
    decodeAndReencode: (f) => (f.id === "first" ? firstEncode.promise : secondEncode.promise),
    validateStoredBlob: async () => true,
    createObjectURL: () => `blob:mock/${++urlCounter}`,
    revokeObjectURL: () => {},
    setCssUrl: (u) => { cssUrl = u; },
  });

  const p1 = ctrl.pickFile({ id: "first" });
  const p2 = ctrl.pickFile({ id: "second" });
  secondEncode.resolve({ id: "second", size: 50 });
  firstEncode.resolve({ id: "first", size: 50 });

  assert.equal(await p2, true);
  assert.equal(await p1, false);
  assert.deepEqual(saved, ["second"]);
  assert.equal(cssUrl, "blob:mock/1");
});

test("background sidebar markup, CSS custom property, input reset, and service worker CORE entry match spec", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../www/index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../../www/style.css"), "utf8");
  const sw = fs.readFileSync(path.join(__dirname, "../../www/service-worker.js"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "../../www/background.js"), "utf8");

  assert.match(html, /<script src="background\.js\?v=10"><\/script>/);
  assert.match(html, /Background image/);
  assert.match(html, /id="bgFileInput"[^>]*type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(html, /id="bgChooseBtn"[^>]*>Choose image</);
  assert.match(html, /id="bgResetBtn"[^>]*hidden[^>]*>Use default</);
  assert.match(html, /id="bgStatus"[^>]*role="status"/);

  assert.match(sw, /"background\.js\?v=10"/);
  assert.match(css, /var\(--custom-bg, url\('bg-landscape\.jpg'\)\)/);
  assert.match(css, /background-size:\s*cover;/);
  assert.match(js, /ui\.input\.value = ""/);
});
