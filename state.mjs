export const EVENT_TYPES = new Set([
  "snapshot",
  "heartbeat",
  "pong",
  "intento_iniciado",
  "clasificacion_registrada",
  "intento_finalizado",
  "intento_cancelado",
]);

const asId = (value) => (value === null || value === undefined ? null : String(value));

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function formatScoreRatio(hits, total, format = (value) => String(value)) {
  const hitCount = finiteNumber(hits);
  const totalCount = finiteNumber(total);
  if (hitCount === null || totalCount === null) return "—";
  return `${format(hitCount)} / ${format(totalCount)}`;
}

/**
 * Interpolates the server-reported elapsed time with the monotonic browser clock.
 * Only the selected active attempt advances locally; all other values remain
 * anchored to their latest server response.
 */
export class ServerElapsedClock {
  constructor() {
    this.attemptId = null;
    this.summary = null;
    this.elapsedAtSync = null;
    this.statusAtSync = null;
    this.monotonicAtSync = null;
  }

  sync(summary, selectedAttemptId, monotonicNow) {
    const selectedId = asId(selectedAttemptId);
    const elapsed = finiteNumber(summary?.tiempo_transcurrido_ms);
    const status = summary?.estado ?? null;
    if (summary === this.summary && selectedId === this.attemptId
      && elapsed === this.elapsedAtSync && status === this.statusAtSync) return;
    this.summary = summary ?? null;
    this.attemptId = selectedId;
    this.elapsedAtSync = elapsed;
    this.statusAtSync = status;
    this.monotonicAtSync = Number.isFinite(monotonicNow) ? monotonicNow : null;
  }

  elapsedFor(attempt, monotonicNow) {
    const serverElapsed = finiteNumber(attempt?.tiempo_transcurrido_ms);
    const attemptId = asId(attempt?.id_intento);
    if (attempt?.estado !== "EN_CURSO" || this.statusAtSync !== "EN_CURSO"
      || attemptId === null || attemptId !== this.attemptId) {
      return serverElapsed;
    }
    if (this.elapsedAtSync === null || this.monotonicAtSync === null || !Number.isFinite(monotonicNow)) {
      return serverElapsed;
    }
    return this.elapsedAtSync + Math.max(0, monotonicNow - this.monotonicAtSync);
  }
}

export function compareAttemptsDescending(a, b) {
  const timeA = Date.parse(a?.fecha_hora_inicio ?? "") || 0;
  const timeB = Date.parse(b?.fecha_hora_inicio ?? "") || 0;
  if (timeA !== timeB) return timeB - timeA;
  return Number(b?.id_intento ?? 0) - Number(a?.id_intento ?? 0);
}

export function normalizeAttempts(rows) {
  const unique = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = asId(row?.id_intento);
    if (id !== null) unique.set(id, { ...row });
  }
  return [...unique.values()].sort(compareAttemptsDescending).slice(0, 10);
}

function eventIdentity(row) {
  return row?.id_evento != null
    ? `id:${row.id_evento}`
    : row?.clave_evento
      ? `uuid:${row.clave_evento}`
      : null;
}

export class DashboardStore {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.revision = 0;
    this.dataVersion = 0;
    this.socketEpoch = 0;
    this.lastSequence = null;
    this.state = {
      api: "unknown",
      database: "unknown",
      websocket: "connecting",
      websocketMessage: "Conectando…",
      lastHeartbeatAt: null,
      lastActivityAt: null,
      attempts: [],
      summary: null,
      containers: [],
      events: [],
      eventsStatus: "empty",
      selectedAttemptId: null,
      followingLatest: true,
      message: "Conectando con los servicios…",
      messageKind: "info",
      lastSocketSequence: null,
    };
  }

  changed() {
    this.revision += 1;
    this.onChange(this.state);
  }

  setServiceStatus(service, status) {
    if (service !== "api" && service !== "database") return;
    this.state[service] = status;
    this.changed();
  }

  setSocketStatus(status, message = "") {
    this.state.websocket = status;
    this.state.websocketMessage = message;
    this.changed();
  }

  setMessage(message, kind = "info") {
    this.state.message = message;
    this.state.messageKind = kind;
    this.changed();
  }

  beginSocketEpoch() {
    this.socketEpoch += 1;
    this.lastSequence = null;
    this.state.lastSocketSequence = null;
    this.changed();
    return this.socketEpoch;
  }

  applyWebSocketMessage(message, epoch) {
    if (epoch !== this.socketEpoch || !message || typeof message !== "object") return false;
    const sequence = Number(message.secuencia);
    if (Number.isFinite(sequence)) {
      if (this.lastSequence !== null && sequence <= this.lastSequence) return false;
      this.lastSequence = sequence;
      this.state.lastSocketSequence = sequence;
    }

    if (!EVENT_TYPES.has(message.evento)) return false;
    if (message.evento === "heartbeat" || message.evento === "pong") {
      this.state.lastHeartbeatAt = Date.now();
      this.state.websocket = "online";
      this.state.websocketMessage = "Conectado";
      this.changed();
      return true;
    }

    if (message.evento === "snapshot") {
      this.applySnapshot(message);
      return true;
    }

    this.applyMutation(message);
    return true;
  }

  applySnapshot(snapshot) {
    this.dataVersion += 1;
    const previousLatestId = asId(this.state.attempts[0]?.id_intento);
    if (Array.isArray(snapshot.ultimos_intentos)) {
      this.state.attempts = normalizeAttempts(snapshot.ultimos_intentos);
    }
    const latestId = asId(snapshot.resumen?.id_intento ?? this.state.attempts[0]?.id_intento);
    if (this.state.followingLatest) {
      this.state.selectedAttemptId = latestId;
    }
    const selectedIsCurrent = this.state.followingLatest || asId(this.state.selectedAttemptId) === latestId;
    if (selectedIsCurrent && Object.hasOwn(snapshot, "resumen")) this.state.summary = snapshot.resumen ?? null;
    if (selectedIsCurrent && Array.isArray(snapshot.contenedores)) this.state.containers = snapshot.contenedores.map((row) => ({ ...row }));
    if (latestId !== previousLatestId && this.state.followingLatest) {
      this.state.events = [];
      this.state.eventsStatus = latestId === null ? "empty" : "loading";
    }
    if (selectedIsCurrent && latestId !== null) this.state.eventsStatus = "loading";
    if (latestId === null && this.state.followingLatest) {
      this.state.summary = null;
      this.state.containers = [];
      this.state.events = [];
      this.state.eventsStatus = "empty";
      this.state.message = "Todavía no hay intentos registrados.";
      this.state.messageKind = "info";
    } else {
      this.state.message = "Datos sincronizados con el backend.";
      this.state.messageKind = "success";
    }
    this.state.websocket = "online";
    this.state.websocketMessage = "Conectado";
    this.changed();
  }

  applyMutation(message) {
    this.dataVersion += 1;
    const previousLatestId = asId(this.state.attempts[0]?.id_intento);
    if (Array.isArray(message.ultimos_intentos)) {
      this.state.attempts = normalizeAttempts(message.ultimos_intentos);
    } else if (message.datos_confirmados?.id_intento != null) {
      const changedId = asId(message.datos_confirmados.id_intento);
      const prior = this.state.attempts.find((row) => asId(row.id_intento) === changedId) ?? {};
      this.state.attempts = normalizeAttempts([
        { ...prior, ...message.datos_confirmados, id_intento: message.datos_confirmados.id_intento },
        ...this.state.attempts,
      ]);
    }

    const latestId = asId(message.resumen?.id_intento ?? this.state.attempts[0]?.id_intento);
    if (this.state.followingLatest) this.state.selectedAttemptId = latestId;
    const selectedIsCurrent = this.state.followingLatest || asId(this.state.selectedAttemptId) === latestId;
    if (selectedIsCurrent && Object.hasOwn(message, "resumen")) this.state.summary = message.resumen ?? null;
    if (selectedIsCurrent && Array.isArray(message.contenedores)) this.state.containers = message.contenedores.map((row) => ({ ...row }));
    if (selectedIsCurrent && message.snapshot_disponible === false) {
      this.state.summary = null;
      this.state.containers = [];
      this.state.events = [];
      this.state.eventsStatus = latestId === null ? "empty" : "loading";
    }
    if (latestId !== previousLatestId && this.state.followingLatest) {
      this.state.events = [];
      this.state.eventsStatus = latestId === null ? "empty" : "loading";
    }

    const changedId = asId(message.id_intento_modificado);
    if (message.evento === "clasificacion_registrada" && changedId === asId(this.state.selectedAttemptId)) {
      if (selectedIsCurrent && this.state.eventsStatus !== "loading") this.addEvent(message.datos_confirmados);
      else this.state.eventsStatus = "loading";
    }
    const confirmed = message.datos_confirmados ?? {};
    this.state.lastActivityAt = confirmed.fecha_hora ?? confirmed.fecha_hora_fin ?? Date.now();
    this.state.message = this.state.summary ? "Actualización confirmada recibida." : "Evento confirmado; recuperando el estado…";
    this.state.messageKind = "success";
    this.changed();
  }

  addEvent(row) {
    if (!row || typeof row !== "object") return;
    const identity = eventIdentity(row);
    if (identity && this.state.events.some((item) => eventIdentity(item) === identity)) return;
    this.state.events = [row, ...this.state.events].sort((a, b) => Number(b.id_evento ?? 0) - Number(a.id_evento ?? 0));
    this.state.eventsStatus = "ready";
  }

  applyRestAttempts(rows, dataVersionAtRequest) {
    if (dataVersionAtRequest !== this.dataVersion) return false;
    this.dataVersion += 1;
    this.state.attempts = normalizeAttempts(rows);
    if (this.state.followingLatest) {
      const latestId = asId(this.state.attempts[0]?.id_intento);
      const previousId = this.state.selectedAttemptId;
      this.state.selectedAttemptId = latestId;
      if (latestId === null) {
        this.state.summary = null;
        this.state.containers = [];
        this.state.events = [];
        this.state.eventsStatus = "empty";
      } else {
        if (latestId !== previousId || !this.state.summary) {
          this.state.summary = null;
          this.state.containers = [];
          this.state.events = [];
        }
        this.state.eventsStatus = "loading";
      }
    }
    this.changed();
    return true;
  }

  selectAttempt(attemptId) {
    this.dataVersion += 1;
    this.state.followingLatest = false;
    this.state.selectedAttemptId = asId(attemptId);
    this.state.summary = null;
    this.state.containers = [];
    this.state.events = [];
    this.state.eventsStatus = "loading";
    this.state.message = `Consultando el intento ${attemptId}…`;
    this.state.messageKind = "info";
    this.changed();
  }

  followLatest() {
    this.dataVersion += 1;
    this.state.followingLatest = true;
    this.state.selectedAttemptId = asId(this.state.attempts[0]?.id_intento);
    this.state.summary = null;
    this.state.containers = [];
    this.state.events = [];
    this.state.eventsStatus = this.state.selectedAttemptId === null ? "empty" : "loading";
    this.state.message = "Volviendo al intento más reciente…";
    this.state.messageKind = "info";
    this.changed();
  }

  applyAttemptDetail(attemptId, dashboard, events) {
    if (asId(attemptId) !== asId(this.state.selectedAttemptId)) return false;
    this.state.summary = dashboard?.resumen ?? null;
    this.state.containers = Array.isArray(dashboard?.contenedores) ? dashboard.contenedores.map((row) => ({ ...row })) : [];
    this.state.events = Array.isArray(events) ? events.slice().sort((a, b) => Number(b.id_evento ?? 0) - Number(a.id_evento ?? 0)) : [];
    this.state.eventsStatus = "ready";
    if (this.state.lastActivityAt === null && this.state.events[0]?.fecha_hora) {
      this.state.lastActivityAt = this.state.events[0].fecha_hora;
    }
    this.state.message = this.state.summary ? "Detalle histórico cargado." : "No se encontró el intento solicitado.";
    this.state.messageKind = this.state.summary ? "success" : "warning";
    this.changed();
    return true;
  }

  setEventsError(attemptId) {
    if (asId(attemptId) !== asId(this.state.selectedAttemptId)) return;
    this.state.eventsStatus = "error";
    this.changed();
  }
}
