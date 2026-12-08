const $ = (sel, el = document) => el.querySelector(sel);
const resultsEl = $("#results");
const detailEl = $("#detail");
const resultsMeta = $("#resultsMeta");
const detailMeta = $("#detailMeta");
const form = $("#searchForm");
const qInput = $("#q");
const searchBtn = $("#searchBtn");
const template = $("#resultTemplate");
const dateInput = $("#date");
const clearDateBtn = $("#clearDate");

const IMG_BASE = "https://img.rec.net/";
const MIN_ROOM_DATE_MS = Date.parse("2016-01-01T00:00:00Z");
const state = { q: "", date: "", roomId: null, results: [], archives: [] };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtDate(v) {
  if (!v) return "Unknown";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function fmtNum(n) {
  const x = Number(n);
  return Number.isFinite(x) ? x.toLocaleString() : "—";
}

function fmtDateOnly(raw) {
  if (!raw) return "";
  const d = new Date(`${raw}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });
}

function setLoading(el, msg = "Loading...") {
  el.innerHTML = `<div class="loading"><div class="spinner"></div><div>${esc(msg)}</div></div>`;
}

function setError(el, msg) {
  el.innerHTML = `<div class="error-box">${esc(msg)}</div>`;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = (p.get("q") || "").trim();
  state.roomId = p.get("room") || null;
  state.date = p.get("date") || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(state.date)) state.date = "";
  qInput.value = state.q;
  dateInput.value = state.date;
}

function writeUrl(push = false) {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.roomId) p.set("room", state.roomId);
  if (state.date) p.set("date", state.date);
  const url = p.toString() ? `/?${p}` : "/";
  (push ? history.pushState : history.replaceState).call(history, {}, "", url);
}

function searchUrl() {
  const p = new URLSearchParams({ by: "name", q: state.q });
  if (state.date) p.set("date", state.date);
  return `/api/search?${p}`;
}

function resultStats(room) {
  const stats = room.stats || {};
  const bits = [];
  if (stats.VisitCount != null) bits.push(`${fmtNum(stats.VisitCount)} visits`);
  if (stats.CheerCount != null) bits.push(`${fmtNum(stats.CheerCount)} cheers`);
  if (room.subroom_count != null) bits.push(`${fmtNum(room.subroom_count)} subroom${Number(room.subroom_count) === 1 ? "" : "s"}`);
  if (room.created_at) bits.push(`Created ${new Date(room.created_at).toLocaleDateString()}`);
  return bits;
}

function renderResults(data) {
  const rooms = data.results || [];
  state.results = rooms;
  const filter = data.filter || {};
  const rangeLabel = filter.before ? `created through ${fmtDateOnly(filter.before)}` : "created 2016+";
  const count = data.count ?? rooms.length;
  resultsMeta.textContent = rooms.length
    ? `${fmtNum(count)} room${count === 1 ? "" : "s"} · ${rangeLabel}`
    : `No rooms · ${rangeLabel}`;

  if (!rooms.length) {
    resultsEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">?</div>
        <p>No rooms matched <strong>${esc(state.q)}</strong>. Try a different name.</p>
      </div>`;
    return;
  }

  resultsEl.innerHTML = "";
  for (const room of rooms) {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.id = String(room.id);
    node.classList.toggle("active", String(room.id) === String(state.roomId));

    const img = $(".result-thumb", node);
    if (room.image_filename) {
      img.src = IMG_BASE + room.image_filename;
      img.alt = `${room.name || "Room"} thumbnail`;
      img.onerror = () => { img.classList.add("missing"); img.removeAttribute("src"); };
    } else {
      img.classList.add("missing");
      img.alt = "";
    }

    $(".result-name", node).textContent = room.name || "(Unnamed room)";
    $(".result-id", node).textContent = `#${room.id}`;
    $(".result-desc", node).textContent = room.description || "No description.";
    const statsEl = $(".result-stats", node);
    statsEl.innerHTML = resultStats(room).map((s) => `<span class="stat">${esc(s)}</span>`).join("");

    node.addEventListener("click", () => {
      if (String(state.roomId) === String(room.id)) return;
      state.roomId = String(room.id);
      writeUrl(true);
      renderResults({ ...data, results: state.results });
      loadRoom(room.id);
    });
    resultsEl.appendChild(node);
  }
}

async function doSearch(push = false) {
  const q = qInput.value.trim();
  const date = dateInput.value.trim();
  state.q = q;
  state.date = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  dateInput.value = state.date;
  state.roomId = null;
  writeUrl(push);

  if (!q) {
    resultsMeta.textContent = "Try a room name search.";
    resultsEl.innerHTML = `<div class="empty-state"><div class="empty-icon">⌕</div><p>Search for a Rec Room room to get started.</p></div>`;
    detailMeta.textContent = "Select a room to inspect its saves.";
    detailEl.innerHTML = `<div class="empty-state"><div class="empty-icon">↓</div><p>Room details and download links will appear here.</p></div>`;
    return;
  }

  searchBtn.disabled = true;
  setLoading(resultsEl, "Searching rooms...");
  detailMeta.textContent = "Select a room to inspect its saves.";
  detailEl.innerHTML = `<div class="empty-state"><div class="empty-icon">↓</div><p>Room details and download links will appear here.</p></div>`;

  try {
    const data = await getJson(searchUrl());
    renderResults(data);
  } catch (err) {
    resultsMeta.textContent = "Search failed";
    setError(resultsEl, err.message || "Search failed.");
  } finally {
    searchBtn.disabled = false;
  }
}

function saveCardHtml(save, subroomName, isCurrent) {
  const key = save.data_blob_key || "";
  const safeKey = esc(key);
  const label = subroomName ? `${subroomName} save` : `Save ${save.id}`;
  return `
    <article class="save-card ${isCurrent ? "current" : ""}" data-key="${safeKey}" data-save-id="${esc(save.id ?? "")}" data-created="${esc(save.created_at ?? "")}" data-subroom="${esc(subroomName || "")}">
      <div class="save-top">
        <div class="save-name">${esc(label)}</div>
        <div class="save-badges">
          ${isCurrent ? `<span class="badge current">Current</span>` : ""}
          <span class="badge checking" data-badge>Checking archives</span>
        </div>
      </div>
      <dl class="kv">
        <dt>File</dt><dd class="mono">${safeKey || "<span class=\"muted\">No blob key</span>"}</dd>
        <dt>Save ID</dt><dd class="mono">${esc(save.id ?? "—")}</dd>
        <dt>Subroom</dt><dd>${esc(subroomName || "Unknown subroom")}</dd>
        <dt>Created</dt><dd>${esc(fmtDate(save.created_at))}</dd>
        ${save.description ? `<dt>Description</dt><dd>${esc(save.description)}</dd>` : ""}
        ${save.data_blob_hash ? `<dt>Hash</dt><dd class="mono">${esc(save.data_blob_hash)}</dd>` : ""}
      </dl>
      <div class="save-actions">
        <a class="download-btn unavailable" data-download href="/download?key=${encodeURIComponent(key)}" rel="noopener">Download .room</a>
        <a class="download-btn secondary unavailable" data-direct href="#" target="_blank" rel="noopener noreferrer">Direct archive link</a>
        <span class="status-line warn" data-status>Locating file in configured archives...</span>
      </div>
      <div class="archive-ref" data-archive-ref hidden></div>
    </article>`;
}

async function locateSaves(keys) {
  const unique = [...new Set(keys.filter(Boolean))];
  if (!unique.length) return {};
  const data = await getJson(`/api/locate?keys=${encodeURIComponent(unique.join(","))}`);
  state.archives = data.archives || state.archives;
  return data.results || {};
}

function applyLocation(card, loc) {
  const badge = $('[data-badge]', card);
  const status = $('[data-status]', card);
  const download = $('[data-download]', card);
  const direct = $('[data-direct]', card);
  const ref = $('[data-archive-ref]', card);
  const key = card.dataset.key;

  if (!key) {
    badge.className = "badge missing";
    badge.textContent = "No file";
    status.className = "status-line bad";
    status.textContent = "This save has no data blob key.";
    return;
  }

  if (loc && loc.found) {
    badge.className = "badge found";
    badge.textContent = "Found";
    status.className = "status-line good";
    status.textContent = `Identified in ${loc.item}.`;
    download.classList.remove("unavailable");
    download.href = `/download?key=${encodeURIComponent(key)}`;
    direct.classList.remove("unavailable");
    direct.href = loc.downloadUrl;
    ref.hidden = false;
    ref.innerHTML = `
      <div><strong>Archive item:</strong> <span class="mono">${esc(loc.item)}</span></div>
      <div><strong>Archive listing:</strong> <a href="${esc(loc.viewUrl)}" target="_blank" rel="noopener noreferrer">${esc(loc.viewUrl)}</a></div>
      <div><strong>Direct download:</strong> <a href="${esc(loc.downloadUrl)}" target="_blank" rel="noopener noreferrer">${esc(loc.downloadUrl)}</a></div>`;
  } else {
    badge.className = "badge missing";
    badge.textContent = "Not found";
    status.className = "status-line bad";
    status.textContent = "Not found in the configured archive zips.";
    download.classList.add("unavailable");
    direct.classList.add("unavailable");
    direct.href = "#";
    ref.hidden = false;
    ref.innerHTML = `<div>This <span class="mono">${esc(key)}</span> file was not found in the 16 configured archive sources.</div>`;
  }
}

function renderRoom(data) {
  const room = data.room || {};
  const subrooms = data.subrooms || [];
  const saves = data.saves || [];
  const tags = data.tags || [];
  const subroomById = new Map(subrooms.map((s) => [String(s.id), s]));
  const cutoffMs = state.date ? Date.parse(`${state.date}T23:59:59.999Z`) : Infinity;
  const savesInRange = saves.filter((s) => {
    const created = Date.parse(s?.created_at);
    return Number.isFinite(created) && created >= MIN_ROOM_DATE_MS && created <= cutoffMs;
  });

  // Determine current save ids from subrooms
  const currentSaveIds = new Set(subrooms.map((s) => String(s.current_save_id)).filter((v) => v && v !== "null" && v !== "undefined"));

  // Sort saves: current first, then newest
  const sortedSaves = [...savesInRange].sort((a, b) => {
    const ac = currentSaveIds.has(String(a.id)) ? 1 : 0;
    const bc = currentSaveIds.has(String(b.id)) ? 1 : 0;
    if (ac !== bc) return bc - ac;
    return new Date(b.created_at || 0) - new Date(a.created_at || 0);
  });

  const stats = room.stats || {};
  detailMeta.textContent = `Room #${room.id ?? "?"}`;
  const imgSrc = room.image_filename ? IMG_BASE + room.image_filename : "";

  detailEl.innerHTML = `
    <div class="detail-card">
      <div class="room-hero">
        <img class="room-image ${imgSrc ? "" : "missing"}" ${imgSrc ? `src="${esc(imgSrc)}"` : ""} alt="${esc(room.name || "Room")} image" onerror="this.classList.add('missing');this.removeAttribute('src')">
        <div>
          <h3 class="room-title">${esc(room.name || "(Unnamed room)")}</h3>
          <p class="room-sub">Room ID <span>#${esc(room.id ?? "?")}</span>${room.source_room_id ? ` · Source <span>${esc(room.source_room_id)}</span>` : ""}</p>
          <p class="room-desc">${esc(room.description || "No description available.")}</p>
          <div class="pills">
            <span class="pill">Creator ${esc(room.creator_account_id ?? "unknown")}</span>
            <span class="pill">${fmtNum(stats.VisitCount)} visits</span>
            <span class="pill">${fmtNum(stats.CheerCount)} cheers</span>
            <span class="pill">${fmtNum(stats.FavoriteCount)} favorites</span>
            <span class="pill">${fmtNum(subrooms.length)} subroom${subrooms.length === 1 ? "" : "s"}</span>
            <span class="pill">${fmtNum(savesInRange.length)} save${savesInRange.length === 1 ? "" : "s"}</span>
          </div>
          <div class="save-actions" style="margin-top:12px;">
            <a class="download-btn secondary" href="https://recroom.network/room/${encodeURIComponent(room.name || "")}" target="_blank" rel="noopener noreferrer">Open recroom.network</a>
            <button class="ghost-btn" type="button" id="loadRoomImages">Load room images</button>
            <button class="ghost-btn" type="button" id="downloadRoomImages" disabled>Download all images</button>
            <span class="status-line warn" id="roomImagesStatus"></span>
          </div>
          ${tags.length ? `<div class="pills" style="margin-top:10px">${tags.slice(0, 10).map((t) => `<span class="pill good">${esc(t.tag || t)}</span>`).join("")}</div>` : ""}
        </div>
      </div>

      <section class="section">
        <div class="section-head">
          <h3>Room files / saves</h3>
          <div class="muted">${sortedSaves.length
            ? (state.date ? `Identifying saves through ${fmtDateOnly(state.date)}...` : "Identifying archive sources...")
            : (state.date ? `No saves found on or before ${fmtDateOnly(state.date)}` : "No saves found")}</div>
        </div>
        ${sortedSaves.length ? `<div class="save-list">${sortedSaves.map((s) => {
          const sub = subroomById.get(String(s.subroom_id));
          return saveCardHtml(s, sub?.name, currentSaveIds.has(String(s.id)));
        }).join("")}</div>` : `<div class="empty-state"><p>${state.date ? `No room save files from 2016 through ${fmtDateOnly(state.date)} were found for this room.` : "No room save files were found for this room."}</p></div>`}
      </section>

      <section class="section" id="roomImagesSection">
        <div class="section-head"><h3>RecRoom.network images</h3><span class="muted" id="roomImagesMeta">Not loaded</span></div>
        <div id="roomImagesList" class="empty-state"><p>Load images from this room’s recroom.network page.</p></div>
      </section>

      <section class="section">
        <div class="section-head"><h3>Archive sources</h3></div>
        <p class="muted" style="margin:0 0 10px">Downloads are resolved against these configured Internet Archive room-file zips:</p>
        <div class="pills" id="archivePills">${(state.archives.length ? state.archives : []).map(a => `<a class="pill" href="${esc(a.viewUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.item.replace("recroom-cdn-room-files-", "archive "))}</a>`).join("") || `<span class="muted">Loading archive list...</span>`}</div>
      </section>
    </div>`;

  const loadImagesBtn = detailEl.querySelector('#loadRoomImages');
  const downloadImagesBtn = detailEl.querySelector('#downloadRoomImages');
  if (loadImagesBtn) loadImagesBtn.addEventListener('click', () => loadRoomImages(room, { autoDownload: false }));
  if (downloadImagesBtn) downloadImagesBtn.addEventListener('click', () => loadRoomImages(room, { autoDownload: true }));

  if (sortedSaves.length) {
    const keys = sortedSaves.map((s) => s.data_blob_key).filter(Boolean);
    locateSaves(keys).then((map) => {
      for (const card of detailEl.querySelectorAll(".save-card")) {
        const key = card.dataset.key;
        applyLocation(card, map[key] || { key, found: false });
      }
      const status = detailEl.querySelector(".section-head .muted");
      const found = Object.values(map).filter(v => v.found).length;
      if (status) status.textContent = `${found}/${keys.length} file${keys.length === 1 ? "" : "s"} identified`;
      const pills = $("#archivePills", detailEl);
      if (pills && state.archives.length) {
        pills.innerHTML = state.archives.map(a => `<a class="pill" href="${esc(a.viewUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.item.replace("recroom-cdn-room-files-", "archive "))}</a>`).join("");
      }
    }).catch((err) => {
      for (const card of detailEl.querySelectorAll(".save-card")) {
        applyLocation(card, { key: card.dataset.key, found: false });
        const status = $('[data-status]', card);
        status.className = "status-line bad";
        status.textContent = `Locate failed: ${err.message}`;
      }
    });
  }

  // Ensure archive list loaded
  if (!state.archives.length) {
    getJson('/api/archives').then(d => {
      state.archives = d.archives || [];
      const pills = $("#archivePills", detailEl);
      if (pills) pills.innerHTML = state.archives.map(a => `<a class="pill" href="${esc(a.viewUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.item.replace("recroom-cdn-room-files-", "archive "))}</a>`).join("");
    }).catch(() => {});
  }
}

async function loadRoomImages(room, { autoDownload = false } = {}) {
  const status = detailEl.querySelector('#roomImagesStatus');
  const meta = detailEl.querySelector('#roomImagesMeta');
  const list = detailEl.querySelector('#roomImagesList');
  const dlBtn = detailEl.querySelector('#downloadRoomImages');
  if (!room?.name || !list) return;
  if (status) { status.className = 'status-line warn'; status.textContent = autoDownload ? 'Loading and downloading images...' : 'Loading images...'; }
  if (meta) meta.textContent = 'Loading...';
  list.className = 'loading';
  list.innerHTML = '<div class="spinner"></div><div>Fetching recroom.network page images...</div>';
  try {
    const data = await getJson(`/api/room-images?name=${encodeURIComponent(room.name)}`);
    const images = data.images || [];
    if (meta) meta.textContent = `${images.length} image${images.length === 1 ? '' : 's'} found`;
    if (dlBtn) dlBtn.disabled = images.length === 0;
    if (!images.length) {
      list.className = 'empty-state';
      list.innerHTML = `<p>${esc(data.error || 'No images found on the recroom.network page for this room.')}</p>`;
      if (status) { status.className = data.error ? 'status-line bad' : 'status-line warn'; status.textContent = data.error || 'No images found.'; }
      return;
    }
    list.className = '';
    list.innerHTML = `
      <div class="pills" style="margin-bottom:12px;"><a class="pill" href="${esc(data.pageUrl)}" target="_blank" rel="noopener noreferrer">${esc(data.pageUrl)}</a></div>
      <div class="image-grid">${images.map((url, i) => {
        const proxied = `/api/room-image-proxy?url=${encodeURIComponent(url)}&name=${encodeURIComponent((room.name || 'room') + '-' + String(i + 1))}`;
        return `<a class="image-card" href="${esc(proxied)}" target="_blank" rel="noopener noreferrer" title="Download image ${i + 1}"><img src="${esc(url)}" alt="${esc(room.name || 'Room')} image ${i + 1}" loading="lazy" onerror="this.style.opacity='.25'"><span class="mono">${i + 1}</span></a>`;
      }).join('')}</div>`;
    if (status) { status.className = 'status-line good'; status.textContent = `Found ${images.length} image(s).`; }

    if (autoDownload) {
      // Browser downloads: trigger sequentially to reduce popup-blocking issues.
      for (let i = 0; i < images.length; i++) {
        const url = images[i];
        const a = document.createElement('a');
        a.href = `/api/room-image-proxy?url=${encodeURIComponent(url)}&name=${encodeURIComponent((room.name || 'room') + '-' + String(i + 1))}`;
        a.download = '';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        await new Promise((r) => setTimeout(r, 250));
      }
      if (status) { status.className = 'status-line good'; status.textContent = `Triggered ${images.length} image download(s).`; }
    }
  } catch (err) {
    if (meta) meta.textContent = 'Failed';
    if (dlBtn) dlBtn.disabled = true;
    list.className = 'error-box';
    list.textContent = err.message || 'Failed to load images.';
    if (status) { status.className = 'status-line bad'; status.textContent = err.message || 'Failed to load images.'; }
  }
}

async function loadRoom(id) {
  detailMeta.textContent = `Loading room #${id}...`;
  setLoading(detailEl, "Loading room details and save files...");
  try {
    const data = await getJson(`/api/rooms/${encodeURIComponent(id)}`);
    renderRoom(data);
  } catch (err) {
    detailMeta.textContent = "Failed to load room";
    setError(detailEl, err.message || "Failed to load room details.");
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  doSearch(true);
});

clearDateBtn.addEventListener('click', () => {
  dateInput.value = '';
  state.date = '';
  writeUrl(false);
  if (qInput.value.trim()) doSearch(false);
});

window.addEventListener("popstate", () => {
  readUrl();
  boot();
});

async function boot() {
  if (state.q) {
    searchBtn.disabled = true;
    setLoading(resultsEl, "Searching rooms...");
    try {
      const data = await getJson(searchUrl());
      renderResults(data);
      if (state.roomId) {
        await loadRoom(state.roomId);
      }
    } catch (err) {
      resultsMeta.textContent = "Search failed";
      setError(resultsEl, err.message || "Search failed.");
    } finally {
      searchBtn.disabled = false;
    }
  } else {
    qInput.focus();
  }

  if (!state.archives.length) {
    getJson('/api/archives').then(d => { state.archives = d.archives || []; $("#archiveCount").textContent = String(state.archives.length || 16); }).catch(() => {});
  }
}

readUrl();
boot();
