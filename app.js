// Mood Minute - app logic (English only)

// Mood Minute - IndexedDB helper (English only)
const DB_NAME = "mood_minute_db";
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains("entries")) {
        const store = db.createObjectStore("entries", { keyPath: "id" });
        store.createIndex("by_time", "time", { unique: false });
      }

      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, storeName, mode = "readonly") {
  const t = db.transaction(storeName, mode);
  return { store: t.objectStore(storeName), done: new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }) };
}

async function putEntry(entry) {
  const db = await openDb();
  const { store, done } = tx(db, "entries", "readwrite");
  store.put(entry);
  await done;
  db.close();
}

async function getEntries({ since = 0, limit = 5000 } = {}) {
  const db = await openDb();
  const { store } = tx(db, "entries");
  const index = store.index("by_time");

  return new Promise((resolve, reject) => {
    const out = [];
    const range = IDBKeyRange.lowerBound(since);
    const req = index.openCursor(range, "prev");
    req.onsuccess = () => {
      const cur = req.result;
      if (cur && out.length < limit) {
        out.push(cur.value);
        cur.continue();
      } else {
        db.close();
        resolve(out);
      }
    };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function deleteAll() {
  const db = await openDb();
  await Promise.all([
    new Promise((res, rej) => { const t = db.transaction("entries", "readwrite"); t.objectStore("entries").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }),
    new Promise((res, rej) => { const t = db.transaction("settings", "readwrite"); t.objectStore("settings").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }),
  ]);
  db.close();
}

async function setSetting(key, value) {
  const db = await openDb();
  const { store, done } = tx(db, "settings", "readwrite");
  store.put({ key, value });
  await done;
  db.close();
}

async function getSetting(key, fallback = null) {
  const db = await openDb();
  const { store } = tx(db, "settings");
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => { db.close(); resolve(req.result ? req.result.value : fallback); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function exportAll() {
  const entries = await getEntries({ since: 0, limit: 100000 });
  const db = await openDb();
  const { store } = tx(db, "settings");
  const settings = await new Promise((resolve, reject) => {
    const out = {};
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) {
        out[cur.value.key] = cur.value.value;
        cur.continue();
      } else {
        resolve(out);
      }
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return { version: 1, exportedAt: Date.now(), entries, settings };
}

async function importAll(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Invalid import file.");
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  const settings = payload.settings && typeof payload.settings === "object" ? payload.settings : {};

  const db = await openDb();
  const t1 = db.transaction("entries", "readwrite");
  const s1 = t1.objectStore("entries");
  for (const e of entries) s1.put(e);

  const t2 = db.transaction("settings", "readwrite");
  const s2 = t2.objectStore("settings");
  for (const [k, v] of Object.entries(settings)) s2.put({ key: k, value: v });

  await Promise.all([
    new Promise((res, rej) => { t1.oncomplete = () => res(); t1.onerror = () => rej(t1.error); t1.onabort = () => rej(t1.error); }),
    new Promise((res, rej) => { t2.oncomplete = () => res(); t2.onerror = () => rej(t2.error); t2.onabort = () => rej(t2.error); }),
  ]);
  db.close();
}


const EMOTIONS = [
  "آرام", "راضی", "خوشحال", "قدردان", "امیدوار", "هیجان‌زده", "مغرور", "سبک‌شده", "غمگین", "تنها", "ناامیدشده", "گناهکار", "شرمسار", "بی‌امید", "عصبانی", "کلافه", "کلافه از نتیجه", "حسود", "دلخور", "مضطرب", "استرس‌دار", "زیر فشار", "ترسیده", "ناامن", "خسته", "کسل", "بی‌حس", "سردرگم", "متمرکز"
];

const TRIGGERS = [
  "کار", "خانواده", "پارتنر", "دوستان", "سلامت", "خواب", "غذا", "ورزش", "پول", "شبکه‌های اجتماعی", "خبرها", "رفت‌وآمد", "درس", "درگیری", "موفقیت"
];

const TA_ROLES = [
  "بالغ",
  "والد حمایتگر",
  "والد نقاد",
  "کودک آزاد",
  "کودک سازگار",
  "کودک سرکش"
];

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const toastEl = $("#toast");

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

function setText(sel, val) {
  try {
    const el = $(sel);
    if (el) el.textContent = String(val);
  } catch {}
}

function showFatalError(msg) {
  try {
    const box = document.querySelector("#fatalError");
    const text = document.querySelector("#fatalErrorText");
    if (box && text) {
      text.textContent = msg;
      box.hidden = false;
    }
  } catch {}
}

window.addEventListener("error", (e) => {
  const msg = (e && e.message) ? e.message : "Unknown error";
  showFatalError(msg);
});

window.addEventListener("unhandledrejection", (e) => {
  let msg = "Unhandled promise rejection";
  try {
    if (e && e.reason) msg = (e.reason.message ? e.reason.message : String(e.reason));
  } catch {}
  showFatalError(msg);
});

function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" });
}

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

function makeId() {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {}
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

let deferredPrompt = null;
let reminderTimer = null;
let session = null;
let taRole = "بالغ";
let emotionDetails = {}; // name -> {name, thought, feeling, physiology, action}

async function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  } catch (err) {
    console.warn("SW registration failed", err);
  }
}

function updateOnlineUI() {
  const pill = $("#offlinePill");
  const label = $("#offlineLabel");
  const dot = pill.querySelector(".dot");
  if (navigator.onLine) {
    label.textContent = "Online";
    dot.style.background = "#10b981";
  } else {
    label.textContent = "Offline";
    dot.style.background = "#f59e0b";
  }
}

function renderEmotionGrid() {
  const grid = $("#emotionGrid");
  grid.innerHTML = "";
  for (const name of EMOTIONS) {
    const row = document.createElement("div");
    row.className = "emotion-item";
    row.setAttribute("data-name", name);

    const top = document.createElement("div");
    top.className = "emotion-item__top";

    const left = document.createElement("div");
    left.className = "emotion-item__left";

    const cb = document.createElement("input");
    cb.className = "emotion-item__check";
    cb.type = "checkbox";
    cb.checked = false;

    const title = document.createElement("span");
    title.className = "emotion-item__name";
    title.textContent = name;

    left.appendChild(cb);
    left.appendChild(title);

    const actions = document.createElement("div");
    actions.className = "emotion-item__actions";

    const detailsBtn = document.createElement("button");
    detailsBtn.type = "button";
    detailsBtn.className = "emotion-mini-btn";
    detailsBtn.textContent = "۴ وجه";
    detailsBtn.setAttribute("aria-expanded", "false");
    actions.appendChild(detailsBtn);

    top.appendChild(left);
    top.appendChild(actions);

    const facets = document.createElement("div");
    facets.className = "emotion-facets";
    facets.setAttribute("aria-label", "Emotion facets");

    function ensureRecord() {
      if (!emotionDetails[name]) {
        emotionDetails[name] = { name: name, thought: "", feeling: "", physiology: "", action: "" };
      }
    }

    function facetField(label, key, placeholder) {
      const wrap = document.createElement("div");
      wrap.className = "emotion-facet";

      const l = document.createElement("div");
      l.className = "emotion-facet__label";
      l.textContent = label;

      const input = document.createElement("textarea");
      input.className = "emotion-facet__input";
      input.rows = 2;
      input.placeholder = placeholder || "";
      input.maxLength = 220;

      input.addEventListener("input", () => {
        ensureRecord();
        emotionDetails[name][key] = (input.value || "").trim();
      });

      wrap.appendChild(l);
      wrap.appendChild(input);
      return { wrap, input };
    }

    const fThought = facetField("فکر", "thought", "مثلاً: «من دارم خراب می‌کنم»");
    const fFeeling = facetField("احساس", "feeling", "اختیاری: دقیق‌تر/ترکیبی (مثلاً: نگرانی + شرم)");
    const fPhys = facetField("فیزیولوژی", "physiology", "مثلاً: تپش قلب، گرفتگی، سنگینی");
    const fAction = facetField("عمل", "action", "مثلاً: عقب‌نشینی، بحث، اجتناب، اقدام");

    facets.appendChild(fThought.wrap);
    facets.appendChild(fFeeling.wrap);
    facets.appendChild(fPhys.wrap);
    facets.appendChild(fAction.wrap);

    function setFacetsOpen(open) {
      if (open) {
        facets.classList.add("emotion-facets--open");
        detailsBtn.setAttribute("aria-expanded", "true");
      } else {
        facets.classList.remove("emotion-facets--open");
        detailsBtn.setAttribute("aria-expanded", "false");
      }
    }

    function clearFacetInputs() {
      fThought.input.value = "";
      fFeeling.input.value = "";
      fPhys.input.value = "";
      fAction.input.value = "";
    }

    detailsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = detailsBtn.getAttribute("aria-expanded") === "true";
      setFacetsOpen(!isOpen);

      if (!cb.checked) {
        cb.checked = true;
        ensureRecord();
      }
    });

    left.addEventListener("click", (e) => {
      if (e.target === cb) return;
      cb.checked = !cb.checked;

      if (cb.checked) {
        ensureRecord();
      } else {
        delete emotionDetails[name];
        setFacetsOpen(false);
        clearFacetInputs();
      }
    });

    cb.addEventListener("change", () => {
      if (cb.checked) {
        ensureRecord();
      } else {
        delete emotionDetails[name];
        setFacetsOpen(false);
        clearFacetInputs();
      }
    });

    // Restore if rerendered
    if (emotionDetails[name]) {
      cb.checked = true;
      fThought.input.value = emotionDetails[name].thought || "";
      fFeeling.input.value = emotionDetails[name].feeling || "";
      fPhys.input.value = emotionDetails[name].physiology || "";
      fAction.input.value = emotionDetails[name].action || "";
    }

    row.appendChild(top);
    row.appendChild(facets);
    grid.appendChild(row);
  }
}

function renderTriggerChips() {
  const wrap = $("#triggerChips");
  wrap.innerHTML = "";
  for (const t of TRIGGERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip chip--subtle";
    btn.textContent = t;
    btn.addEventListener("click", () => {
      $("#triggerInput").value = t;
      toast("تریگر تنظیم شد");
    });
    wrap.appendChild(btn);
  }
}


function renderTaChips() {
  const wrap = $("#taChips");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const r of TA_ROLES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip chip--action";
    btn.textContent = r;
    btn.setAttribute("aria-pressed", String(r === taRole));
    btn.addEventListener("click", () => {
      taRole = r;
      // re-render selection state
      $$("#taChips .chip").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === taRole)));
      toast("نقش ثبت شد");
    });
    wrap.appendChild(btn);
  }
}

function getTaRole() {
  return taRole || "بالغ";
}

function selectedEmotions() {
  const out = [];
  for (const k in emotionDetails) {
    if (!emotionDetails.hasOwnProperty(k)) continue;
    const e = emotionDetails[k];
    if (e && e.name) {
      out.push({
        name: e.name,
        thought: e.thought || "",
        feeling: e.feeling || "",
        physiology: e.physiology || "",
        action: e.action || ""
      });
    }
  }
  out.sort((a,b) => EMOTIONS.indexOf(a.name) - EMOTIONS.indexOf(b.name));
  return out;
}

function refreshTaChipsSelection() {
  const wrap = document.querySelector("#taChips");
  if (!wrap) return;
  $$("#taChips .chip").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === taRole)));
}

function clearForm() {
  emotionDetails = {};
  renderEmotionGrid();
$("#situationTitle").value = "";
  $("#triggerInput").value = "";
  $("#appraisalInput").value = "";
  $("#factsInput").value = "";
  $("#intensity").value = "5";
  $("#engagement").value = "5";
  setText("#intensityLabel", "5");
  setText("#engagementLabel", "5");
  refreshTaChipsSelection();
}

function entryFromForm(ctx = {}) {
  const windowMin = Number($("#windowSelect").value || 60);
  const now = Date.now();
  const refEnd = typeof ctx.refEnd === "number" ? ctx.refEnd : now;
  const start = refEnd - windowMin * 60 * 1000;

  return {
    id: makeId(),
    time: now,
    refEnd,
    windowMin,
    start,
    end: refEnd,
    sessionId: ctx.sessionId || null,
    situationIndex: ctx.situationIndex || 1,
    situationCount: ctx.situationCount || 1,
    situationTitle: ($("#situationTitle").value || "").trim(),
    taRole: getTaRole(),
    emotions: selectedEmotions(),
    trigger: ($("#triggerInput").value || "").trim(),
    appraisal: ($("#appraisalInput").value || "").trim(),
    facts: ($("#factsInput").value || "").trim(),
    intensity: Number($("#intensity").value || 0),
    engagement: Number($("#engagement").value || 0)
  };
}

function validEntry(e) {
  if (!e.emotions || e.emotions.length === 0) return false;
  return true;
}

function itemEl(entry) {
  const el = document.createElement("div");
  el.className = "item";
  const title = `${fmtTime(entry.time)} · ${entry.windowMin}m`;
  const meta = entry.trigger ? entry.trigger : "بدون تریگر";
  const details = [];
  if (entry.appraisal) details.push(`برداشت: ${entry.appraisal}`);
  if (entry.facts) details.push(`واقعیت: ${entry.facts}`);

  // 4 facets per emotion (optional)
  try {
    const parts = [];
    const emos = entry.emotions || [];
    for (let i = 0; i < emos.length; i++) {
      const e = emos[i];
      if (!e || typeof e === "string") continue;
      const seg = [];
      if (e.thought) seg.push(`فکر: ${e.thought}`);
      if (e.feeling) seg.push(`احساس: ${e.feeling}`);
      if (e.physiology) seg.push(`فیزیولوژی: ${e.physiology}`);
      if (e.action) seg.push(`عمل: ${e.action}`);
      if (seg.length) parts.push(`${e.name}: ${seg.join(" | ")}`);
    }
    if (parts.length) details.push(parts.join(" · "));
  } catch {}

  details.push(`شدت: ${entry.intensity}/10 · درگیری: ${entry.engagement}/10`);

  el.innerHTML = `
    <div class="item__top">
      <div>
        <div class="item__title">${escapeHtml(title)}</div>
        <div class="item__meta">${escapeHtml(meta)}</div>
      </div>
      <div class="kbd">Tap</div>
    </div>
    <div class="item__chips"></div>
    <div class="item__detail" hidden></div>
  `;

  const chips = el.querySelector(".item__chips");
  for (const emo of (entry.emotions || []).slice(0, 10)) {
    const c = document.createElement("span");
    c.className = "chip chip--subtle";
    c.textContent = (typeof emo === "string") ? emo : (emo && emo.name ? emo.name : "");
    c.style.cursor = "default";
    c.setAttribute("aria-pressed", "false");
    chips.appendChild(c);
  }

  const detail = el.querySelector(".item__detail");
  detail.textContent = details.join(" · ");

  el.addEventListener("click", () => {
    detail.hidden = !detail.hidden;
  });

  return el;
}

function escapeHtml(s) {
  const str = String(s);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function refreshLists() {
  const entries = await getEntries({ since: 0, limit: 2000 });
  const today = todayKey();
  const todayList = $("#todayList");
  todayList.innerHTML = "";

  const todayEntries = entries.filter((e) => todayKey(e.time) === today).slice(0, 8);
  if (todayEntries.length === 0) {
    todayList.innerHTML = `<div class="muted tiny">امروز هنوز چیزی ثبت نشده.</div>`;
  } else {
    for (const e of todayEntries) todayList.appendChild(itemEl(e));
  }

  const historyList = $("#historyList");
  historyList.innerHTML = "";
  if (entries.length === 0) {
    historyList.innerHTML = `<div class="muted tiny">هیچ موردی پیدا نشد.</div>`;
  } else {
    for (const e of entries.slice(0, 200)) historyList.appendChild(itemEl(e));
  }

  const last = entries[0];
  setText("#lastSaved", last ? `Last saved: ${fmtTime(last.time)}` : "No entries yet.");
}

function filterEmotionGrid(q) {
  const query = (q || "").trim().toLowerCase();
  $$("#emotionGrid .emotion-item").forEach((row) => {
    const name = (row.getAttribute("data-name") || "").toLowerCase();
    const show = !query || name.includes(query);
    row.style.display = show ? "" : "none";
  });
}

async function renderInsights() {
  const now = Date.now();
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const entries = (await getEntries({ since: weekAgo, limit: 5000 })).filter((e) => e.time >= weekAgo);

  setText("#statEntries", String(entries.length));
  const avgInt = entries.length ? Math.round((entries.reduce((a, e) => a + (Number(e.intensity) || 0), 0) / entries.length) * 10) / 10 : 0;
  setText("#statIntensity", String(avgInt));

  const counts = new Map();
  for (const e of entries) {
    for (const emo of (e.emotions || [])) {
      const name = (typeof emo === "string") ? emo : (emo && emo.name ? emo.name : "");
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }

  const top = Array.from(counts.entries()).sort((a,b) => b[1] - a[1]).slice(0, 10);
  drawChart(top);
}

function drawChart(items) {
  const canvas = $("#chart");
  const ctx = canvas.getContext("2d");
  try { ctx.direction = "rtl"; } catch {}
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0,0,w,h);

  const pad = 40;
  const max = Math.max(1, ...items.map(([,v]) => v));
  const barW = items.length ? (w - pad*2) / items.length : (w - pad*2);

  // Background grid
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(255,255,255,0.04)";
  ctx.fillRect(0,0,w,h);

  // Axes
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, pad/2);
  ctx.lineTo(pad, h-pad);
  ctx.lineTo(w-pad/2, h-pad);
  ctx.stroke();

  // Bars (no explicit colors requested; use default fillStyle with alpha)
  ctx.fillStyle = "rgba(34,211,238,0.45)";
  ctx.font = "12px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  items.forEach(([label, val], i) => {
    const x = pad + i*barW + barW*0.12;
    const bw = barW*0.76;
    const bh = (h - pad*1.5) * (val / max);
    const y = (h - pad) - bh;

    ctx.fillRect(x, y, bw, bh);

    // value
    ctx.fillStyle = "rgba(231,238,252,0.85)";
    ctx.fillText(String(val), x + bw/2, y - 16);

    // label
    ctx.fillStyle = "rgba(151,166,198,0.9)";
    const short = label.length > 10 ? label.slice(0,10) + "…" : label;
    ctx.fillText(short, x + bw/2, h - pad + 8);

    ctx.fillStyle = "rgba(34,211,238,0.45)";
  });

  if (items.length === 0) {
    ctx.fillStyle = "rgba(151,166,198,0.9)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("در ۷ روز اخیر داده‌ای ثبت نشده.", w/2, h/2);
  }
}

function setActiveTab(name) {
  $$(".tab").forEach((t) => t.classList.toggle("tab--active", t.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.toggle("panel--active", p.id === `tab-${name}`));
}

function isTodayPlanMissing(settings) {
  const key = todayKey();
  return !settings || settings.dayKey !== key;
}

async function loadSettings() {
  const settings = await getSetting("settings", null);
  return settings || {
    dayKey: todayKey(),
    reminderInterval: 60,
    activeStart: 8,
    activeEnd: 22,
    remindersEnabled: false
  };
}

async function saveSettings(settings) {
  await setSetting("settings", settings);
}

async function refreshSettingsUI() {
  const s = await loadSettings();
  $("#reminderInterval").value = String((s.reminderInterval != null ? s.reminderInterval : 60));
  $("#activeStart").value = String((s.activeStart != null ? s.activeStart : 8));
  $("#activeEnd").value = String((s.activeEnd != null ? s.activeEnd : 22));
  $("#remindersEnabled").checked = Boolean(s.remindersEnabled);

  const windowMin = Number($("#windowSelect").value || 60);
  setText("#windowLabel", String(windowMin));

  const banner = $("#banner");
  banner.hidden = !isTodayPlanMissing(s);
}

function withinActiveHours(ts, startHour, endHour) {
  const d = new Date(ts);
  const h = d.getHours();
  if (startHour === endHour) return true;
  if (startHour < endHour) return h >= startHour && h < endHour;
  // overnight window
  return h >= startHour || h < endHour;
}

async function scheduleNextReminder() {
  clearTimeout(reminderTimer);
  reminderTimer = null;

  const s = await loadSettings();
  if (!s.remindersEnabled) return;

  const interval = clamp(Number(s.reminderInterval || 60), 15, 240);
  const now = Date.now();

  const next = computeNextTime(now, interval);
  const startHour = clamp(Number((s.activeStart != null ? s.activeStart : 8)), 0, 23);
  const endHour = clamp(Number((s.activeEnd != null ? s.activeEnd : 22)), 0, 23);

  // Find next time within active hours (max 48 attempts)
  let candidate = next;
  for (let i = 0; i < 48; i++) {
    if (withinActiveHours(candidate, startHour, endHour)) break;
    candidate += interval * 60 * 1000;
  }

  const delay = Math.max(1500, candidate - now);
  reminderTimer = setTimeout(async () => {
    await fireReminder();
    await scheduleNextReminder();
  }, delay);

  await setSetting("nextReminderAt", candidate);
}

function computeNextTime(now, intervalMin) {
  const d = new Date(now);
  const m = d.getMinutes();
  const s = d.getSeconds();
  const ms = d.getMilliseconds();
  const totalMin = d.getHours()*60 + m;
  const nextSlot = Math.ceil(totalMin / intervalMin) * intervalMin;
  const nextH = Math.floor(nextSlot / 60) % 24;
  const nextM = nextSlot % 60;

  const next = new Date(d);
  next.setHours(nextH, nextM, 0, 0);

  // If computed time is not in the future, jump by interval
  if (next.getTime() <= now + 5000) next.setTime(now + intervalMin*60*1000);
  // Normalize
  next.setSeconds(0, 0);
  return next.getTime();
}

async function fireReminder() {
  const title = "مود دقیقه‌ای";
  const body = "ثبت سریع: احساساتِ یک ساعت گذشته را ثبت کن.";
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg && "showNotification" in reg) {
      await reg.showNotification(title, { body, icon: "./icons/icon-192.png", tag: "mood-minute-checkin", renotify: true });
    } else if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, { body, icon: "./icons/icon-192.png", tag: "mood-minute-checkin" });
    }
  } catch (err) {
    console.warn("Notification failed", err);
  }
}

async function requestNotifPermission() {
  if (!("Notification" in window)) {
    toast("این مرورگر از نوتیفیکیشن پشتیبانی نمی‌کند.");
    return;
  }
  const res = await Notification.requestPermission();
  toast(`وضعیت مجوز نوتیف:  ${res}`);
}

async function updateStorageInfo() {
  const el = $("#storageInfo");
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      const used = est.usage ? Math.round(est.usage / 1024 / 1024) : 0;
      const quota = est.quota ? Math.round(est.quota / 1024 / 1024) : 0;
      el.textContent = `Storage: ${used}MB used / ${quota}MB quota`;
    } else {
      el.textContent = "فضای ذخیره‌سازی: پشتیبانی نمی‌شود";
    }
  } catch {
    el.textContent = "فضای ذخیره‌سازی: نامشخص";
  }
}

function wireTabs() {
  $$(".tab").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.tab;
      setActiveTab(name);
      if (name === "insights") await renderInsights();
      if (name === "settings") await updateStorageInfo();
    });
  });
}

function wireInstall() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $("#installBtn").hidden = false;
  });

  $("#installBtn").addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $("#installBtn").hidden = true;
  });
}


function readSituationCount() {
  const el = $("#situationCount");
  const raw = el && el.value ? el.value : "1";
  const n = Number(raw);
  return clamp(n, 1, 5);
}

function setSituationCountDisabled(disabled) {
  const el = $("#situationCount");
  if (el) el.disabled = disabled;
}

function updateSessionUI() {
  const pill = $("#sessionPill");
  const idxEl = $("#sessionIdx");
  const totalEl = $("#sessionTotal");
  const endBtn = $("#endSessionBtn");
  const saveBtn = $("#saveBtn");

  if (session && session.count > 1) {
    pill.hidden = false;
    endBtn.hidden = false;
    idxEl.textContent = String(session.idx);
    totalEl.textContent = String(session.count);
    setSituationCountDisabled(true);

    if (session.idx < session.count) {
      saveBtn.textContent = "ذخیره و بعدی";
    } else {
      saveBtn.textContent = "ذخیره و پایان";
    }
  } else {
    pill.hidden = true;
    endBtn.hidden = true;
    setSituationCountDisabled(false);
    saveBtn.textContent = "ذخیره";
  }
}

function ensureSession() {
  if (session) return;
  const count = readSituationCount();
  session = { id: makeId(), count, idx: 1, refEnd: Date.now() };
  updateSessionUI();
}

function endSession() {
  session = null;
  updateSessionUI();
}

function nextSituation() {
  if (!session) return;
  session.idx += 1;
  updateSessionUI();
}

function wireLogForm() {
  $("#situationCount").addEventListener("change", () => {
    if (session) return;
    const n = readSituationCount();
    if (n > 1) toast(`ثبت چندموقعیتی فعال شد: ${n} موقعیت`);
  });

  $("#windowSelect").addEventListener("change", () => {
    setText("#windowLabel", $("#windowSelect").value);
  });

  $("#intensity").addEventListener("input", () => {
    setText("#intensityLabel", $("#intensity").value);
  });
  $("#engagement").addEventListener("input", () => {
    setText("#engagementLabel", $("#engagement").value);
  });

  $("#emotionSearch").addEventListener("input", (e) => filterEmotionGrid(e.target.value));

  $("#saveBtn").addEventListener("click", async () => {
    ensureSession();

    const ctx = session ? { sessionId: session.id, situationIndex: session.idx, situationCount: session.count, refEnd: session.refEnd } : {};
    const entry = entryFromForm(ctx);

    if (!validEntry(entry)) {
      toast("حداقل یک احساس را انتخاب کن.");
      return;
    }

    try {
      await putEntry(entry);
    } catch (err) {
      console.error(err);
      toast("ذخیره ناموفق بود. (لطفاً با سرور/Pages اجرا کن)");
      return;
    }

    // Multi-situation flow
    if (session && session.count > 1 && session.idx < session.count) {
      toast(`ذخیره شد (${session.idx}/${session.count})`);
      nextSituation();
      clearForm();
      $("#emotionSearch").value = "";
      filterEmotionGrid("");
      return;
    }

    // Final save (single or last)
    toast(session && session.count > 1 ? `پایان. ${session.count} موقعیت ذخیره شد.` : "ذخیره شد.");
    endSession();
    clearForm();
    $("#emotionSearch").value = "";
    filterEmotionGrid("");
    await refreshLists();
    await renderInsights();
  });

  $("#endSessionBtn").addEventListener("click", () => {
    if (!session) return;
    const ok = confirm("ثبت چندموقعیتی را پایان بدهیم؟");
    if (!ok) return;
    endSession();
    toast("پایان داده شد.");
  });

  $("#clearBtn").addEventListener("click", () => {
    clearForm();
    toast("پاک شد.");
  });

  $("#testNotifBtn").addEventListener("click", async () => {
    await fireReminder();
    toast("درخواست نوتیف ارسال شد.");
  });

  $("#syncBtn").addEventListener("click", async () => {
    await refreshLists();
    await renderInsights();
    toast("به‌روزرسانی شد.");
  });
}

function wireHistory() {
  $("#historySearch").addEventListener("input", async (e) => {
    const q = (e.target.value || "").trim().toLowerCase();
    const entries = await getEntries({ since: 0, limit: 3000 });
    const filtered = entries.filter((x) => {
      const emos = (x.emotions||[]).map((e) => (typeof e === "string" ? e : (e && e.name ? e.name : "")) ).join(" ");
      const emoDetails = (x.emotions||[]).map((e) => {
        if (!e || typeof e === "string") return "";
        return `${e.thought||""} ${e.feeling||""} ${e.physiology||""} ${e.action||""}`;
      }).join(" ");
      const blob = `${(x.taRole||"")} ${(x.trigger||"")} ${(x.appraisal||"")} ${(x.facts||"")} ${emos} ${emoDetails}`.toLowerCase();
      return !q || blob.includes(q);
    });

    const list = $("#historyList");
    list.innerHTML = "";
    if (filtered.length === 0) {
      list.innerHTML = `<div class="muted tiny">موردی مطابق جستجو نبود.</div>`;
      return;
    }
    for (const e2 of filtered.slice(0, 300)) list.appendChild(itemEl(e2));
  });

  $("#exportBtn").addEventListener("click", async () => {
    const payload = await exportAll();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mood-minute-export-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("خروجی گرفته شد.");
  });

  $("#importFile").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const payload = JSON.parse(txt);
      await importAll(payload);
      toast("ورود انجام شد.");
      await refreshLists();
      await renderInsights();
      await refreshSettingsUI();
    } catch (err) {
      console.error(err);
      toast("ورود ناموفق بود.");
    } finally {
      e.target.value = "";
    }
  });
}

function wireSettings() {
  $("#requestNotifBtn").addEventListener("click", requestNotifPermission);

  const saveFromUI = async () => {
    const s = await loadSettings();
    const next = {
      ...s,
      dayKey: todayKey(),
      reminderInterval: clamp(Number($("#reminderInterval").value || 60), 15, 240),
      activeStart: clamp(Number($("#activeStart").value || 8), 0, 23),
      activeEnd: clamp(Number($("#activeEnd").value || 22), 0, 23),
      remindersEnabled: Boolean($("#remindersEnabled").checked)
    };
    await saveSettings(next);
    toast("تنظیمات ذخیره شد.");
    await refreshSettingsUI();
    await scheduleNextReminder();
  };

  $("#reminderInterval").addEventListener("change", saveFromUI);
  $("#activeStart").addEventListener("change", saveFromUI);
  $("#activeEnd").addEventListener("change", saveFromUI);
  $("#remindersEnabled").addEventListener("change", saveFromUI);

  $("#resetBtn").addEventListener("click", async () => {
    const ok = confirm("همهٔ داده‌ها روی این دستگاه حذف شود؟");
    if (!ok) return;
    await deleteAll();
    toast("حذف انجام شد.");
    clearForm();
    await refreshLists();
    await renderInsights();
    await refreshSettingsUI();
  });

  $("#openSettingsFromBanner").addEventListener("click", () => {
    setActiveTab("settings");
  });

  // Banner presets
  $("#banner").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-preset]");
    if (!btn) return;
    const val = Number(btn.dataset.preset);
    $("#reminderInterval").value = String(val);
    $("#remindersEnabled").checked = true;
    await requestNotifPermission();
    await (async () => {
      const s = await loadSettings();
      const next = { ...s, dayKey: todayKey(), reminderInterval: val, remindersEnabled: true };
      await saveSettings(next);
      toast("Today's plan saved.");
      await refreshSettingsUI();
      await scheduleNextReminder();
    })();
  });
}

function dailyPlanCheck() {
  setInterval(async () => {
    const s = await loadSettings();
    if (isTodayPlanMissing(s)) {
      $("#banner").hidden = false;
    }
  }, 60 * 1000);
}

async function boot() {
  try {
    // Basic UI wiring first (so buttons work even if data loading fails)
    renderEmotionGrid();
    renderTriggerChips();
    renderTaChips();
    updateOnlineUI();


    wireTabs();
    wireInstall();
    wireLogForm();
    wireHistory();
    wireSettings();

    window.addEventListener("online", updateOnlineUI);
    window.addEventListener("offline", updateOnlineUI);

    // Service worker (non-blocking)
    registerSW();

    if (location.protocol === "file:") {
      const warn = $("#fileWarning");
      if (warn) warn.hidden = false;
      toast("برای کارکرد کامل، با سرور یا GitHub Pages اجرا کن.");
    }

    await refreshSettingsUI();
    updateSessionUI();

    // Data rendering (may fail on some devices if storage is blocked)
    try { await refreshLists(); } catch (e) { console.error(e); showFatalError("مشکل در بارگذاری داده‌ها (ممکن است ذخیره‌سازی مرورگر محدود باشد)."); }
    try { await renderInsights(); } catch (e) { console.error(e); }
    try { await updateStorageInfo(); } catch (e) { console.error(e); }

    setText("#windowLabel", $("#windowSelect").value);

    dailyPlanCheck();
    try { await scheduleNextReminder(); } catch (e) { console.error(e); }

  } catch (e) {
    console.error(e);
    showFatalError(e && e.message ? e.message : String(e));
  }
}

boot();
