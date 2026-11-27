import test from "node:test";
import assert from "node:assert/strict";
import { DashboardStore, formatScoreRatio, normalizeAttempts, ServerElapsedClock } from "../state.mjs";

const summary = (id, status = "EN_CURSO") => ({
  id_intento: id,
  fecha_hora_inicio: "2026-11-27T18:00:00.000Z",
  fecha_hora_fin: null,
  estado: status,
  total_objetos: 20,
  aciertos: 1,
  errores: 1,
  progreso: 5,
  precision_pct: 50,
  tiempo_transcurrido_ms: 3000,
});

const containers = [1, 2, 3, 4].map((id) => ({
  id_intento: 2,
  id_contenedor: id,
  total_esperado: 5,
  aciertos: id === 1 ? 1 : 0,
  errores: 0,
  progreso: id === 1 ? 20 : 0,
  fecha_finalizacion: null,
  tiempo_finalizacion_ms: null,
}));

function snapshot(sequence = 10) {
  return {
    evento: "snapshot",
    secuencia: sequence,
    resumen: summary(2),
    contenedores: containers,
    ultimos_intentos: [summary(2), summary(1, "CANCELADO")],
  };
}

test("el formato de aciertos usa el total real y separa correctamente los valores", () => {
  assert.equal(formatScoreRatio(15, 20), "15 / 20");
  assert.equal(formatScoreRatio(20, 20), "20 / 20");
  assert.equal(formatScoreRatio(8, 20), "8 / 20");
  assert.equal(formatScoreRatio(15, null), "—");
});

test("el cronómetro activo seleccionado avanza desde el tiempo confirmado por servidor", () => {
  const clock = new ServerElapsedClock();
  const selected = summary(10);
  selected.tiempo_transcurrido_ms = 125_000;
  clock.sync(selected, 10, 50_000);
  assert.equal(clock.elapsedFor(selected, 53_250), 128_250);
});

test("el cronómetro no avanza para intentos activos no seleccionados", () => {
  const clock = new ServerElapsedClock();
  const selected = summary(10);
  const other = { ...summary(9), tiempo_transcurrido_ms: 42_000 };
  clock.sync(selected, 10, 50_000);
  assert.equal(clock.elapsedFor(other, 90_000), 42_000);
});

test("el cronómetro se detiene al finalizar o cancelar y usa el tiempo del servidor", () => {
  const clock = new ServerElapsedClock();
  const selected = summary(10, "FINALIZADO");
  selected.tiempo_transcurrido_ms = 340_000;
  clock.sync(selected, 10, 50_000);
  assert.equal(clock.elapsedFor(selected, 80_000), 340_000);

  const cancelled = { ...selected, estado: "CANCELADO", tiempo_transcurrido_ms: 87_654 };
  clock.sync(cancelled, 10, 80_000);
  assert.equal(clock.elapsedFor(cancelled, 180_000), 87_654);

  const staleHistoryRow = { ...cancelled, estado: "EN_CURSO", tiempo_transcurrido_ms: 80_000 };
  assert.equal(clock.elapsedFor(staleHistoryRow, 180_000), 80_000);
});

test("un nuevo dato del servidor resincroniza el cronómetro sin límites artificiales", () => {
  const clock = new ServerElapsedClock();
  const first = { ...summary(10), tiempo_transcurrido_ms: 10_000 };
  clock.sync(first, 10, 1_000);
  assert.equal(clock.elapsedFor(first, 3_000), 12_000);

  const refreshed = { ...first, tiempo_transcurrido_ms: 9_000_000 };
  clock.sync(refreshed, 10, 3_000);
  assert.equal(clock.elapsedFor(refreshed, 5_000), 9_002_000);
});

test("snapshot selecciona el intento más reciente y normaliza los cuatro contenedores", () => {
  const store = new DashboardStore();
  const epoch = store.beginSocketEpoch();
  assert.equal(store.applyWebSocketMessage(snapshot(), epoch), true);
  assert.equal(store.state.selectedAttemptId, "2");
  assert.equal(store.state.summary.id_intento, 2);
  assert.equal(store.state.containers.length, 4);
  assert.equal(store.state.attempts.length, 2);
});

test("heartbeat actualiza latido y no se confunde con actividad VR", () => {
  const store = new DashboardStore();
  const epoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), epoch);
  assert.equal(store.state.lastActivityAt, null);
  store.applyWebSocketMessage({ evento: "heartbeat", secuencia: 11 }, epoch);
  assert.notEqual(store.state.lastHeartbeatAt, null);
  assert.equal(store.state.lastActivityAt, null);
});

test("secuencia repetida o antigua se ignora y una conexión nueva reinicia el contador", () => {
  const store = new DashboardStore();
  const firstEpoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(35), firstEpoch);
  assert.equal(store.applyWebSocketMessage({ ...snapshot(35), resumen: summary(99) }, firstEpoch), false);
  assert.equal(store.state.summary.id_intento, 2);

  const secondEpoch = store.beginSocketEpoch();
  assert.equal(store.applyWebSocketMessage(snapshot(1), secondEpoch), true);
  assert.equal(store.state.summary.id_intento, 2);
  assert.equal(store.applyWebSocketMessage(snapshot(999), firstEpoch), false);
});

test("evento confirmado se agrega una sola vez y solo al intento enfocado", () => {
  const store = new DashboardStore();
  const epoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), epoch);
  store.applyAttemptDetail(2, { resumen: summary(2), contenedores: containers }, []);
  const confirmed = { id_evento: 8, id_intento: 2, clave_evento: "uuid-a", codigo: "ESF-01", es_correcto: true };
  const message = {
    evento: "clasificacion_registrada",
    secuencia: 11,
    id_intento_modificado: 2,
    datos_confirmados: confirmed,
    resumen: summary(2),
    contenedores: containers,
    ultimos_intentos: [summary(2), summary(1, "CANCELADO")],
  };
  store.applyWebSocketMessage(message, epoch);
  store.applyWebSocketMessage({ ...message, secuencia: 12 }, epoch);
  assert.equal(store.state.events.length, 1);
  assert.equal(store.state.events[0].id_evento, 8);

  store.applyWebSocketMessage({ ...message, secuencia: 13, id_intento_modificado: 1 }, epoch);
  assert.equal(store.state.selectedAttemptId, "2");
  assert.equal(store.state.summary.id_intento, 2);
  assert.equal(store.state.events.length, 1);
});

test("histórico se deduplica por ID, ordena fecha e ID descendente y conserva diez filas", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    id_intento: index + 1,
    fecha_hora_inicio: "2026-11-27T18:00:00.000Z",
  }));
  const normalized = normalizeAttempts([...rows, { ...rows[0], estado: "FINALIZADO" }]);
  assert.equal(normalized.length, 10);
  assert.deepEqual(normalized.map((row) => row.id_intento), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test("una respuesta REST iniciada antes de un evento WSS no sobrescribe datos recientes", () => {
  const store = new DashboardStore();
  const requestVersion = store.dataVersion;
  const epoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), epoch);
  const applied = store.applyRestAttempts([summary(99)], requestVersion);
  assert.equal(applied, false);
  assert.equal(store.state.summary.id_intento, 2);
});

test("snapshot nuevo conserva la selección histórica mientras actualiza la lista de recientes", () => {
  const store = new DashboardStore();
  const epoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), epoch);
  store.selectAttempt(1);
  store.applyAttemptDetail(1, { resumen: summary(1, "CANCELADO"), contenedores: [] }, []);
  store.applyWebSocketMessage({
    evento: "intento_iniciado",
    secuencia: 11,
    id_intento_modificado: 3,
    datos_confirmados: { id_intento: 3 },
    resumen: summary(3),
    contenedores: containers,
    ultimos_intentos: [summary(3), summary(2), summary(1, "CANCELADO")],
  }, epoch);
  assert.equal(store.state.selectedAttemptId, "1");
  assert.equal(store.state.summary.id_intento, 1);
  assert.equal(store.state.attempts[0].id_intento, 3);
});

test("la consulta REST de eventos hidrata la última actividad si aún no hubo eventos WSS", () => {
  const store = new DashboardStore();
  const epoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), epoch);
  const latestEvent = { id_evento: 5, fecha_hora: "2026-11-27T18:01:02.000Z" };
  store.applyAttemptDetail(2, { resumen: summary(2), contenedores: containers }, [latestEvent]);
  assert.equal(store.state.lastActivityAt, latestEvent.fecha_hora);
});

test("un snapshot de reconexión vuelve a cargar eventos perdidos durante la desconexión", () => {
  const store = new DashboardStore();
  const firstEpoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(), firstEpoch);
  store.applyAttemptDetail(2, { resumen: summary(2), contenedores: containers }, []);
  assert.equal(store.state.eventsStatus, "ready");
  const newEpoch = store.beginSocketEpoch();
  store.applyWebSocketMessage(snapshot(1), newEpoch);
  assert.equal(store.state.eventsStatus, "loading");
});
