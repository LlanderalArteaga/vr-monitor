import { WEBSOCKET_URL } from "./config.mjs";

export class MonitorSocket {
  constructor({ onStatus, onMessage, onOpen }, platform = { window: globalThis.window, navigator: globalThis.navigator, WebSocket: globalThis.WebSocket }) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.onOpen = onOpen;
    this.window = platform.window;
    this.navigator = platform.navigator;
    this.WebSocketImpl = platform.WebSocket;
    this.socket = null;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.attempt = 0;
    this.stopped = false;
    this.epoch = 0;
    this.networkListener = () => {
      if (this.navigator.onLine) this.connect();
      else {
        this.onStatus("offline", "Sin conexión de red");
        if (this.socket && this.socket.readyState < this.WebSocketImpl.CLOSING) this.socket.close(1001, "Sin conexión de red");
      }
    };
  }

  start() {
    this.window.addEventListener("online", this.networkListener);
    this.window.addEventListener("offline", this.networkListener);
    this.connect();
  }

  connect() {
    if (this.stopped || !this.navigator.onLine) {
      this.onStatus("offline", "Sin conexión de red");
      return;
    }
    if (this.socket && this.socket.readyState !== this.WebSocketImpl.CLOSED) return;
    if (this.reconnectTimer !== null) {
      this.window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.onStatus(this.attempt === 0 ? "connecting" : "reconnecting", "Abriendo canal seguro…");
    const epoch = ++this.epoch;
    let socket;
    try {
      socket = new this.WebSocketImpl(WEBSOCKET_URL);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.addEventListener("open", () => {
      if (socket !== this.socket || this.stopped) return;
      this.attempt = 0;
      this.onStatus("online", "Conectado");
      this.startPing(socket);
      this.onOpen(epoch);
    });
    socket.addEventListener("message", (event) => {
      if (socket !== this.socket || this.stopped) return;
      try {
        this.onMessage(JSON.parse(event.data), epoch);
      } catch {
        this.onStatus("online", "Conectado; se ignoró un mensaje inválido");
      }
    });
    socket.addEventListener("error", () => {
      if (socket === this.socket && !this.stopped) this.onStatus("reconnecting", "Error de conexión; reintentando…");
    });
    socket.addEventListener("close", () => {
      if (socket !== this.socket || this.stopped) return;
      this.stopPing();
      this.socket = null;
      this.scheduleReconnect();
    });
  }

  startPing(socket) {
    this.stopPing();
    this.pingTimer = this.window.setInterval(() => {
      if (socket.readyState === this.WebSocketImpl.OPEN) socket.send(JSON.stringify({ evento: "ping" }));
    }, 20_000);
  }

  stopPing() {
    if (this.pingTimer !== null) this.window.clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer !== null) return;
    this.stopPing();
    const base = Math.min(30_000, 1_000 * (2 ** Math.min(this.attempt, 5)));
    const delay = Math.round(base * (0.5 + Math.random()));
    this.attempt += 1;
    this.onStatus("reconnecting", `Reconexión en ${Math.ceil(delay / 1000)} s`);
    this.reconnectTimer = this.window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  stop() {
    this.stopped = true;
    this.window.removeEventListener("online", this.networkListener);
    this.window.removeEventListener("offline", this.networkListener);
    if (this.reconnectTimer !== null) this.window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopPing();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < this.WebSocketImpl.CLOSING) socket.close(1000, "Página cerrada");
  }
}
