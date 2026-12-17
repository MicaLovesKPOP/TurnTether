// SPDX-License-Identifier: AGPL-3.0-or-later
// Only run on an isolated desktop with a dedicated test conversation.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocketServer, WebSocket } from "ws";

export async function desktopProbe({
  env,
  root,
  url,
  token,
  threadId,
  until,
  exe,
  upstreamFactory,
}) {
  const app = path.resolve(exe, "..", "..", "ChatGPT.exe");
  const route = "/" + randomBytes(32).toString("hex");
  const methods = new Set(),
    confirmed = new Set(),
    sockets = new Set();
  const service = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    path: route,
    perMessageDeflate: false,
    verifyClient: ({ origin }) => !origin,
  });
  await once(service, "listening");
  let sent = false;
  let read = false,
    attached = false;
  let child,
    failure,
    listed = false,
    steered = false,
    completed = false;
  service.on("connection", (client) => {
    const attachId = randomBytes(16).toString("hex");
    const upstream = upstreamFactory
      ? upstreamFactory()
      : new WebSocket(url, {
          headers: { Authorization: "Bearer " + token },
          perMessageDeflate: false,
        });
    sockets.add(client);
    sockets.add(upstream);
    const pending = new Map(),
      early = [];
    const stop = () => {
      for (const socket of [upstream, client]) {
        sockets.delete(socket);
        socket.terminate();
      }
    };
    for (const socket of [client, upstream]) {
      socket.on("error", stop);
      socket.on("close", () => {
        if (sockets.has(socket)) stop();
      });
    }
    upstream.on("open", () => {
      for (const data of early) upstream.send(data);
      early.length = 0;
    });
    client.on("message", (data) => {
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return stop();
      }
      if (!m || typeof m !== "object" || Array.isArray(m)) return stop();
      if (m.method) {
        methods.add(m.method);
        if (m.id == null && m.method !== "initialized") return;
        if (m.method === "thread/resume" && m.params?.threadId !== threadId)
          return stop();
        if (
          m.method === "turn/start" &&
          !sent &&
          m.params?.threadId === threadId &&
          m.params.input?.length === 1 &&
          m.params.input[0].type === "text" &&
          m.params.input[0].text?.trim() === "TurnTetherReply" &&
          fs.existsSync(path.join(root, "request-send"))
        ) {
          sent = true;
          pending.set(m.id, m.method);
          upstream.send(
            JSON.stringify({
              id: m.id,
              method: m.method,
              params: {
                threadId,
                input: [
                  {
                    type: "text",
                    text: m.params.input[0].text,
                    text_elements: [],
                  },
                ],
              },
            }),
          );
          return;
        }
        // Never allow the fixture UI to provision Windows or change host settings.
        if (
          m.id != null &&
          !/^(initialize|getAuthStatus|account\/read|account\/gatewayOAuth\/read|project\/list|configRequirements\/read|config\/read|experimentalFeature\/list|windowsSandbox\/readiness|remoteControl\/status\/read|mcpServerStatus\/list|model\/list|thread\/(list|read|turns\/list|items\/list|queue\/list|resume|loaded\/list|unsubscribe))$/.test(
            m.method,
          )
        ) {
          client.send(
            JSON.stringify({
              id: m.id,
              error: {
                code: -32601,
                message: "Not available in the isolated lab",
              },
            }),
          );
          return;
        }
        if (m.id != null) pending.set(m.id, m.method);
      }
      if (upstream.readyState === 1) upstream.send(data.toString());
      else if (early.length < 64) early.push(data.toString());
      else stop();
    });
    upstream.on("message", (data) => {
      const m = JSON.parse(data),
        method = pending.get(m.id);
      if (m.id === attachId) {
        attached = m.result?.thread?.id === threadId;
        if (!attached) console.error("join failed", m.error?.code);
        return;
      }
      if (
        method === "thread/read" &&
        m.result?.thread?.id === threadId &&
        !read
      ) {
        read = true;
        upstream.send(
          JSON.stringify({
            id: attachId,
            method: "thread/resume",
            params: { threadId, excludeTurns: true },
          }),
        );
      }
      if (method && !m.method) {
        pending.delete(m.id);
        if (!m.error) confirmed.add(method);
      }
      if (client.readyState !== 1) return;
      const text = data.toString();
      client.send(text);
      if (
        method === "thread/list" &&
        m.result?.data?.some((t) => t.id === threadId)
      )
        listed = true;
      if (m.params?.threadId === threadId && text.includes("LAB_STEER"))
        steered = true;
      if (m.method === "turn/completed" && m.params.threadId === threadId)
        completed = true;
    });
  });
  function ui() {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, "observed.json")));
    } catch {
      return {};
    }
  }
  function report() {
    return {
      read,
      attached,
      initialized: confirmed.has("initialize"),
      listed,
      resumed: confirmed.has("thread/resume"),
      steered,
      completed,
      requests: methods.size,
      sent: confirmed.has("turn/start"),
    };
  }
  async function close() {
    fs.writeFileSync(path.join(root, "stop-desktop"), "");
    if (child?.pid && child.exitCode === null)
      await Promise.race([
        once(child, "exit"),
        wait(5200, undefined, { ref: false }),
      ]);
    for (const s of sockets) s.terminate();
    service.close();
    try {
      console.log(
        "Probe",
        JSON.parse(fs.readFileSync(path.join(root, "observed.json"))),
      );
    } catch {
      console.log("No UI evidence");
    }

    console.log(
      "Desktop evidence",
      report(),
      "window closed",
      fs.existsSync(path.join(root, "window-closed")),
      "process exited before job cleanup",
      fs.existsSync(path.join(root, "window-exited")),
    );
  }
  try {
    child = spawn(
      "python.exe",
      [
        "-B",
        fileURLToPath(new URL("./desktop_lab.py", import.meta.url)),
        app,
        threadId,
      ],
      {
        windowsHide: true,
        cwd: root,
        env: {
          ...env,
          CODEX_ELECTRON_USER_DATA_PATH: path.join(root, "profile"),
          TURNTETHER_PHYSICAL_LAB: process.argv.includes("--physical-test") ? "1" : "0",
          CODEX_SQLITE_HOME: env.CODEX_HOME,
          CODEX_APP_SERVER_WS_URL:
            "ws://127.0.0.1:" + service.address().port + route,
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    child.stderr.on("data", (d) => console.error(d.toString().slice(-350)));
    child.on("error", (e) => (failure = e));
    await until(() => {
      if (failure) throw failure;
      if (child.exitCode !== null)
        throw Error("Desktop exit " + child.exitCode);
      return report().initialized;
    }, 16000);
    await until(
      () =>
        attached &&
        (ui().invoked || (upstreamFactory && ui().TTConnected)) &&
        confirmed.has("thread/turns/list"),
      upstreamFactory || process.argv.includes("--shared-test") ? 28000 : 19500,
    );
    if (upstreamFactory && !confirmed.has("account/read"))
      throw Error("Desktop did not check local account");
    async function crashForTest() {
      if (child.exitCode !== null) throw Error("no active window");
      fs.writeFileSync(path.join(root, "crash-desktop"), "");
      await until(() => child.exitCode !== null, 6000);
      if (child.exitCode !== 73) throw Error("unexpected window exit");
    }
    return {
      close,
      report,
      ui,
      crashForTest,
      running: () => child.exitCode === null && sockets.size > 0,
    };
  } catch (e) {
    await close();
    throw e;
  }
}
