// Đăng nhập gói Claude ngay trên giao diện app, không cần mở Terminal.
// App chạy lệnh chính thức `claude setup-token` ở phía sau (trong một terminal ảo vì lệnh này cần terminal),
// lấy đường link đăng nhập cho người dùng mở trong trình duyệt, nhận lại mã Claude hiển thị sau khi đăng nhập,
// rồi đọc mã kết nối dài hạn (sk-ant-oat01-...) mà lệnh in ra.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Terminal ảo rộng 500 cột để đường link và mã không bị xuống dòng giữa chừng.
const PTY_WRAPPER = `
import os, pty, sys, fcntl, termios, struct, select
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 500, 0, 0))
    os.execvp(sys.argv[1], sys.argv[1:])
inputs = [fd, 0]
while True:
    r, _, _ = select.select(inputs, [], [])
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if 0 in r:
        data = os.read(0, 65536)
        if data:
            os.write(fd, data)
        else:
            inputs = [fd]
os.waitpid(pid, 0)
`;

const SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const URL_RE = /https:\/\/\S+\/oauth\/authorize\?\S+/;
const TOKEN_RE = /sk-ant-oat\d*-[A-Za-z0-9_-]{20,}/;

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, " ").replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\r/g, "\n");

export class ClaudeLoginError extends Error {}

export function createClaudeLogin({ bin = "claude", python = "python3", timeoutMs = 30_000 } = {}) {
  let session = null;

  function stop() {
    if (!session) return;
    clearTimeout(session.timer);
    session.child.kill("SIGKILL");
    rm(session.home, { recursive: true, force: true }).catch(() => {});
    session = null;
  }

  // Đợi đến khi output của lệnh khớp mẫu, báo lỗi (chỉ xét phần in ra sau mốc `from`), lệnh thoát, hoặc hết giờ.
  function waitFor(re, { errorRe = null, from = 0 } = {}) {
    const s = session;
    return new Promise((resolve, reject) => {
      const check = () => {
        const text = stripAnsi(s.output);
        const m = text.match(re);
        if (m) return finish(() => resolve(m[0]));
        const err = errorRe && stripAnsi(s.output.slice(from)).match(errorRe);
        if (err) {
          const text = err[0].replace(/\s+/g, " ").trim();
          const msg = /wasn't accepted|invalid|expired|already used/i.test(text)
            ? "Mã không đúng hoặc đã hết hạn (có thể copy chưa đủ, đã dùng rồi, hoặc là mã của lần đăng nhập trước). Bấm Đăng nhập Claude lại để lấy mã mới."
            : `Claude báo lỗi: ${text.slice(0, 200)}`;
          return finish(() => reject(new ClaudeLoginError(msg)));
        }
        if (s.exited) return finish(() => reject(new ClaudeLoginError(lastLines(s.output) || "Lệnh đăng nhập Claude đã dừng.")));
      };
      const timer = setTimeout(() => finish(() => reject(new ClaudeLoginError("Claude không phản hồi, hãy thử lại."))), timeoutMs);
      const finish = (fn) => {
        clearTimeout(timer);
        s.listeners.delete(check);
        fn();
      };
      s.listeners.add(check);
      check();
    });
  }

  function lastLines(output) {
    return stripAnsi(output)
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l && !/^[·✢✳✶✻✽*]+$/.test(l))
      .slice(-3)
      .join(" ")
      .slice(0, 300);
  }

  return {
    // Bắt đầu đăng nhập: trả về đường link để người dùng mở trong trình duyệt.
    async start() {
      stop();
      const home = await mkdtemp(path.join(tmpdir(), "pancake-claude-login-"));
      const env = { ...process.env, HOME: home, TERM: "xterm-256color", BROWSER: "none" };
      delete env.ANTHROPIC_API_KEY;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      let child;
      try {
        child = spawn(python, ["-c", PTY_WRAPPER, bin, "setup-token"], { env, cwd: home, stdio: ["pipe", "pipe", "pipe"] });
      } catch (e) {
        await rm(home, { recursive: true, force: true });
        throw new ClaudeLoginError(`Không chạy được lệnh đăng nhập: ${e.message}`);
      }
      const s = { child, home, output: "", exited: false, listeners: new Set(), timer: null };
      session = s;
      const notify = () => s.listeners.forEach((fn) => fn());
      child.stdout.on("data", (d) => {
        s.output += d;
        notify();
      });
      child.stderr.on("data", (d) => {
        s.output += d;
        notify();
      });
      child.on("error", (e) => {
        s.output += e.code === "ENOENT" ? "Máy chủ thiếu python3 hoặc Claude Code." : e.message;
        s.exited = true;
        notify();
      });
      child.on("close", () => {
        s.exited = true;
        notify();
      });
      child.stdin.on("error", () => {});
      // Phiên đăng nhập chỉ giữ trong 10 phút.
      s.timer = setTimeout(() => session === s && stop(), SESSION_TIMEOUT_MS);
      try {
        return await waitFor(URL_RE);
      } catch (e) {
        stop();
        throw e;
      }
    },

    // Nhận mã người dùng dán từ trang Claude, trả về mã kết nối dài hạn.
    async finish(code) {
      if (!session) throw new ClaudeLoginError("Phiên đăng nhập đã hết hạn, bấm Đăng nhập Claude lại.");
      const clean = String(code || "").trim();
      if (!clean) throw new ClaudeLoginError("Chưa dán mã từ trang Claude.");
      const from = session.output.length;
      session.child.stdin.write(clean);
      await new Promise((r) => setTimeout(r, 300));
      session.child.stdin.write("\r");
      try {
        return await waitFor(TOKEN_RE, { errorRe: /[^\n]*(invalid|error|failed|expired|denied)[^\n]*/i, from });
      } finally {
        stop();
      }
    },

    cancel: stop,
  };
}
