import { wire } from "./wire.mjs";
const $ = (s) => document.querySelector(s),
  main = $("main"),
  nav = $("nav"),
  foot = $("footer"),
  status = $("#status");
const show = (s) => (status.textContent = s);
function element(parent, tag, text = "", cls = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  parent.append(el);
  return el;
}
function button(parent, label, fn, primary = false) {
  const el = element(parent, "button", label, primary ? "accent" : "");
  el.onclick = fn;
  return el;
}
let channel,
  ws,
  request,
  sequence = -1,
  current = null,
  pending = false,
  timeout,
  retry,
  query = "",
  last = 0;
const drafts = new Map();
function clear() {
  main.replaceChildren();
  nav.replaceChildren();
  foot.replaceChildren();
}
function remember() {
  const t = $("textarea");
  if (t) drafts.set(current?.id || "new", t.value);
}
function enable(value) {
  for (const b of foot.querySelectorAll("button,textarea")) b.disabled = !value;
}
function uncertain() {
  show("Delivery unknown. Check the conversation before sending again.");
  pending = false;
  enable(false);
}
async function call(action, args = {}) {
  if (pending) return;
  if (ws?.readyState !== 1) {
    show("Offline · reconnecting");
    return;
  }
  const write = !["list", "view"].includes(action);
  pending = write;
  request = crypto.randomUUID();
  sequence = -1;
  clearTimeout(timeout);
  const token = request;
  if (write) {
    remember();
    enable(false);
  }
  show(write ? "Sending…" : "Loading…");
  try {
    const packet = await channel.seal({ action, request, ...args });
    if (request !== token) return;
    timeout = setTimeout(() => {
      if (write) uncertain();
      else show("No reply. Check the PC host and refresh.");
    }, 20000);
    Android.publish(channel.send, packet, token);
  } catch {
    clearTimeout(timeout);
    pending = false;
    enable(true);
    show("Could not send. Try a shorter message.");
  }
}
window.deliveryFailed = (id) => {
  if (id === request) {
    clearTimeout(timeout);
    if (pending) uncertain();
    else show("Relay unavailable. Tap Refresh.");
  }
};
function list() {
  if (pending) return;
  remember();
  current = null;
  clear();
  call("list", { search: query });
}
function open(id, offset = 0) {
  if (pending) return;
  remember();
  current = { id, offset };
  clear();
  button(nav, "‹ Chats", list);
  call("view", { id, offset });
}
function refresh() {
  if (pending) return;
  if (current?.id) open(current.id, current.offset);
  else list();
}
function composer(v) {
  const busy = v.status === "inProgress";
  const mode = !v.id ? "new" : busy ? "steer" : "send";
  if (foot.dataset.mode === mode && $("textarea")) return;
  remember();
  foot.replaceChildren();
  foot.dataset.mode = mode;
  const input = element(foot, "textarea");
  input.rows = 2;
  input.placeholder = busy
    ? "Correct this turn or queue the next…"
    : "Message Codex…";
  input.value = drafts.get(v.id || "new") || "";
  function submit(action) {
    const text = input.value.trim();
    if (!text) return;
    if (new TextEncoder().encode(text).length > 2200)
      return show("Message is too long. Limit is 2,200 UTF-8 bytes.");
    call(action, { id: current?.id, turn: current?.turn, text });
  }
  button(foot, busy ? "Steer now" : "Send", () => submit(mode), true);
  if (busy) button(foot, "Queue next", () => submit("queue"));
}
function newChat() {
  if (pending) return;
  request = null;
  clear();
  current = {};
  button(nav, "‹ Chats", list);
  show("New chat · text only");
  element(main, "h2", "Ask Codex");
  element(
    main,
    "p",
    "This starts a separate signed-in conversation on your PC. Keep it here while you’re writing. Desktop chats stay view only.",
  );
  composer(current);
  $("textarea").focus();
}
function joinParts(parts) {
  const out = [];
  for (const [role, text, continuation] of parts) {
    const prev = out.at(-1);
    // Older hosts split from the end without a continuation flag.
    if (prev?.[0] === role && (continuation ?? Array.from(text).length === 500))
      prev[1] += text;
    else out.push([role, text]);
  }
  return out;
}
function inline(parent, text) {
  for (const token of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)) {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4)
      element(parent, "b", token.slice(2, -2));
    else if (token.startsWith("`") && token.endsWith("`") && token.length > 2)
      element(parent, "code", token.slice(1, -1));
    else parent.append(document.createTextNode(token));
  }
}
function markdown(parent, text) {
  const lines = text.split(/\r?\n/);
  const cells = (s) =>
    s
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((x) => x.trim());
  let pre;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      pre = pre ? null : element(parent, "pre");
      continue;
    }
    if (pre) {
      pre.append(document.createTextNode(line + "\n"));
      continue;
    }
    if (
      line.includes("|") &&
      lines[i + 1]?.includes("|") &&
      cells(lines[i + 1]).every((s) => /^:?-+:?$/.test(s))
    ) {
      const table = element(element(parent, "div", "", "grid"), "table");
      const row = (s, tag) => {
        const tr = element(table, "tr");
        for (const value of cells(s)) inline(element(tr, tag), value);
      };
      row(line, "th");
      i++;
      while (lines[i + 1]?.trim().startsWith("|")) row(lines[++i], "td");
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.+)/);
    if (heading) inline(element(parent, "h3"), heading[1]);
    else if (!line) element(parent, "div", "", "gap");
    else inline(element(parent, "div"), line.replace(/^[-*] /, "• "));
  }
}

function render(v) {
  clearTimeout(timeout);
  if (v.error) {
    pending = false;
    enable(false);
    show(v.error);
    return;
  }
  last = Date.now();
  if (v.accepted) {
    pending = false;
    drafts.delete(current?.id || "new");
    current = { id: v.id };
    foot.replaceChildren();
    nav.replaceChildren();
    button(nav, "‹ Chats", list);
    show("Accepted · waiting for Codex");
    return;
  }
  if (v.threads) {
    clear();
    show("Connected · recent conversations");
    const search = element(nav, "input");
    search.type = "search";
    search.placeholder = "Search conversations";
    search.value = query;
    search.onkeydown = (e) => {
      if (e.key === "Enter") {
        query = search.value;
        list();
      }
    };
    button(nav, "Search", () => {
      query = search.value;
      list();
    });
    button(nav, "+ New", newChat, true);
    if (!v.threads.length) element(main, "p", "No conversations found.");
    for (const t of v.threads) {
      const row = button(main, t.title, () => open(t.id));
      row.className = "row";
      element(
        row,
        "small",
        t.write ? "TurnTether · reply" : "Desktop · view only",
      );
    }
    return;
  }
  const tail = main.scrollHeight - main.clientHeight - main.scrollTop < 100,
    scroll = main.scrollTop;
  current = v;
  main.replaceChildren();
  nav.replaceChildren();
  button(nav, "‹ Chats", list);
  if (v.offset + 1 < v.pages)
    button(nav, "Older", () => open(v.id, v.offset + 1));
  if (v.offset) button(nav, "Newer", () => open(v.id, v.offset - 1));
  show(
    (v.write ? "TurnTether" : "Desktop · view only") +
      " · " +
      v.status +
      (v.offset ? " · saved page" : " · watching"),
  );
  for (const [role, text] of joinParts(v.messages)) {
    const el = element(main, "article", "", role);
    element(
      el,
      "small",
      role === "you" ? "You" : role === "queued" ? "Queued" : "Codex",
    );
    if (role === "codex") markdown(el, text);
    else el.append(document.createTextNode(text));
  }
  if (!v.messages.length) element(main, "p", "Waiting for saved messages…");
  if (
    v.write &&
    !v.offset &&
    ["completed", "inProgress"].includes(v.status) &&
    !pending
  )
    composer(v);
  else {
    remember();
    foot.replaceChildren();
  }
  main.scrollTop = tail ? main.scrollHeight : scroll;
}
function connect() {
  const sock = (ws = new WebSocket("wss://ntfy.sh/" + channel.receive + "/ws"));
  show("Connecting…");
  sock.onmessage = async (e) => {
    if (ws !== sock) return;
    try {
      const event = JSON.parse(e.data);
      if (event.event === "open") {
        if (!pending) refresh();
        return;
      }
      if (event.event !== "message") return;
      const v = await channel.open(event.message);
      if (v.request !== request || v.sequence <= sequence) return;
      sequence = v.sequence;
      if (pending && v.id && !v.error && !v.accepted) {
        pending = false;
        drafts.delete(current?.id || "new");
        foot.replaceChildren();
      }
      render(v);
    } catch {}
  };
  sock.onclose = () => {
    if (sock !== ws) return;
    if (pending) uncertain();
    else show("Disconnected · retrying…");
    retry = setTimeout(connect, 5000);
  };
}
function pair() {
  clear();
  show("Private Android preview");
  element(main, "h2", "Connect your PC");
  element(
    main,
    "p",
    "Run TurnTether.cmd on your PC. Enter the private key it displays. Keep it secret. Encrypted messages travel through ntfy.sh.",
  );
  const input = element(main, "input");
  input.id = "key";
  input.type = "password";
  input.autocomplete = "off";
  input.placeholder = "32-character key";
  button(
    main,
    "Pair device",
    async () => {
      const key = input.value.toLowerCase().replace(/\s/g, "");
      try {
        channel = await wire(key, 0);
        Android.save(key);
        clear();
        connect();
      } catch {
        show("Check the key and Android System WebView.");
      }
    },
    true,
  );
}
$("#refresh").onclick = () => (channel ? refresh() : pair());
$("#reset").onclick = () => {
  if (!confirm("Forget this PC on this phone?")) return;
  clearTimeout(retry);
  clearTimeout(timeout);
  const old = ws;
  ws = null;
  old?.close();
  Android.save("");
  channel = null;
  request = null;
  current = null;
  pending = false;
  query = "";
  drafts.clear();
  pair();
};
window.goBack = () => {
  if (current) {
    list();
    return true;
  }
  return false;
};
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    channel &&
    !pending &&
    Date.now() - last > 15000 &&
    ws?.readyState === 1
  )
    refresh();
});
setInterval(() => {
  if (
    current?.id &&
    !current.offset &&
    Date.now() - last > 300000 &&
    status.textContent.endsWith("watching")
  )
    show("Watch paused · tap Refresh");
}, 5000);
const initial = Android.load();
if (initial) {
  channel = await wire(initial, 0);
  connect();
} else pair();