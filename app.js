'use strict';

/* =========================================================
   Musicala · Registro de Tardanzas (localStorage) — PRO MVP
   - Docentes con ID estable (editar nombre no rompe historial)
   - Registros con teacherId + snapshot del nombre
   - Registro rápido con modal (minutos/comentario opcional)
   - Historial: filtros (docente, rango), búsqueda, KPIs, panel docente
   - Export CSV (según filtros / por docente)
   - Admin docentes: agregar, editar, activar/inactivar, eliminar seguro
   - Migración automática desde formatos viejos
========================================================= */

/* =========================
   Storage Keys
========================= */
const LS_RECORDS_KEY   = "musicala_tardanzas_v2";
const LS_TEACHERS_KEY  = "musicala_docentes_v2";

// compat con versiones previas
const LS_RECORDS_OLD   = "musicala_tardanzas_v1";
const LS_TEACHERS_OLD  = "musicala_docentes_v1";

const DOUBLE_TAP_WINDOW_MIN = 3;

/* =========================
   DOM
========================= */
// Tabs
const registroTab   = document.getElementById("registroTab");
const historialTab  = document.getElementById("historialTab");

// Registro UI
const container     = document.getElementById("teachers");
const searchInput   = document.getElementById("search");

// Modal tardanza
const modal         = document.getElementById("modal");
const modalName     = document.getElementById("modalName");
const minutesInput  = document.getElementById("minutes");
const commentInput  = document.getElementById("comment");

// Historial UI
const historyDiv    = document.getElementById("history");
const teacherFilter = document.getElementById("teacherFilter");
const rangeFilter   = document.getElementById("rangeFilter");
const queryFilter   = document.getElementById("queryFilter");
const exportBtn     = document.getElementById("exportBtn");
const clearFiltersBtn = document.getElementById("clearFiltersBtn");

// Panel docente
const teacherPanel  = document.getElementById("teacherPanel");
const teacherPanelName = document.getElementById("teacherPanelName");
const teacherPanelMeta = document.getElementById("teacherPanelMeta");
const teacherKpis   = document.getElementById("teacherKpis");
const exportTeacherBtn = document.getElementById("exportTeacherBtn");
const closeTeacherPanelBtn = document.getElementById("closeTeacherPanelBtn");

// Admin docentes modal
const teachersModal = document.getElementById("teachersModal");
const newTeacherName = document.getElementById("newTeacherName");
const addTeacherBtn = document.getElementById("addTeacherBtn");
const teachersAdminList = document.getElementById("teachersAdminList");
const teachersAdminSearch = document.getElementById("teachersAdminSearch");
const showInactiveBtn = document.getElementById("showInactiveBtn");

// Toast (si existe)
const toastEl = document.getElementById("toast");

/* =========================
   State
========================= */
let TEACHERS = [];           // [{id, name, active, createdAt}]
let selectedTeacherId = null; // para el modal de tardanza
let adminShowInactive = false;

/* =========================
   Init
========================= */
bootstrapData();
renderTeachersGrid();
wireEvents();

// Si tu HTML tiene tabs, exponemos showTab
if (registroTab && historialTab) window.showTab = showTab;

// Exponemos admin modal
window.openTeachersAdmin = openTeachersAdmin;
window.closeTeachersAdmin = closeTeachersAdmin;

// Exponemos modal tardanza
window.closeModal = closeModal;
window.saveLate = saveLate;

/* =========================
   Bootstrap / Migración
========================= */
function bootstrapData() {
  // Cargar docentes v2 o migrar de v1 o default
  TEACHERS = loadTeachersV2();
  if (!TEACHERS.length) {
    const migrated = migrateTeachersFromOld();
    TEACHERS = migrated.length ? migrated : seedDefaultTeachers();
    saveTeachersV2(TEACHERS);
  }

  // Migrar registros viejos si existen
  migrateRecordsFromOld();
}

function seedDefaultTeachers() {
  const defaults = ["Camila","Daniel","Natalia","Santiago","Laura","Viviana"];
  return defaults.map(n => ({
    id: makeId("t"),
    name: n,
    active: true,
    createdAt: Date.now()
  }));
}

function migrateTeachersFromOld() {
  // v1 guardaba array de strings (nombres)
  try {
    const old = JSON.parse(localStorage.getItem(LS_TEACHERS_OLD) || "null");
    if (Array.isArray(old) && old.length) {
      return old.map(n => ({
        id: makeId("t"),
        name: String(n || "").trim(),
        active: true,
        createdAt: Date.now()
      })).filter(t => t.name);
    }
  } catch (e) {}
  return [];
}

function migrateRecordsFromOld() {
  // v1 guardaba: {id, teacher(name), date, time, timestamp, minutes, comment}
  // v2: {id, teacherId, teacherNameSnapshot, date, time, timestamp, minutes, comment}
  const alreadyV2 = loadRecordsV2();
  if (alreadyV2.length) return;

  let old = [];
  try {
    old = JSON.parse(localStorage.getItem(LS_RECORDS_OLD) || "[]");
    if (!Array.isArray(old) || !old.length) return;
  } catch (e) { return; }

  // Construir mapa nombre -> teacherId (creando si hace falta)
  const map = new Map(TEACHERS.map(t => [normalize(t.name), t.id]));

  let changed = false;
  for (const r of old) {
    const name = String(r.teacher || "").trim();
    if (!name) continue;
    const key = normalize(name);

    if (!map.has(key)) {
      // si hay registro de un nombre que no existe, lo creamos como activo
      const t = { id: makeId("t"), name, active: true, createdAt: Date.now() };
      TEACHERS.push(t);
      map.set(key, t.id);
      changed = true;
    }
  }
  if (changed) saveTeachersV2(TEACHERS);

  const migrated = old.map(r => {
    const name = String(r.teacher || "").trim();
    const tid = map.get(normalize(name)) || null;

    const ts = Number(r.timestamp) || Date.now();
    const d  = r.date || isoDate(new Date(ts));
    const tm = r.time || isoTime(new Date(ts));

    return {
      id: r.id || makeId("r"),
      teacherId: tid,
      teacherNameSnapshot: name || "—",
      date: d,
      time: tm,
      timestamp: ts,
      minutes: (r.minutes ?? ""),
      comment: String(r.comment || "").trim()
    };
  }).filter(x => x.teacherId);

  saveRecordsV2(migrated);
}

/* =========================
   Events wiring
========================= */
function wireEvents() {
  // Búsqueda en registro
  if (searchInput) {
    searchInput.addEventListener("input", () => renderTeachersGrid());
  }

  // Filtros historial
  if (teacherFilter) teacherFilter.addEventListener("change", () => {
    renderHistory();
    maybeOpenTeacherPanelFromFilter();
  });

  if (rangeFilter) rangeFilter.addEventListener("change", () => renderHistory());
  if (queryFilter) queryFilter.addEventListener("input", debounce(renderHistory, 120));

  // Export + limpiar filtros
  if (exportBtn) exportBtn.addEventListener("click", exportFilteredCSV);
  if (clearFiltersBtn) clearFiltersBtn.addEventListener("click", clearFilters);

  // Panel docente
  if (exportTeacherBtn) exportTeacherBtn.addEventListener("click", exportTeacherCSV);
  if (closeTeacherPanelBtn) closeTeacherPanelBtn.addEventListener("click", closeTeacherPanel);

  // Admin docentes
  if (addTeacherBtn) addTeacherBtn.addEventListener("click", addTeacherFromUI);
  if (teachersAdminSearch) teachersAdminSearch.addEventListener("input", debounce(renderTeachersAdminList, 120));
  if (showInactiveBtn) showInactiveBtn.addEventListener("click", () => {
    adminShowInactive = !adminShowInactive;
    showInactiveBtn.textContent = adminShowInactive ? "Ocultar inactivos" : "Ver inactivos";
    renderTeachersAdminList();
  });

  // Cerrar modales con ESC
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (teachersModal && !teachersModal.classList.contains("hidden")) closeTeachersAdmin();
      if (modal && !modal.classList.contains("hidden")) closeModal();
    }
  });
}

/* =========================
   Tabs
========================= */
function showTab(tab) {
  if (!registroTab || !historialTab) return;

  // aria update para botones
  setActiveTabButton(tab);

  registroTab.classList.add("hidden");
  historialTab.classList.add("hidden");

  if (tab === "registro") {
    registroTab.classList.remove("hidden");
    if (searchInput) searchInput.focus();
  } else {
    historialTab.classList.remove("hidden");
    hydrateTeacherFilter();
    renderHistory();
    maybeOpenTeacherPanelFromFilter();
  }
}

function setActiveTabButton(tab) {
  const btns = document.querySelectorAll(".tabBtn");
  btns.forEach(b => {
    const is = b.getAttribute("data-tab") === tab;
    b.classList.toggle("is-active", is);
    b.setAttribute("aria-selected", is ? "true" : "false");
  });
}

/* =========================
   Registro: grid docentes
========================= */
function renderTeachersGrid() {
  if (!container) return;

  const term = normalize(searchInput?.value || "");
  const list = TEACHERS
    .filter(t => t.active)
    .filter(t => !term || normalize(t.name).includes(term))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  container.innerHTML = "";

  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "card";
    empty.innerHTML = `<b>No hay coincidencias.</b><br><span style="opacity:.7">Prueba con otro nombre.</span>`;
    container.appendChild(empty);
    return;
  }

  list.forEach(t => {
    const card = document.createElement("div");
    card.className = "card";

    card.innerHTML = `
      <h3>${escapeHTML(t.name)}</h3>
      <button class="primary">Llegó tarde</button>
    `;

    card.querySelector("button").onclick = () => openLateModal(t.id);

    container.appendChild(card);
  });
}

/* =========================
   Modal tardanza
========================= */
function openLateModal(teacherId) {
  const t = TEACHERS.find(x => x.id === teacherId);
  if (!t) return;

  selectedTeacherId = teacherId;

  if (modalName) modalName.textContent = t.name;
  if (minutesInput) minutesInput.value = "";
  if (commentInput) commentInput.value = "";

  if (modal) modal.classList.remove("hidden");
  if (minutesInput) minutesInput.focus();
}

function closeModal() {
  if (modal) modal.classList.add("hidden");
  selectedTeacherId = null;

  if (minutesInput) minutesInput.value = "";
  if (commentInput) commentInput.value = "";
}

function saveLate() {
  const t = TEACHERS.find(x => x.id === selectedTeacherId);
  if (!t) { toast("No hay docente seleccionado 😅"); return; }

  const minutesRaw = (minutesInput?.value || "").trim();
  const minutes = minutesRaw === "" ? "" : clampInt(minutesRaw, 0, 600);
  const comment = (commentInput?.value || "").trim();

  const now = new Date();
  const timestamp = now.getTime();

  const data = loadRecordsV2();

  // anti doble tap: por teacherId
  const last = findLastRecordForTeacherId(data, t.id);
  if (last) {
    const diffMin = Math.round((timestamp - last.timestamp) / 60000);
    if (diffMin >= 0 && diffMin < DOUBLE_TAP_WINDOW_MIN) {
      const ok = confirm(`Ya registraste a "${t.name}" hace ${diffMin} min.\n¿Seguro quieres registrar otra tardanza?`);
      if (!ok) return;
    }
  }

  const record = {
    id: makeId("r"),
    teacherId: t.id,
    teacherNameSnapshot: t.name, // auditoría (opcional pero útil)
    date: isoDate(now),
    time: isoTime(now),
    timestamp,
    minutes,
    comment
  };

  data.push(record);
  saveRecordsV2(data);

  closeModal();
  toast("Registro guardado ✅");

  // Si estamos en historial, refrescar
  if (historialTab && !historialTab.classList.contains("hidden")) {
    renderHistory();
    maybeOpenTeacherPanelFromFilter();
  }
}

/* =========================
   Historial: filtros + render
========================= */
function hydrateTeacherFilter() {
  if (!teacherFilter) return;

  const current = teacherFilter.value || "__all__";
  teacherFilter.innerHTML = `<option value="__all__">Todos los docentes</option>`;

  // incluir activos primero, luego inactivos
  const sorted = TEACHERS.slice().sort((a,b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, "es");
  });

  sorted.forEach(t => {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = t.active ? t.name : `${t.name} (inactivo)`;
    teacherFilter.appendChild(opt);
  });

  // Si el valor anterior ya no existe, vuelve a all
  const exists = [...teacherFilter.options].some(o => o.value === current);
  teacherFilter.value = exists ? current : "__all__";
}

function clearFilters() {
  if (teacherFilter) teacherFilter.value = "__all__";
  if (rangeFilter) rangeFilter.value = "30";
  if (queryFilter) queryFilter.value = "";

  closeTeacherPanel();
  renderHistory();
  toast("Filtros limpios 🧼");
}

function renderHistory() {
  if (!historyDiv) return;

  const all = loadRecordsV2();
  const teacherId = teacherFilter?.value || "__all__";
  const range = rangeFilter?.value || "all";
  const q = normalize(queryFilter?.value || "");

  let data = all.slice();

  // filtro docente
  if (teacherId !== "__all__") {
    data = data.filter(r => r.teacherId === teacherId);
  }

  // rango
  data = filterByRange(data, range);

  // búsqueda
  if (q) {
    data = data.filter(r => {
      const tname = normalize(getTeacherNameById(r.teacherId) || r.teacherNameSnapshot || "");
      const comm = normalize(r.comment || "");
      return tname.includes(q) || comm.includes(q);
    });
  }

  // Resumen primero
  historyDiv.innerHTML = "";
  historyDiv.appendChild(buildSummaryCard(data, teacherId, range));

  if (!data.length) {
    const p = document.createElement("p");
    p.style.opacity = ".7";
    p.style.margin = "10px 0 0";
    p.textContent = "No hay registros con esos filtros.";
    historyDiv.appendChild(p);
    return;
  }

  // Agrupar por día (claridad brutal)
  const groups = groupByDate(data);

  // Render por fecha (más reciente arriba)
  const dates = Object.keys(groups).sort((a,b) => (b > a ? 1 : -1));

  dates.forEach(date => {
    const header = document.createElement("div");
    header.className = "card";
    header.style.display = "flex";
    header.style.justifyContent = "space-between";
    header.style.alignItems = "center";
    header.style.cursor = "pointer";

    const items = groups[date].sort((a,b) => (b.timestamp||0)-(a.timestamp||0));

    header.innerHTML = `
      <div>
        <b>${escapeHTML(date)}</b><br>
        <span style="opacity:.72">${items.length} tardanza${items.length === 1 ? "" : "s"}</span>
      </div>
      <div style="opacity:.7">Toca para ver ▾</div>
    `;

    const block = document.createElement("div");
    block.className = "hidden";
    block.style.marginTop = "10px";

    items.forEach(r => block.appendChild(renderRecordCard(r)));

    // toggle
    header.onclick = () => {
      const isHidden = block.classList.contains("hidden");
      block.classList.toggle("hidden", !isHidden);
      header.querySelector("div:last-child").textContent = isHidden ? "Toca para ocultar ▴" : "Toca para ver ▾";
    };

    historyDiv.appendChild(header);
    historyDiv.appendChild(block);
  });
}

function renderRecordCard(r) {
  const el = document.createElement("div");
  el.className = "card";

  const name = getTeacherNameById(r.teacherId) || r.teacherNameSnapshot || "—";
  const mins = (r.minutes === "" || r.minutes === null || r.minutes === undefined) ? "-" : `${r.minutes} min`;
  const comm = r.comment ? escapeHTML(r.comment) : "-";

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
      <div>
        <b>${escapeHTML(name)}</b><br>
        ⏰ ${escapeHTML(r.time || "")} &nbsp; ⏱ ${mins}<br>
        💬 ${comm}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">
        <button class="ghost" data-del="${r.id}">Eliminar</button>
      </div>
    </div>
  `;

  el.querySelector("[data-del]").onclick = () => deleteRecordById(r.id);
  return el;
}

function buildSummaryCard(data, teacherId, range) {
  const wrap = document.createElement("div");
  wrap.className = "card";
  wrap.style.display = "flex";
  wrap.style.justifyContent = "space-between";
  wrap.style.alignItems = "center";
  wrap.style.gap = "12px";

  const title = document.createElement("div");
  const labelTeacher = teacherId === "__all__" ? "Todos los docentes" : (getTeacherNameById(teacherId) || "Docente");
  const labelRange = rangeLabel(range);

  title.innerHTML = `
    <b>Resumen</b><br>
    <span style="opacity:.7">${escapeHTML(labelTeacher)} · ${escapeHTML(labelRange)}</span>
  `;

  const total = data.length;

  const mins = data.map(r => Number(r.minutes)).filter(n => Number.isFinite(n));
  const avg = mins.length ? (Math.round((mins.reduce((a,b)=>a+b,0) / mins.length) * 10) / 10) : "-";

  const last = data.slice().sort((a,b)=> (b.timestamp||0)-(a.timestamp||0))[0];
  const lastTxt = last ? `${last.date} ${last.time}` : "-";

  const metrics = document.createElement("div");
  metrics.style.textAlign = "right";
  metrics.innerHTML = `
    <div><b>${total}</b> registro${total === 1 ? "" : "s"}</div>
    <div style="opacity:.75">Promedio min: <b>${avg}</b></div>
    <div style="opacity:.75">Último: <b>${escapeHTML(lastTxt)}</b></div>
  `;

  wrap.appendChild(title);
  wrap.appendChild(metrics);
  return wrap;
}

function filterByRange(data, range) {
  if (range === "all") return data;

  const now = Date.now();
  const todayStr = isoDate(new Date(now));

  if (range === "today") {
    return data.filter(r => r.date === todayStr);
  }

  const days = Number(range);
  if (Number.isNaN(days)) return data;

  const cutoff = now - (days * 24 * 60 * 60 * 1000);
  return data.filter(r => (r.timestamp || 0) >= cutoff);
}

function groupByDate(data) {
  const out = {};
  data.forEach(r => {
    const d = r.date || "—";
    (out[d] ||= []).push(r);
  });
  return out;
}

function rangeLabel(range) {
  if (range === "all") return "Siempre";
  if (range === "today") return "Hoy";
  if (String(range) === "7") return "Últimos 7 días";
  if (String(range) === "30") return "Últimos 30 días";
  return `Últimos ${range} días`;
}

/* =========================
   Panel docente (perfil)
========================= */
function maybeOpenTeacherPanelFromFilter() {
  if (!teacherPanel) return;

  const tid = teacherFilter?.value || "__all__";
  if (tid === "__all__") {
    closeTeacherPanel();
    return;
  }

  openTeacherPanel(tid);
}

function openTeacherPanel(teacherId) {
  if (!teacherPanel) return;

  const all = loadRecordsV2();
  const t = TEACHERS.find(x => x.id === teacherId);
  if (!t) { closeTeacherPanel(); return; }

  const last30 = filterByRange(all.filter(r => r.teacherId === teacherId), "30");
  const total = all.filter(r => r.teacherId === teacherId);

  // KPIs
  const last = total.slice().sort((a,b)=> (b.timestamp||0)-(a.timestamp||0))[0];
  const lastTxt = last ? `${last.date} ${last.time}` : "—";

  const mins30 = last30.map(r => Number(r.minutes)).filter(n => Number.isFinite(n));
  const avg30 = mins30.length ? (Math.round((mins30.reduce((a,b)=>a+b,0)/mins30.length) * 10)/10) : "—";

  teacherPanelName.textContent = t.name;
  teacherPanelMeta.textContent = t.active ? "Activo" : "Inactivo";

  teacherKpis.innerHTML = `
    <div class="kpi"><b>Total</b><div>${total.length}</div></div>
    <div class="kpi"><b>Últ. 30 días</b><div>${last30.length}</div></div>
    <div class="kpi"><b>Prom. min (30d)</b><div>${avg30}</div></div>
    <div class="kpi"><b>Último</b><div>${escapeHTML(lastTxt)}</div></div>
  `;

  teacherPanel.classList.remove("hidden");

  // Guardar teacherId activo para export por docente
  teacherPanel.dataset.teacherId = teacherId;
}

function closeTeacherPanel() {
  if (!teacherPanel) return;
  teacherPanel.classList.add("hidden");
  teacherPanel.dataset.teacherId = "";
  if (teacherKpis) teacherKpis.innerHTML = "";
}

function exportTeacherCSV() {
  const teacherId = teacherPanel?.dataset?.teacherId || (teacherFilter?.value || "__all__");
  if (!teacherId || teacherId === "__all__") {
    toast("Selecciona un docente para exportar 🙃");
    return;
  }

  const all = loadRecordsV2();
  const data = all.filter(r => r.teacherId === teacherId).sort((a,b)=> (a.timestamp||0)-(b.timestamp||0));
  if (!data.length) { toast("Ese docente no tiene registros."); return; }

  const name = getTeacherNameById(teacherId) || "docente";
  const csv = toCSV(data);
  downloadText(csv, `tardanzas_${slug(name)}.csv`);
  toast("CSV descargado ✅");
}

/* =========================
   Export CSV (según filtros)
========================= */
function exportFilteredCSV() {
  const all = loadRecordsV2();
  const teacherId = teacherFilter?.value || "__all__";
  const range = rangeFilter?.value || "all";
  const q = normalize(queryFilter?.value || "");

  let data = all.slice();

  if (teacherId !== "__all__") data = data.filter(r => r.teacherId === teacherId);
  data = filterByRange(data, range);

  if (q) {
    data = data.filter(r => {
      const name = normalize(getTeacherNameById(r.teacherId) || r.teacherNameSnapshot || "");
      const comm = normalize(r.comment || "");
      return name.includes(q) || comm.includes(q);
    });
  }

  if (!data.length) { toast("No hay datos para exportar 😅"); return; }

  data.sort((a,b)=> (a.timestamp||0)-(b.timestamp||0));

  const labelTeacher = teacherId === "__all__" ? "todos" : slug(getTeacherNameById(teacherId) || "docente");
  const labelRange = (range === "today" ? "hoy" : range === "all" ? "siempre" : `${range}d`);
  const csv = toCSV(data);

  downloadText(csv, `tardanzas_${labelTeacher}_${labelRange}.csv`);
  toast("CSV descargado ✅");
}

function toCSV(data) {
  const rows = [["teacher","date","time","minutes","comment","timestamp","recordId","teacherId"]];

  data.forEach(r => {
    rows.push([
      getTeacherNameById(r.teacherId) || r.teacherNameSnapshot || "",
      r.date || "",
      r.time || "",
      r.minutes ?? "",
      (r.comment || "").replaceAll("\n"," ").trim(),
      r.timestamp || "",
      r.id || "",
      r.teacherId || ""
    ]);
  });

  return rows.map(r => r.map(csvCell).join(",")).join("\n");
}

function csvCell(v) {
  const s = String(v ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replaceAll('"','""')}"`;
  return s;
}

function downloadText(text, filename) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* =========================
   Delete record
========================= */
function deleteRecordById(id) {
  if (!id) return;
  const ok = confirm("¿Eliminar este registro?");
  if (!ok) return;

  const data = loadRecordsV2();
  const next = data.filter(r => r.id !== id);
  saveRecordsV2(next);

  renderHistory();
  maybeOpenTeacherPanelFromFilter();
  toast("Registro eliminado 🧹");
}

/* =========================
   Admin Docentes
========================= */
function openTeachersAdmin() {
  if (!teachersModal) return;

  adminShowInactive = false;
  if (showInactiveBtn) showInactiveBtn.textContent = "Ver inactivos";

  if (teachersAdminSearch) teachersAdminSearch.value = "";
  if (newTeacherName) newTeacherName.value = "";

  renderTeachersAdminList();
  teachersModal.classList.remove("hidden");
  newTeacherName?.focus();
}

function closeTeachersAdmin() {
  teachersModal?.classList.add("hidden");
}

function renderTeachersAdminList() {
  if (!teachersAdminList) return;

  const term = normalize(teachersAdminSearch?.value || "");

  let list = TEACHERS.slice();

  if (!adminShowInactive) list = list.filter(t => t.active);
  if (term) list = list.filter(t => normalize(t.name).includes(term));

  list.sort((a,b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, "es");
  });

  teachersAdminList.innerHTML = "";

  if (!list.length) {
    teachersAdminList.innerHTML = `<div class="subtle">No hay docentes para mostrar.</div>`;
    return;
  }

  list.forEach(t => {
    const row = document.createElement("div");
    row.className = "adminRow";

    row.innerHTML = `
      <div class="adminRowLeft">
        <b>${escapeHTML(t.name)}</b>
        <div class="subtle">${t.active ? "Activo" : "Inactivo"}</div>
      </div>

      <div class="adminRowRight">
        <button class="ghost" data-edit="${t.id}">Editar</button>
        <button class="ghost" data-toggle="${t.id}">${t.active ? "Desactivar" : "Activar"}</button>
        <button class="ghost" data-del="${t.id}">Eliminar</button>
      </div>
    `;

    row.querySelector("[data-edit]").onclick = () => editTeacherPrompt(t.id);
    row.querySelector("[data-toggle]").onclick = () => toggleTeacherActive(t.id);
    row.querySelector("[data-del]").onclick = () => deleteTeacherSafe(t.id);

    teachersAdminList.appendChild(row);
  });
}

function addTeacherFromUI() {
  const name = String(newTeacherName?.value || "").trim();
  if (!name) { toast("Escribe un nombre 😅"); return; }

  // evitar duplicados por normalización
  const exists = TEACHERS.some(t => normalize(t.name) === normalize(name));
  if (exists) {
    const ok = confirm("Ya existe un docente con ese nombre (o muy parecido). ¿Igual lo agregas?");
    if (!ok) return;
  }

  TEACHERS.push({ id: makeId("t"), name, active: true, createdAt: Date.now() });
  saveTeachersV2(TEACHERS);

  // refrescar UI
  newTeacherName.value = "";
  renderTeachersAdminList();
  renderTeachersGrid();
  hydrateTeacherFilter();
  toast("Docente agregado ✅");
}

function editTeacherPrompt(teacherId) {
  const t = TEACHERS.find(x => x.id === teacherId);
  if (!t) return;

  const next = prompt("Nuevo nombre del docente:", t.name);
  if (next === null) return;

  const name = String(next).trim();
  if (!name) { toast("Nombre inválido."); return; }

  // duplicados
  const exists = TEACHERS.some(x => x.id !== teacherId && normalize(x.name) === normalize(name));
  if (exists) {
    const ok = confirm("Ya existe un docente con ese nombre (o muy parecido). ¿Seguro quieres dejarlo así?");
    if (!ok) return;
  }

  t.name = name;
  saveTeachersV2(TEACHERS);

  // No tocamos registros: usan teacherId, así que todo sigue bien.
  renderTeachersAdminList();
  renderTeachersGrid();
  hydrateTeacherFilter();
  renderHistory();
  maybeOpenTeacherPanelFromFilter();
  toast("Nombre actualizado ✏️");
}

function toggleTeacherActive(teacherId) {
  const t = TEACHERS.find(x => x.id === teacherId);
  if (!t) return;

  t.active = !t.active;
  saveTeachersV2(TEACHERS);

  renderTeachersAdminList();
  renderTeachersGrid();
  hydrateTeacherFilter();
  renderHistory();
  maybeOpenTeacherPanelFromFilter();

  toast(t.active ? "Docente activado ✅" : "Docente desactivado 📴");
}

function deleteTeacherSafe(teacherId) {
  const t = TEACHERS.find(x => x.id === teacherId);
  if (!t) return;

  // Solo borrar si NO tiene registros
  const records = loadRecordsV2();
  const has = records.some(r => r.teacherId === teacherId);

  if (has) {
    toast("No se puede eliminar: tiene registros. Mejor desactívalo.");
    return;
  }

  const ok = confirm(`Eliminar definitivamente a "${t.name}"?`);
  if (!ok) return;

  TEACHERS = TEACHERS.filter(x => x.id !== teacherId);
  saveTeachersV2(TEACHERS);

  renderTeachersAdminList();
  renderTeachersGrid();
  hydrateTeacherFilter();
  renderHistory();
  closeTeacherPanel();
  toast("Docente eliminado 🧹");
}

/* =========================
   Storage: teachers v2
========================= */
function loadTeachersV2() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_TEACHERS_KEY) || "[]");
    if (!Array.isArray(data)) return [];
    // normalizar estructura mínima
    return data
      .filter(t => t && t.id && t.name)
      .map(t => ({
        id: String(t.id),
        name: String(t.name),
        active: Boolean(t.active ?? true),
        createdAt: Number(t.createdAt || Date.now())
      }));
  } catch (e) {
    return [];
  }
}

function saveTeachersV2(list) {
  localStorage.setItem(LS_TEACHERS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
}

/* =========================
   Storage: records v2
========================= */
function loadRecordsV2() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_RECORDS_KEY) || "[]");
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

function saveRecordsV2(list) {
  localStorage.setItem(LS_RECORDS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
}

function findLastRecordForTeacherId(records, teacherId) {
  let last = null;
  for (const r of records) {
    if (r && r.teacherId === teacherId) {
      if (!last || (r.timestamp || 0) > (last.timestamp || 0)) last = r;
    }
  }
  return last;
}

/* =========================
   Helpers: teacher name lookup
========================= */
function getTeacherNameById(id) {
  const t = TEACHERS.find(x => x.id === id);
  return t ? t.name : "";
}

/* =========================
   Utils
========================= */
function isoDate(d) {
  return new Date(d).toISOString().split("T")[0]; // YYYY-MM-DD
}

function isoTime(d) {
  return new Date(d).toTimeString().slice(0, 8); // HH:mm:ss
}

function clampInt(value, min, max) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return "";
  return Math.min(max, Math.max(min, n));
}

function escapeHTML(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function slug(s) {
  return normalize(s).replace(/\s+/g, "_").replace(/[^\w_]/g, "");
}

function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function toast(msg) {
  // Usa #toast del HTML si existe; si no, fallback mini flotante.
  try {
    if (toastEl) {
      toastEl.textContent = msg;
      toastEl.classList.remove("hidden");
      clearTimeout(window.__toastTimer2);
      window.__toastTimer2 = setTimeout(() => toastEl.classList.add("hidden"), 1800);
      return;
    }

    let t = document.getElementById("toast__mini");
    if (!t) {
      t = document.createElement("div");
      t.id = "toast__mini";
      t.style.position = "fixed";
      t.style.left = "50%";
      t.style.bottom = "18px";
      t.style.transform = "translateX(-50%)";
      t.style.padding = "10px 14px";
      t.style.borderRadius = "12px";
      t.style.background = "rgba(16,24,40,.92)";
      t.style.color = "white";
      t.style.fontSize = "14px";
      t.style.zIndex = "9999";
      t.style.boxShadow = "0 10px 30px rgba(0,0,0,.25)";
      t.style.opacity = "0";
      t.style.transition = "opacity .18s ease";
      document.body.appendChild(t);
    }
    t.textContent = msg;
    requestAnimationFrame(() => (t.style.opacity = "1"));
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => { t.style.opacity = "0"; }, 1800);
  } catch (e) {
    alert(msg);
  }
}

function debounce(fn, wait = 120) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(null, args), wait);
  };
}

/* =========================
   Small UX niceties
========================= */
// Si entran directo a la app, queda en "Registrar". Si quieren arrancar en historial,
// llamen showTab('historial') desde el HTML o aquí.
function maybeOpenHistoryIfHasFilters() {
  // placeholder si luego lo necesitan
}
