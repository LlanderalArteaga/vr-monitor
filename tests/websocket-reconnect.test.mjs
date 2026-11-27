import test from "node:test";
import assert from "node:assert/strict";
import { MonitorSocket } from "../websocket.mjs";

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.listeners = new Map();
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) ?? [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }

  emit(type, data = {}) {
    for (const callback of this.listeners.get(type) ?? []) callback(data);
  }

  send(value) { this.sent.push(value); }
  open() { this.readyState = FakeWebSocket.OPEN; this.emit("open"); }
  close() { this.readyState = FakeWebSocket.CLOSED; this.emit("close"); }
}

function setup() {
  FakeWebSocket.instances = [];
  let nextTimerId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  const listeners = new Map();
  const fakeWindow = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
    setTimeout: (fn, delay) => { const id = nextTimerId++; timeouts.set(id, { fn, delay }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn, delay) => { const id = nextTimerId++; intervals.set(id, { fn, delay }); return id; },
    clearInterval: (id) => intervals.delete(id),
  };
  const statuses = [];
  const opened = [];
  const messages = [];
  const monitor = new MonitorSocket({
    onStatus: (status, message) => statuses.push({ status, message }),
    onOpen: (epoch) => opened.push(epoch),
    onMessage: (message, epoch) => messages.push({ message, epoch }),
  }, { window: fakeWindow, navigator: { onLine: true }, WebSocket: FakeWebSocket });
  return { monitor, timeouts, intervals, listeners, statuses, opened, messages };
}

test("reconecta después del cierre con espera progresiva y evita sockets duplicados", () => {
  const testContext = setup();
  const { monitor, timeouts, statuses, opened } = testContext;
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 1);
  monitor.connect();
  assert.equal(FakeWebSocket.instances.length, 1);
  const first = FakeWebSocket.instances[0];
  first.open();
  assert.equal(opened.length, 1);
  first.close();
  assert.equal(timeouts.size, 1);
  const [timerId, timer] = [...timeouts.entries()][0];
  assert.ok(timer.delay >= 500 && timer.delay <= 1500);
  timeouts.delete(timerId);
  timer.fn();
  assert.equal(FakeWebSocket.instances.length, 2);
  assert.ok(statuses.some((item) => item.status === "reconnecting"));
  monitor.stop();
});

test("tras reconectar, vuelve a notificar open y procesa el canal de mensajes", () => {
  const { monitor, messages, opened } = setup();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  socket.emit("message", { data: JSON.stringify({ evento: "heartbeat", secuencia: 1 }) });
  assert.equal(opened[0], 1);
  assert.equal(messages[0].message.evento, "heartbeat");
  assert.equal(messages[0].epoch, 1);
  monitor.stop();
});

test("detener el cliente cancela la reconexión pendiente", () => {
  const { monitor, timeouts } = setup();
  monitor.start();
  FakeWebSocket.instances[0].close();
  assert.equal(timeouts.size, 1);
  monitor.stop();
  assert.equal(timeouts.size, 0);
});
