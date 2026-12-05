// Hẹn giờ tự động gửi báo cáo theo giờ Việt Nam: nhiều giờ trong ngày, mỗi giờ chọn gửi số "hôm nay" hoặc "hôm qua (chốt)".
// Nếu máy chủ tắt đúng giờ gửi, lần khởi động sau sẽ chạy bù.

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const VN_OFFSET_MS = 7 * HOUR; // Việt Nam không đổi giờ theo mùa

export const RANGES = { today: "hôm nay", yesterday: "hôm qua (chốt)" };
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const two = (n) => String(n).padStart(2, "0");
const vn = (ms) => new Date(ms + VN_OFFSET_MS);
const dayLabel = (ms) => `${two(vn(ms).getUTCDate())}/${two(vn(ms).getUTCMonth() + 1)}`;
const timeLabel = (ms) => `${two(vn(ms).getUTCHours())}:${two(vn(ms).getUTCMinutes())}`;

// 0h (giờ Việt Nam) của ngày chứa thời điểm ms.
export function vnDayStart(ms) {
  const d = vn(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - VN_OFFSET_MS;
}

export function nextDailyRun(nowMs, hour, minute = 0) {
  const at = vnDayStart(nowMs) + Number(hour) * HOUR + (Number(minute) || 0) * 60_000;
  return at > nowMs ? at : at + DAY;
}

// NGÀY KINH DOANH (anh 18/11: báo cáo SALE phải khớp báo cáo tổng / POS / MKT / sổ Bộ não): ngày D = 20:00 D-1 → 20:00 D giờ VN.
// Mốc 20:00 gần nhất ≤ ms (từ 20:00 là sang ngày kinh doanh hôm sau).
export function dauNgayKD(ms) {
  return vnDayStart(ms + 4 * HOUR) - 4 * HOUR;
}
// Khoảng thời gian cần tổng hợp: hôm nay (20:00 hôm qua → bây giờ), hôm qua (trọn ngày 20:00 → 20:00), hoặc N giờ gần nhất.
export function rangeWindow(range, nowMs) {
  const dau = dauNgayKD(nowMs);
  if (range === "yesterday") return { sinceMs: dau - DAY, untilMs: dau, label: `Hôm qua ${dayLabel(dau)} (chốt 20:00 ${dayLabel(dau - DAY)} → 20:00 ${dayLabel(dau)})` };
  if (range === "today") return { sinceMs: dau, untilMs: nowMs, label: `Hôm nay ${dayLabel(dau + DAY)} (20:00 ${dayLabel(dau)} → ${timeLabel(nowMs)})` };
  const hours = { "24h": 24, "3d": 72, "7d": 168 }[range] || 24;
  const name = hours === 24 ? "24 giờ qua" : `${hours / 24} ngày qua`;
  const since = nowMs - hours * HOUR;
  return { sinceMs: since, untilMs: nowMs, label: `${name} (${dayLabel(since)} ${timeLabel(since)} → ${dayLabel(nowMs)} ${timeLabel(nowMs)})` };
}

// Làm sạch danh sách giờ gửi người dùng nhập: đúng định dạng HH:MM, bỏ trùng, sắp theo giờ.
export function cleanSchedules(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && TIME_RE.test(String(e.time)) && RANGES[e.range])
    .map((e) => ({ time: String(e.time), range: e.range }))
    .filter((e) => !seen.has(`${e.time}|${e.range}`) && seen.add(`${e.time}|${e.range}`))
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(0, 24);
}

export function createScheduler({ store, jobs, now = () => Date.now(), tickMs = 60_000 }) {
  async function reschedule() {
    const s = await store.getSettings();
    let next = null;
    if (s.autoEnabled) {
      for (const entry of cleanSchedules(s.schedules)) {
        const [h, m] = entry.time.split(":").map(Number);
        const at = nextDailyRun(now(), h, m);
        if (!next || at < next.at) next = { at, ...entry };
      }
    }
    await store.setState({ nextRunAt: next?.at ?? null, nextRun: next ? { time: next.time, range: next.range } : null });
    return next?.at ?? null;
  }

  async function tick() {
    const state = await store.getState();
    if (!state.nextRunAt || now() < state.nextRunAt || jobs.status().running) return;
    const { sinceMs, untilMs, label } = rangeWindow(state.nextRun?.range || "yesterday", now());
    await jobs.run({ sinceMs, untilMs, label, trigger: "schedule" });
    await reschedule();
  }

  // APP TỔNG — bản chạy thử trên máy: không tự chạy theo lịch (tránh chạy chồng + gửi trùng với VPS)
  const timer = process.env.APP_TONG_LOCAL === "1" ? null : setInterval(() => tick().catch((e) => console.error("Lỗi hẹn giờ:", e)), tickMs);
  timer?.unref?.();
  // Khởi động: hẹn giờ nếu chưa có lịch (giữ nguyên lịch đã quá hạn để còn chạy bù).
  store.getState().then((state) => {
    if (!state.nextRunAt || (!state.nextRun && state.nextRunAt > now())) reschedule();
  });

  return {
    reschedule,
    tick,
    stop() {
      clearInterval(timer);
    },
  };
}
