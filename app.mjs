import { getAttemptDetail, getHealth, getLatestAttempts, getReadiness } from "./api.mjs";
import { HEALTH_CHECK_INTERVAL_MS } from "./config.mjs";
import { DashboardStore } from "./state.mjs";
import { MonitorSocket } from "./websocket.mjs";

const $ = (id) => document.getElementById(id);
const store = new DashboardStore(render);
const numberFormat = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
const dateTimeFormat = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "medium" });
const shortDateTimeFormat = new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short" });
let currentStoreSocketEpoch = null;
let detailLoadingKey = null;
let healthRequestRunning = false;
let healthTimer = null;
let renderTimer = null;

function asNumber(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function showNumber(value, suffix = "") {
  const number = asNumber(value);
  return number === null ? "—" : `${numberFormat.format(number)}${suffix}`;
}

function durationLabel(milliseconds) {
  const value = asNumber(milliseconds);
  if (value === null || value < 0) return "—";
  const total = Math.floor(value / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function timestamp(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = typeof value === "number" ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function localDate(value, format = dateTimeFormat) {
  const date = timestamp(value);
  return date ? format.format(date) : "—";
}

function stateLabel(value) {
  switch (value) {
    case "EN_CURSO": return { label: "En curso", className: "state-in-progress" };
    case "FINALIZADO": return { label: "Finalizado", className: "state-finished" };
    case "CANCELADO": return { label: "Cancelado", className: "state-cancelled" };
    default: return { label: "Sin datos", className: "state-unknown" };
  }
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

function setStatus(dotId, labelId, status, label) {
  const dot = $(dotId);
  if (dot) dot.dataset.state = status;
  setText(labelId, label);
}

function renderConnectionStatus(state) {
  const apiLabels = { online: "Disponible", offline: "No disponible", unknown: "Sin comprobar" };
  const dbLabels = { online: "Disponible", offline: "No disponible", unknown: "Sin comprobar" };
  const wsLabels = {
    online: "Conectado",
    connecting: "Conectando",
    reconnecting: "Reconectando",
    offline: "Sin red",
    unknown: "Sin comprobar",
  };
  setStatus("api-dot", "api-status", state.api, apiLabels[state.api] ?? "Sin comprobar");
  setStatus("db-dot", "db-status", state.database, dbLabels[state.database] ?? "Sin comprobar");
  setStatus("ws-dot", "ws-status", state.websocket, wsLabels[state.websocket] ?? "Sin comprobar");
  const wsStatus = $("ws-status");
  if (wsStatus && state.websocket === "reconnecting") wsStatus.title = state.websocketMessage;
  else if (wsStatus) wsStatus.removeAttribute("title");
  setText("heartbeat-time", state.lastHeartbeatAt ? localDate(state.lastHeartbeatAt, shortDateTimeFormat) : "Pendiente");
  setText("activity-status", state.lastActivityAt ? localDate(state.lastActivityAt, shortDateTimeFormat) : "Sin eventos recibidos");
  setText("attempt-context", state.summary ? `Intento más reciente: #${state.attempts[0]?.id_intento ?? state.summary.id_intento}` : "A la espera de datos reales del backend");
}

function renderMessage(state) {
  const alert = $("dashboard-message");
  alert.textContent = state.message;
  alert.dataset.kind = state.messageKind;
}

function renderAttempt(state) {
  const summary = state.summary;
  const selected = state.selectedAttemptId;
  const latestId = state.attempts[0]?.id_intento;
  const isLatest = selected !== null && String(selected) === String(latestId);
  setText("attempt-id", selected === null ? "ID —" : `ID ${selected}`);
  setText("attempt-heading", isLatest ? "Intento más reciente" : "Intento seleccionado");
  const badge = $("attempt-state");
  const status = stateLabel(summary?.estado);
  badge.textContent = status.label;
  badge.className = `state-badge ${status.className}`;
  setText("attempt-start", localDate(summary?.fecha_hora_inicio));
  setText("attempt-finish", summary?.fecha_hora_fin ? localDate(summary.fecha_hora_fin) : "Pendiente");
  const latestNote = $("latest-note");
  if (!state.followingLatest && latestId !== undefined && selected !== null && String(selected) !== String(latestId)) {
    latestNote.textContent = `El intento más reciente es #${latestId}.`;
  } else {
    latestNote.textContent = "";
  }
  $("follow-latest").classList.toggle("d-none", state.followingLatest || latestId == null);

  if (!summary) {
    setText("metric-hits", "—");
    setText("metric-errors", "—");
    setText("metric-precision", "—");
    setText("metric-time", "—");
    setText("global-progress-label", "Sin datos del intento");
    setText("attempt-context", state.attempts.length ? `Último registro: intento #${state.attempts[0].id_intento}` : "Aún no hay intentos registrados");
    const progress = $("global-progress");
    progress.style.width = "0%";
    progress.parentElement.setAttribute("aria-valuenow", "0");
    return;
  }

  const hits = asNumber(summary.aciertos);
  const errors = asNumber(summary.errores);
  const total = asNumber(summary.total_objetos, 20);
  const precision = asNumber(summary.precision_pct, 0);
  const elapsedFromServer = asNumber(summary.tiempo_transcurrido_ms);
  const startedAt = timestamp(summary.fecha_hora_inicio);
  const elapsed = summary.estado === "EN_CURSO" && startedAt
    ? Math.max(0, Date.now() - startedAt.getTime())
    : elapsedFromServer;
  const percent = asNumber(summary.progreso, hits !== null && total ? (100 * hits) / total : 0);
  const safePercent = Math.max(0, Math.min(100, percent ?? 0));
  setText("metric-hits", hits === null ? "—" : numberFormat.format(hits));
  setText("metric-errors", showNumber(errors));
  setText("metric-precision", `${numberFormat.format(precision ?? 0)}%`);
  setText("metric-time", durationLabel(elapsed));
  setText("global-progress-label", `${numberFormat.format(safePercent)}% completado`);
  const progress = $("global-progress");
  progress.style.width = `${safePercent}%`;
  progress.parentElement.setAttribute("aria-valuenow", String(Math.round(safePercent)));
}

function renderContainers(state) {
  const byId = new Map(state.containers.map((row) => [String(row.id_contenedor), row]));
  [...$("containers-grid").children].forEach((card, index) => {
    const row = byId.get(String(index + 1));
    const count = asNumber(row?.aciertos);
    const total = asNumber(row?.total_esperado, 5);
    const errors = asNumber(row?.errores);
    const progressPercent = total ? Math.max(0, Math.min(100, ((count ?? 0) / total) * 100)) : 0;
    card.querySelector(".container-count").textContent = count === null ? `— / ${total ?? 5} aciertos` : `${numberFormat.format(count)} / ${numberFormat.format(total ?? 5)} aciertos`;
    card.querySelector(".container-errors").textContent = `Errores: ${errors === null ? "—" : numberFormat.format(errors)}`;
    card.querySelector(".container-finish").textContent = row?.tiempo_finalizacion_ms == null
      ? "Tiempo de finalización: Pendiente"
      : `Tiempo de finalización: ${durationLabel(row.tiempo_finalizacion_ms)}`;
    const bar = card.querySelector(".progress-bar");
    bar.style.width = `${progressPercent}%`;
    card.querySelector(".progress").setAttribute("aria-valuenow", String(Math.round(count ?? 0)));
  });
}

function cell(text, className = "") {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function stateBadge(value) {
  const status = stateLabel(value);
  const span = document.createElement("span");
  span.className = `state-badge ${status.className}`;
  span.textContent = status.label;
  return span;
}

function emptyRow(body, columns, message) {
  const row = document.createElement("tr");
  const td = cell(message, "table-state");
  td.colSpan = columns;
  row.append(td);
  body.replaceChildren(row);
}

function renderHistory(state) {
  const body = $("history-body");
  const rows = state.attempts;
  setText("history-count", `${rows.length} de 10 intentos`);
  if (!rows.length) {
    emptyRow(body, 8, state.api === "offline" ? "No fue posible consultar el histórico." : "Aún no hay intentos registrados.");
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const attempt of rows) {
    const tr = document.createElement("tr");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "attempt-link";
    button.dataset.attemptId = String(attempt.id_intento);
    button.setAttribute("aria-label", `Consultar intento ${attempt.id_intento}`);
    button.setAttribute("aria-current", String(String(state.selectedAttemptId) === String(attempt.id_intento)));
    button.textContent = `#${attempt.id_intento}`;
    const idCell = document.createElement("td");
    idCell.append(button);
    tr.append(idCell);
    tr.append(cell(localDate(attempt.fecha_hora_inicio, shortDateTimeFormat)));
    tr.append(cell(`${showNumber(attempt.aciertos)} / ${showNumber(attempt.total_objetos, 20)}`));
    tr.append(cell(showNumber(attempt.errores)));
    tr.append(cell(`${numberFormat.format(asNumber(attempt.precision_pct, 0))}%`));
    const attemptStart = timestamp(attempt.fecha_hora_inicio);
    const attemptDuration = attempt.estado === "EN_CURSO" && attemptStart
      ? Math.max(0, Date.now() - attemptStart.getTime())
      : attempt.tiempo_transcurrido_ms;
    tr.append(cell(durationLabel(attemptDuration)));
    const statusCell = document.createElement("td");
    statusCell.append(stateBadge(attempt.estado));
    tr.append(statusCell);
    tr.append(cell("Ver detalle"));
    fragment.append(tr);
  }
  body.replaceChildren(fragment);
}

function eventResult(event) {
  const correct = event.es_correcto === true || event.es_correcto === 1 || event.es_correcto === "1";
  const span = document.createElement("span");
  span.className = `result-pill ${correct ? "result-correct" : "result-wrong"}`;
  span.textContent = correct ? "Acierto" : "Error";
  return span;
}

function renderEvents(state) {
  const body = $("events-body");
  const selected = state.selectedAttemptId;
  const shownEvents = state.events.slice(0, 25);
  setText("events-caption", selected === null ? "Selecciona un intento para consultar sus eventos" : `Intento #${selected} · ${state.events.length} eventos`);
  if (state.eventsStatus === "loading") {
    emptyRow(body, 6, "Consultando eventos confirmados…");
    return;
  }
  if (state.eventsStatus === "error") {
    emptyRow(body, 6, "No fue posible cargar los eventos de este intento.");
    return;
  }
  if (!shownEvents.length) {
    emptyRow(body, 6, selected === null ? "No hay intento seleccionado." : "Este intento todavía no tiene eventos de clasificación.");
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const event of shownEvents) {
    const tr = document.createElement("tr");
    tr.append(cell(localDate(event.fecha_hora, shortDateTimeFormat)));
    tr.append(cell(event.codigo == null ? "—" : String(event.codigo)));
    tr.append(cell(event.tipo_objeto == null ? "—" : String(event.tipo_objeto)));
    tr.append(cell(event.contenedor == null ? "—" : String(event.contenedor)));
    const resultCell = document.createElement("td");
    resultCell.append(eventResult(event));
    tr.append(resultCell);
    tr.append(cell(durationLabel(event.tiempo_transcurrido_ms)));
    fragment.append(tr);
  }
  body.replaceChildren(fragment);
}

function render(state) {
  renderConnectionStatus(state);
  renderMessage(state);
  renderAttempt(state);
  renderContainers(state);
  renderHistory(state);
  renderEvents(state);
}

function scheduleRender() {
  if (renderTimer !== null) return;
  renderTimer = window.setTimeout(() => {
    renderTimer = null;
    render(store.state);
  }, 1000);
}

async function probeServices() {
  if (healthRequestRunning) return;
  healthRequestRunning = true;
  const [apiResult, dbResult] = await Promise.allSettled([getHealth(), getReadiness()]);
  store.setServiceStatus("api", apiResult.status === "fulfilled" && apiResult.value?.status === "ok" ? "online" : "offline");
  store.setServiceStatus("database", dbResult.status === "fulfilled" && dbResult.value?.database === "ok" ? "online" : "offline");
  healthRequestRunning = false;
}

async function refreshLatestAttempts() {
  const versionAtRequest = store.dataVersion;
  try {
    const rows = await getLatestAttempts();
    if (!Array.isArray(rows)) throw new Error("La API devolvió un formato de histórico no válido.");
    const applied = store.applyRestAttempts(rows, versionAtRequest);
    if (!rows.length && applied) store.setMessage("Todavía no hay intentos registrados.", "info");
    if (rows.length && !applied && !store.state.summary) {
      // A concurrent WSS snapshot has priority; its handler has already selected the current attempt.
    }
  } catch (error) {
    if (store.state.attempts.length === 0 && !store.state.summary) {
      store.setMessage(error.message || "No fue posible consultar el histórico.", "error");
    }
  }
}

async function loadSelectedAttempt() {
  const attemptId = store.state.selectedAttemptId;
  if (attemptId === null || store.state.eventsStatus !== "loading") return;
  const key = `${attemptId}:${store.dataVersion}`;
  if (detailLoadingKey === key) return;
  detailLoadingKey = key;
  const versionAtRequest = store.dataVersion;
  try {
    const { dashboard, events } = await getAttemptDetail(attemptId);
    if (store.state.selectedAttemptId !== String(attemptId) && store.state.selectedAttemptId !== attemptId) return;
    if (versionAtRequest !== store.dataVersion) return;
    store.applyAttemptDetail(attemptId, dashboard, events);
  } catch {
    if ((store.state.selectedAttemptId === String(attemptId) || store.state.selectedAttemptId === attemptId)
      && versionAtRequest === store.dataVersion) {
      store.setEventsError(attemptId);
      store.setMessage(`No fue posible cargar el detalle del intento ${attemptId}.`, "warning");
    }
  } finally {
    if (detailLoadingKey === key) detailLoadingKey = null;
  }
}

store.onChange = (state) => {
  render(state);
  loadSelectedAttempt();
};

$("history-body").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-attempt-id]");
  if (!button) return;
  store.selectAttempt(button.dataset.attemptId);
});

$("follow-latest").addEventListener("click", () => store.followLatest());

const monitorSocket = new MonitorSocket({
  onStatus: (status, message) => store.setSocketStatus(status, message),
  onOpen: () => {
    currentStoreSocketEpoch = store.beginSocketEpoch();
    probeServices();
    refreshLatestAttempts();
  },
  onMessage: (message) => {
    if (currentStoreSocketEpoch === null) return;
    store.applyWebSocketMessage(message, currentStoreSocketEpoch);
    if (message?.snapshot_disponible === false) refreshLatestAttempts();
  },
});

store.onChange(store.state);
probeServices();
refreshLatestAttempts();
monitorSocket.start();
healthTimer = window.setInterval(probeServices, HEALTH_CHECK_INTERVAL_MS);
window.setInterval(scheduleRender, 1000);
window.addEventListener("pagehide", () => {
  monitorSocket.stop();
  if (healthTimer !== null) window.clearInterval(healthTimer);
  if (renderTimer !== null) window.clearTimeout(renderTimer);
});
