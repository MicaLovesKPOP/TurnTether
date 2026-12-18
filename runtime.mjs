// SPDX-License-Identifier: AGPL-3.0-or-later
// A private stdio channel to a child we own. Never attach by process name.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

export class Runtime extends EventEmitter {
  #child;
  #pending = new Map();
  #seq = 0;
  #exit;
  #closing = false;
  constructor(exe, cwd, profile) {
    super();
    if (!path.isAbsolute(exe)) throw Error("Absolute executable required");
    const env = {};
    for (const k of [
      "PATH",
      "SystemRoot",
      "WINDIR",
      "ComSpec",
      "PATHEXT",
      "SYSTEMDRIVE",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "HOME",
      "APPDATA",
      "LOCALAPPDATA",
      "CODEX_HOME",
      "LANG",
      "USERNAME",
      "USERDOMAIN",
    ])
      if (process.env[k]) env[k] = process.env[k];
    const c = (this.#child = spawn(
      exe,
      ["app-server", "--stdio", "-c", "analytics.enabled=false"],
      {
        env: profile ?? env,
        cwd,
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    ));
    this.#exit = new Promise((resolve) => {
      const end = (code) => {
        if (this.dead) return;
        this.dead = true;
        for (const [id, p] of this.#pending) {
          clearTimeout(p.timer);
          p.reject(Error(p.method + " disconnected"));
        }
        this.#pending.clear();
        resolve(code);
        this.emit("ended", this.#closing);
      };
      c.once("exit", end);
      c.once("error", () => end(-1));
    });
    c.stdin.on("error", () => {
      if (!this.dead && !this.#closing) c.kill();
    });
    createInterface({ input: c.stdout, crlfDelay: Infinity }).on(
      "line",
      (line) => {
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (!m || typeof m !== "object") return;
        if (m.method) {
          if (m.id != null) {
            // This qualification never accepts tool calls or permission requests.
            this.#write({
              id: m.id,
              error: {
                code: -32601,
                message: "No interactive requests supported",
              },
            });
          } else this.emit("event", m);
          return;
        }
        const p = this.#pending.get(m.id);
        if (!p) return;
        this.#pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(Error(p.method + " RPC " + m.error.code));
        else p.resolve(m.result);
      },
    );
  }
  #write(m) {
    if (!this.dead && !this.#closing)
      this.#child.stdin.write(JSON.stringify(m) + "\n");
  }
  call(method, params = {}, timeout = 15000) {
    if (this.dead || this.#closing)
      return Promise.reject(Error("runtime unavailable"));
    return new Promise((resolve, reject) => {
      const id = ++this.#seq;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(Error(method + " timeout"));
      }, timeout);
      this.#pending.set(id, { method, timer, resolve, reject });
      this.#write({ method, id, params });
    });
  }
  async start(local = false) {
    this.init = await this.call("initialize", {
      clientInfo: { name: "turntether", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    this.#write({ method: "initialized", params: {} });
    if (local) return;
    const a = await this.call("account/read", { refreshToken: false });
    if (a.account?.type !== "chatgpt" || !a.userId)
      throw Error("ChatGPT sign-in required");
    this.identity = createHash("sha256")
      .update(JSON.stringify([a.userId, a.account.workspaceName]))
      .digest("hex");
    console.log("Bundled runtime signed in via ChatGPT");
  }
  async crashForTest() {
    if (this.dead || this.#closing) throw Error("No running child");
    this.#child.kill("SIGKILL");
    await this.#exit;
  }
  async close({maintenance=false}={}) {
    if (this.dead) return;
    this.#closing = true;
    this.#child.stdin.end();
    if(maintenance){
      if(await this.#exit!==0)throw Error("Unclean maintenance shutdown");
      return;
    }
    const controller = new AbortController();
    try {
      const code = await Promise.race([
        this.#exit,
        delay(8000, -2, { signal: controller.signal }),
      ]);
      if (code === -2) {
        this.#child.kill();
        await this.#exit;
      }
      if (code !== 0) throw Error("unclean child shutdown " + code);
    } finally {
      controller.abort();
    }
  }
}