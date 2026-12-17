// SPDX-License-Identifier: AGPL-3.0-or-later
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
let choices = [],
  levels = {},
  primary = null,
  saveVersion = 0;
function pretty(s) {
  return (
    { xhigh: "Extra high", none: "None" }[s] || s[0].toUpperCase() + s.slice(1)
  );
}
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
  for (const b of foot.querySelectorAll("button,textarea,select"))
    b.disabled = !value;
}
function uncertain() {
  show("Delivery unknown. Check the conversation before sending again.");
  pending = false;
  enable(false);
}
let readRetries = 0;
function readFailure() {
  waiting = false;
  if (channel && !pending && !document.hidden && readRetries++ === 0) connect();
  else show("No reply · check the PC host and refresh");
}
async function call(action, args = {}) {
  if (pending) return;
  if (!online || ws?.readyState !== 1) {
    if (!["view", "list"].includes(action)) {
      remember();
      show("Offline · draft kept. Send when connected.");
      return;
    }
    show("Offline · will load when connected");
    return;
  }
  const write = !["list", "view"].includes(action);
  pending = write;
  waiting = true;
  request = crypto.randomUUID();
  sequence = -1;
  clearTimeout(timeout);
  const token = request;
  if (write) {
    remember();
    enable(false);
  }
  show(write ? "Sending…" : cache.size ? "Cached · updating…" : "Loading…");
  try {
    const packet = await channel.seal({ action, request, ...args });
    if (request !== token) return;
    timeout = setTimeout(() => {
      if (write) uncertain();
      else readFailure();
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
    else readFailure();
  }
};
const cache = new Map();
let pages = [],
  online = false,
  olderToken,
  olderTimer,
  saveTimer,
  queuedOlder = false,
  lastFrame = 0,
  dirty = false,
  waiting = false;
function persist() {
  clearTimeout(saveTimer);
  const version = ++saveVersion;
  const key = channel;
  if (!key || !Android.cache) return;
  saveTimer = setTimeout(async () => {
    try {
      let total = 0,
        items = [];
      for (const [k, v] of [...cache].reverse()) {
        const trimmed = Array.isArray(v) ? v.slice(0, 40) : v;
        const size = JSON.stringify(trimmed).length;
        if (total + size > 350000) continue;
        total += size;
        items.push([k, trimmed]);
      }
      const data = await key.pack({
        items: items.reverse(),
        drafts: [...drafts].filter(([, v]) => v && v.length <= 4500).slice(-20),
        id: current?.id || null,
        query,
      });
      if (key === channel && version === saveVersion) Android.cache(data);
    } catch {}
  }, 200);
}
function save(k, v) {
  cache.delete(k);
  cache.set(k, v);
  if (cache.size > 25) cache.delete(cache.keys().next().value);
  persist();
}
function cancelRead() {
  clearTimeout(timeout);
  clearTimeout(olderTimer);
  olderToken = null;
  queuedOlder = false;
  request = null;
  dirty = false;
  waiting = false;
}
function list() {
  if (pending) return;
  remember();
  cancelRead();
  current = null;
  main.scrollTop = 0;
  pages = [];
  const saved = cache.get("list:" + query);
  if (saved) render(saved, true);
  else if (!nav.querySelector("input")) render({ threads: [] }, true);
  persist();
  refresh();
}
function open(id, title) {
  if (pending) return;
  remember();
  cancelRead();
  current = { id, title };
  pages = cache.get(id) || [];
  clear();
  button(nav, "‹ Chats", list);
  element(nav, "div", title || "Conversation", "title");
  if (pages.length) {
    current = { ...pages[0], write: false, canReply: false };
    draw("open");
  } else element(main, "p", "Waiting for this conversation…");
  persist();
  refresh();
}
function refresh() {
  if (pending || (current && !current.id)) return;
  if (current?.id) call("view", { id: current.id });
  else call("list", { search: query });
}
function more() {
  const p = pages.at(-1);
  return (
    p?.more ??
    (p && !p.revision && p.offset + 1 < p.pages
      ? { offset: p.offset + 1 }
      : null)
  );
}
async function older() {
  const step = more();
  if (!step || olderToken || pending || !current?.id) return;
  if (!online || ws?.readyState !== 1) {
    queuedOlder = true;
    show("Offline · earlier messages queued");
    return;
  }
  const token = (olderToken = crypto.randomUUID());
  const fail = () => {
    if (token === olderToken) {
      olderToken = null;
      show("Couldn’t load earlier messages. Tap Earlier to retry.");
    }
  };
  olderTimer = setTimeout(fail, 20000);
  try {
    const packet = await channel.seal({
      action: pages[0].revision ? "older" : "view",
      request: token,
      id: current.id,
      ...step,
    });
    if (token === olderToken) Android.publish(channel.send, packet, token);
  } catch {
    fail();
  }
}
main.addEventListener("scroll", () => {
  if (
    current?.id &&
    main.scrollTop < 100 &&
    main.scrollHeight > main.clientHeight &&
    main.scrollTop < (main.scrollHeight - main.clientHeight) / 2
  )
    older();
});
function draw(mode) {
  const oldHeight = main.scrollHeight,
    scroll = main.scrollTop;
  const tail = oldHeight - main.clientHeight - scroll < 90;
  nav.replaceChildren();
  button(nav, "‹ Chats", list);
  if (more()) button(nav, "Earlier", older);
  if (dirty)
    button(nav, "Latest", () => {
      dirty = false;
      main.scrollTop = main.scrollHeight;
      refresh();
    });
  element(nav, "div", current.title || "Conversation", "title");
  main.replaceChildren();
  const rows = joinParts([...pages].reverse().flatMap((p) => p.messages));
  for (const [role, text] of rows) {
    const el = element(main, "article", "", role);
    element(
      el,
      "small",
      {
        you: "You",
        queued: "Queued",
        progress: "Progress",
        partial: "Partial answer",
        final: "Final answer",
      }[role] || "Codex",
    );
    if (role === "you" || role === "queued")
      el.append(document.createTextNode(text));
    else markdown(el, text);
  }
  if (!rows.length) element(main, "p", "Waiting for saved messages…");
  if (current.model)
    element(
      nav,
      "small",
      "Model · " +
        current.model +
        (current.effort ? " · " + pretty(current.effort) : ""),
    );
  if (
    (current.write || current.canReply) &&
    ["completed", "inProgress"].includes(current.status) &&
    !pending
  )
    composer(current);
  else {
    remember();
    foot.replaceChildren();
  }
  main.scrollTop =
    mode === "older"
      ? Math.max(0, scroll + main.scrollHeight - oldHeight)
      : mode === "open" || tail
        ? main.scrollHeight
        : scroll;
}
function state() {
  show(
    (current.write
      ? "TurnTether"
      : current.canReply
        ? "Desktop"
        : "Desktop · view only") +
      " · " +
      current.status +
      (current.revision
        ? " · watching"
        : " · restart PC host for full history"),
  );
}
function composer(v) {
  const busy = v.status === "inProgress";
  const mode = !v.id ? "new" : v.canReply ? "reply" : busy ? "steer" : "send";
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
  input.oninput = () => {
    remember();
    persist();
  };
  let picker, thinking;
  if (!busy && (v.choices || choices).length) {
    const options = element(foot, "div", "", "options");
    const modelField = element(options, "label", "Model");
    picker = element(modelField, "select");
    picker.setAttribute("aria-label", "Model for next turn");
    const names = v.choices || choices,
      initial = v.model || v.primary || primary;
    if (!initial || !names.includes(initial))
      element(picker, "option", initial || "Default model").value = "";
    for (const name of names) element(picker, "option", name).value = name;
    if (names.includes(initial)) picker.value = initial;
    const field = element(options, "label", "Thinking");
    thinking = element(field, "select");
    thinking.setAttribute("aria-label", "Thinking level");
    function populate() {
      const spec = (v.levels || levels)[picker.value];
      const values = spec?.supported || [];
      thinking.replaceChildren();
      if (!values.length) element(thinking, "option", "Default").value = "";
      for (const value of values)
        element(thinking, "option", pretty(value)).value = value;
      const chosen =
        picker.value === v.model && values.includes(v.effort)
          ? v.effort
          : spec?.preferred;
      if (values.includes(chosen)) thinking.value = chosen;
      else if (values.length) {
        const opt = document.createElement("option");
        opt.textContent = "Default";
        opt.value = "";
        thinking.prepend(opt);
        thinking.value = "";
      }
      thinking.disabled = values.length < 1;
    }
    picker.onchange = populate;
    populate();
  }
  function submit(action) {
    const text = input.value.trim();
    if (!text) return;
    if (new TextEncoder().encode(text).length > 2200)
      return show("Message is too long. Limit is 2,200 UTF-8 bytes.");
    if (
      action === "reply" &&
      !confirm(
        "Continue this same conversation in TurnTether? Only proceed if Desktop has finished. Avoid sending from Desktop at the same time. This is a text-only reply.",
      )
    )
      return;
    call(action, {
      id: current?.id,
      turn: current?.turn,
      text,
      model: picker?.value || undefined,
      effort: thinking?.value || undefined,
    });
  }
  button(
    foot,
    busy ? "Steer now" : mode === "reply" ? "Reply" : "Send",
    () => submit(mode),
    true,
  );
  if (busy) button(foot, "Queue next", () => submit("queue"));
}
function newChat() {
  if (pending) return;
  cancelRead();
  pages = [];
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

function render(v, cached = false) {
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
    persist();
    current = { id: v.id, title: current?.title };
    foot.replaceChildren();
    nav.replaceChildren();
    button(nav, "‹ Chats", list);
    show("Accepted · waiting for Codex");
    return;
  }
  if (v.choices) {
    choices = v.choices;
    primary = v.primary;
    levels = v.levels || {};
  }
  if (v.threads) {
    if (!cached) save("list:" + query, v);
    const prior = nav.querySelector("input");
    if (prior && prior === document.activeElement && prior.value !== query)
      return;
    const listTop = prior ? main.scrollTop : 0;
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
      const row = button(main, t.title, () => open(t.id, t.title));
      row.className = "row";
      element(row, "small", t.write ? "TurnTether · reply" : "Desktop");
    }
    main.scrollTop = listTop;
    return;
  }
  if (v.id !== current?.id) return;
  if (
    pages.length &&
    pages[0].revision !== v.revision &&
    main.scrollHeight - main.clientHeight - main.scrollTop > 120
  ) {
    dirty = true;
    draw("stay");
    show("New messages · tap Latest");
    return;
  }
  if (!v.revision || pages[0]?.revision !== v.revision) {
    pages = [];
    clearTimeout(olderTimer);
    olderToken = null;
  }
  v.title = v.title || current.title;
  current = v;
  pages[0] = v;
  save(v.id, pages);
  draw("update");
  state();
  if (!v.messages.length && more()) older();
  if (queuedOlder) {
    queuedOlder = false;
    older();
  }
}
function connect() {
  if (!channel) return;
  clearTimeout(retry);
  if (olderToken) {
    olderToken = null;
    queuedOlder = true;
  }
  const old = ws;
  online = false;
  lastFrame = Date.now();
  const sock = (ws = new WebSocket("wss://ntfy.sh/" + channel.receive + "/ws"));
  old?.close();
  show(cache.size ? "Cached · reconnecting…" : "Connecting…");
  sock.onmessage = async (e) => {
    if (ws !== sock) return;
    lastFrame = Date.now();
    try {
      const event = JSON.parse(e.data);
      if (event.event === "open") {
        online = true;
        if (!pending) {
          if (current && !current.id) show("New chat · ready");
          else refresh();
        }
        return;
      }
      if (event.event !== "message") return;
      const v = await channel.open(event.message);
      if (sock !== ws) return;
      if (olderToken && v.request === olderToken) {
        clearTimeout(olderTimer);
        olderToken = null;
        if (v.error || v.id !== current?.id) {
          show(v.error || "Refresh history");
          return;
        }
        pages.push(v);
        save(v.id, pages);
        draw("older");
        state();
        if (!v.messages.length && more()) older();
        return;
      }
      if (v.request !== request || v.sequence <= sequence) return;
      sequence = v.sequence;
      waiting = false;
      readRetries = 0;
      if (pending && v.id && !v.error && !v.accepted) {
        pending = false;
        drafts.delete(current?.id || "new");
        persist();
        current = { id: v.id };
        foot.replaceChildren();
      }
      render(v);
    } catch {}
  };
  sock.onclose = () => {
    if (sock !== ws) return;
    online = false;
    if (olderToken) {
      queuedOlder = true;
      olderToken = null;
    }
    if (pending) uncertain();
    else show("Offline · showing saved content");
    retry = setTimeout(connect, 4000);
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
$("#license").onclick = () => Android.showLicense();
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
  choices = [];
  levels = {};
  primary = null;
  drafts.clear();
  cache.clear();
  cancelRead();
  online = false;
  clearTimeout(saveTimer);
  pair();
};
window.goBack = () => {
  if (current) {
    list();
    return true;
  }
  return false;
};
function resume() {
  if (document.hidden || !channel || pending) return;
  if (!online || ws?.readyState !== 1 || Date.now() - lastFrame > 45000)
    connect();
  else if (Date.now() - last > 15000 && !waiting) refresh();
}
document.addEventListener("visibilitychange", resume);
window.addEventListener("online", resume);
setInterval(() => {
  if (!document.hidden && channel && !pending && Date.now() - lastFrame > 85000)
    connect();
}, 10000);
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
  try {
    const saved = await channel.unpack(Android.cached());
    for (const [k, v] of saved.items) cache.set(k, v);
    for (const [id, value] of saved.drafts || []) drafts.set(id, value);
    query = saved.query || "";
    if (saved.id && cache.has(saved.id)) open(saved.id);
    else list();
  } catch {}
  connect();
} else pair();
