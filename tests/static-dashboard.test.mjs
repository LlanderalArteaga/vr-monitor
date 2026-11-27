import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { API_BASE_URL, WEBSOCKET_URL } from "../config.mjs";

test("la configuración apunta a Vercel REST y a WSS directo, sin localhost", () => {
  assert.equal(API_BASE_URL, "https://vr-proxy-five.vercel.app/api");
  assert.equal(WEBSOCKET_URL, "wss://vr-practica33.duckdns.org/ws/monitor");
  assert.ok(!API_BASE_URL.includes("localhost"));
  assert.ok(!WEBSOCKET_URL.includes("localhost"));
});

test("la página usa rutas relativas para sus módulos y estilos", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /href="\.\/styles\.css"/);
  assert.match(html, /src="\.\/app\.mjs"/);
  assert.match(html, /lang="es"/);
});

test("el dashboard no escribe en API ni inserta HTML dinámico", async () => {
  const app = await readFile(new URL("../app.mjs", import.meta.url), "utf8");
  const api = await readFile(new URL("../api.mjs", import.meta.url), "utf8");
  assert.match(api, /method: "GET"/);
  assert.doesNotMatch(api, /method: "POST"|method: "PUT"|Authorization/);
  assert.doesNotMatch(app, /\.innerHTML\s*=|insertAdjacentHTML\s*\(/);
  assert.match(app, /\.textContent\s*=/);
});
