// Gọi API nội bộ của Bộ não (khung APP TỔNG) từ SALE: ký HMAC "conn|mod_sale|ts" bằng PORTAL_SSO_SECRET.
import { createHmac } from "node:crypto";

export const coNao = () => Boolean(process.env.PORTAL_URL && process.env.PORTAL_SSO_SECRET);

export async function goiNao(method, duong, body, timeoutMs = 60000) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", process.env.PORTAL_SSO_SECRET || "").update(`conn|mod_sale|${ts}`).digest("hex");
  const r = await fetch(`${process.env.PORTAL_URL}/api/internal${duong}`, {
    method, headers: { "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": sig, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
