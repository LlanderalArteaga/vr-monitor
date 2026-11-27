import { API_BASE_URL, REST_TIMEOUT_MS } from "./config.mjs";

async function requestJson(path) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REST_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`La API respondió HTTP ${response.status}.`);
    }
    return await response.json();
  } finally {
    window.clearTimeout(timeout);
  }
}

export const getHealth = () => requestJson("/health");
export const getReadiness = () => requestJson("/ready");
export const getLatestAttempts = () => requestJson("/intentos/ultimos");

export async function getAttemptDetail(attemptId) {
  const id = encodeURIComponent(String(attemptId));
  const [dashboard, events] = await Promise.all([
    requestJson(`/intentos/${id}/dashboard`),
    requestJson(`/intentos/${id}/eventos`),
  ]);
  return { dashboard, events };
}
