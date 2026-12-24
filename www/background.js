// =====================================
// Custom Library Background (Device-local)
// =====================================
(function () {
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_PIXELS = 50_000_000;
  const MAX_LONG_SIDE = 2560;
  const DB_NAME = "manga-toshokan-prefs";
  const STORE_NAME = "settings";
  const RECORD_KEY = "background-image";
  const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

  // Inspect leading bytes rather than trusting file extensions or MIME labels.
  function inspectImageHeader(bytes) {
    if (!bytes || bytes.length === 0) return { ok: false, reason: "That file is empty." };
    const head = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, Math.min(bytes.length, 512)))
      .replace(/^\uFEFF/, "")
      .trimStart()
      .toLowerCase();
    if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
      return { ok: false, reason: "SVG images are not supported. Choose a JPEG, PNG, or WebP image." };
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { ok: true, mime: "image/jpeg" };
    }
    if (bytes.length >= 8 &&
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
      return { ok: true, mime: "image/png" };
    }
    if (bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return { ok: true, mime: "image/webp" };
    }
    return { ok: false, reason: "Choose a JPEG, PNG, or WebP image." };
  }

  function computeTargetSize(width, height, maxLongSide = MAX_LONG_SIDE) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    const longSide = Math.max(width, height);
    const scale = longSide > maxLongSide ? maxLongSide / longSide : 1;
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }

  function createBackgroundStore(idb = globalThis.indexedDB) {
    function openDb() {
      return new Promise((resolve, reject) => {
        if (!idb || typeof idb.open !== "function") {
          const err = new Error("IndexedDB unavailable");
          err.name = "UnavailableError";
          return reject(err);
        }
        const req = idb.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("Failed to open storage"));
        req.onblocked = () => reject(new Error("Storage blocked"));
      });
    }

    async function run(mode, fn) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        let result;
        tx.oncomplete = () => { db.close?.(); resolve(result); };
        tx.onerror = () => { db.close?.(); reject(tx.error || new Error("Storage transaction failed")); };
        tx.onabort = () => { db.close?.(); reject(tx.error || new Error("Storage transaction aborted")); };
        const req = fn(tx.objectStore(STORE_NAME));
        if (req) {
          req.onsuccess = () => { result = req.result; };
        }
      });
    }

    return {
      load: () => run("readonly", store => store.get(RECORD_KEY)),
      save: (blob) => run("readwrite", store => store.put(blob, RECORD_KEY)),
      remove: () => run("readwrite", store => store.delete(RECORD_KEY)),
    };
  }

  function createBackgroundController({
    store,
    decodeAndReencode,
    validateStoredBlob,
    createObjectURL,
    revokeObjectURL,
    setCssUrl,
    requestPersist = () => {},
    onStateChange = () => {},
    onFinishInit = () => {},
  }) {
    let activeUrl = null;
    let hasCustom = false;
    let seq = 0;
    let resetting = false;

    function applyBlob(blob) {
      const nextUrl = createObjectURL(blob);
      if (typeof nextUrl !== "string" || !nextUrl.startsWith("blob:")) {
        if (typeof nextUrl === "string") revokeObjectURL(nextUrl);
        throw new Error("Invalid background URL");
      }
      const prevUrl = activeUrl;
      activeUrl = nextUrl;
      hasCustom = true;
      setCssUrl(nextUrl);
      if (prevUrl) revokeObjectURL(prevUrl);
    }

    function clearVisual() {
      const prevUrl = activeUrl;
      activeUrl = null;
      hasCustom = false;
      setCssUrl(null);
      if (prevUrl) revokeObjectURL(prevUrl);
    }

    function mapError(err) {
      if (!err) return "Couldn’t update the background image.";
      if (err.name === "QuotaExceededError") return "Not enough storage space to save this image.";
      if (err.name === "UnavailableError") return "Background storage is unavailable in this browser.";
      if (err.userMessage) return err.userMessage;
      return "Couldn’t use that file. Choose a valid JPEG, PNG, or WebP image.";
    }

    async function init() {
      const mySeq = seq;
      try {
        const stored = await store.load();
        if (mySeq !== seq) return;
        if (!stored) {
          onStateChange({ busy: false, hasCustom: false, message: "", isError: false });
          return;
        }
        const ok = await validateStoredBlob(stored);
        if (mySeq !== seq) return;
        if (!ok) {
          await store.remove().catch(() => {});
          clearVisual();
          onStateChange({ busy: false, hasCustom: false, message: "", isError: false });
          return;
        }
        applyBlob(stored);
        onStateChange({ busy: false, hasCustom: true, message: "", isError: false });
      } catch {
        if (mySeq !== seq) return;
        clearVisual();
        onStateChange({ busy: false, hasCustom: false, message: "", isError: false });
      } finally {
        onFinishInit();
      }
    }

    async function pickFile(file) {
      if (!file) return false;
      const mySeq = ++seq;
      resetting = false;
      onStateChange({ busy: true, hasCustom, message: "Checking image…", isError: false });
      try {
        const encoded = await decodeAndReencode(file);
        if (mySeq !== seq) return false;
        onStateChange({ busy: true, hasCustom, message: "Saving background…", isError: false });
        await store.save(encoded);
        if (mySeq !== seq) return false;
        applyBlob(encoded);
        Promise.resolve().then(() => requestPersist()).catch(() => {});
        onStateChange({ busy: false, hasCustom: true, message: "Background image saved.", isError: false });
        return true;
      } catch (err) {
        if (mySeq !== seq) return false;
        onStateChange({ busy: false, hasCustom, message: mapError(err), isError: true });
        return false;
      }
    }

    async function resetToDefault() {
      if (resetting) return false;
      resetting = true;
      const mySeq = ++seq;
      onStateChange({ busy: true, hasCustom, message: "Restoring default background…", isError: false });
      try {
        await store.remove();
        if (mySeq !== seq) return false;
        clearVisual();
        onStateChange({ busy: false, hasCustom: false, message: "Using default background.", isError: false });
        return true;
      } catch (err) {
        if (mySeq !== seq) return false;
        onStateChange({ busy: false, hasCustom, message: mapError(err), isError: true });
        return false;
      } finally {
        resetting = false;
      }
    }

    return {
      init,
      pickFile,
      resetToDefault,
      hasCustom: () => hasCustom,
      activeUrl: () => activeUrl,
    };
  }

  function userError(message) {
    const err = new Error(message);
    err.userMessage = message;
    return err;
  }

  function createBackgroundProcessor({ readHeaderBytes, decodeSource, encodeToBlob }) {
    async function decodeAndReencode(file) {
      if (!file || typeof file.size !== "number" || file.size <= 0) {
        throw userError("That file is empty.");
      }
      if (file.size > MAX_FILE_BYTES) {
        throw userError("Image must be 20 MB or smaller.");
      }
      const header = inspectImageHeader(await readHeaderBytes(file));
      if (!header.ok) {
        throw userError(header.reason);
      }
      let decoded;
      try {
        decoded = await decodeSource(file);
        const { width, height } = decoded || {};
        if (!width || !height || width * height > MAX_PIXELS) {
          throw userError(
            width && height ? "Image is too large (over 50 megapixels)." : "That file couldn’t be decoded as an image."
          );
        }
        const target = computeTargetSize(width, height, MAX_LONG_SIDE);
        if (!target) throw userError("That file couldn’t be decoded as an image.");
        const outMime = header.mime === "image/jpeg" ? "image/jpeg" : "image/webp";
        const encoded = await encodeToBlob(decoded.source, target.width, target.height, outMime);
        if (!encoded || !ALLOWED_TYPES.has(encoded.type)) {
          throw userError("Couldn’t encode that image.");
        }
        return encoded;
      } finally {
        decoded?.close?.();
      }
    }

    async function validateStoredBlob(blob) {
      if (!blob || typeof blob.size !== "number" || blob.size <= 0 || blob.size > MAX_FILE_BYTES) {
        return false;
      }
      const header = inspectImageHeader(await readHeaderBytes(blob));
      if (!header.ok) return false;
      let decoded;
      try {
        decoded = await decodeSource(blob);
        return !!(decoded && decoded.width > 0 && decoded.height > 0 && decoded.width * decoded.height <= MAX_PIXELS);
      } catch {
        return false;
      } finally {
        decoded?.close?.();
      }
    }

    return { decodeAndReencode, validateStoredBlob };
  }

  if (typeof module !== "undefined" && module.exports && typeof window === "undefined") {
    module.exports = {
      MAX_FILE_BYTES,
      MAX_PIXELS,
      MAX_LONG_SIDE,
      inspectImageHeader,
      computeTargetSize,
      createBackgroundStore,
      createBackgroundProcessor,
      createBackgroundController,
    };
    return;
  }

  const root = document.documentElement;
  root.dataset.bgLoading = "1";
  const finishInit = () => { delete root.dataset.bgLoading; };
  const initTimer = setTimeout(finishInit, 250);

  async function readHeaderBytes(blob) {
    const slice = blob.slice(0, 512);
    if (typeof slice.arrayBuffer === "function") {
      return new Uint8Array(await slice.arrayBuffer());
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.onerror = () => reject(reader.error || new Error("Read failed"));
      reader.readAsArrayBuffer(slice);
    });
  }

  async function decodeSource(blob) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
        return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
      } catch {
        // Fall through to <img> decoding if options/bitmap fails cleanly.
      }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(userError("That file couldn’t be decoded as an image."));
        el.src = url;
      });
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function encodeToBlob(source, width, height, outMime) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw userError("Couldn’t process the image on this device.");
    ctx.drawImage(source, 0, 0, width, height);
    const encode = (mime, quality) => new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    return (await encode(outMime, 0.9)) || (await encode("image/png"));
  }

  const { decodeAndReencode, validateStoredBlob } = createBackgroundProcessor({
    readHeaderBytes,
    decodeSource,
    encodeToBlob,
  });

  const ui = {
    panel: null,
    input: null,
    chooseBtn: null,
    resetBtn: null,
    status: null,
  };
  let latestState = { busy: false, hasCustom: false, message: "", isError: false };

  function renderBgState(state) {
    latestState = state;
    if (!ui.panel) return;
    ui.panel.setAttribute("aria-busy", String(!!state.busy));
    if (ui.resetBtn) {
      ui.resetBtn.classList.toggle("hidden", !state.hasCustom);
      ui.resetBtn.disabled = !!state.busy;
    }
    if (ui.status) {
      ui.status.textContent = state.message || "";
      if (state.isError) ui.status.dataset.state = "error";
      else delete ui.status.dataset.state;
    }
  }

  const controller = createBackgroundController({
    store: createBackgroundStore(),
    decodeAndReencode,
    validateStoredBlob,
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    setCssUrl: (url) => {
      if (url) root.style.setProperty("--custom-bg", `url("${url}")`);
      else root.style.removeProperty("--custom-bg");
    },
    requestPersist: () => navigator.storage?.persist?.(),
    onStateChange: renderBgState,
    onFinishInit: () => {
      clearTimeout(initTimer);
      finishInit();
    },
  });

  function wireSidebar() {
    ui.panel = document.getElementById("bgPanel");
    ui.input = document.getElementById("bgFileInput");
    ui.chooseBtn = document.getElementById("bgChooseBtn");
    ui.resetBtn = document.getElementById("bgResetBtn");
    ui.status = document.getElementById("bgStatus");
    if (!ui.panel || !ui.input || !ui.chooseBtn || !ui.resetBtn) return;

    ui.chooseBtn.onclick = () => ui.input.click();
    ui.input.onchange = () => {
      const file = ui.input.files && ui.input.files[0];
      ui.input.value = "";
      if (file) controller.pickFile(file);
    };
    ui.resetBtn.onclick = () => controller.resetToDefault();
    renderBgState(latestState);
  }

  controller.init();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireSidebar, { once: true });
  } else {
    wireSidebar();
  }
})();
