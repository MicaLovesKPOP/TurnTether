// SPDX-License-Identifier: AGPL-3.0-or-later
import { routes, privateSocket } from "./routes.mjs";
import { quota, PUBLIC_BUDGET } from "./quota.mjs";
import { applyDelta, viewPayload } from "./sync.mjs";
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
let sendingAction, replyDraft;
const replyDialog=$("#replyDialog");
function cancelReply(message="Cancelled · Draft kept.") {
  replyDraft=null;
  pending=false;
  waiting=false;
  if(replyDialog.open)replyDialog.close();
  enable(true);
  receipt(message,true);
  if(current?.id)state();
}
$("#cancelReply").onclick=()=>cancelReply();
replyDialog.oncancel=e=>{e.preventDefault();cancelReply();};
function confirmReply(v){
  if(!replyDraft || !pending || sendingAction!=="replyCheck" ||
      v.target!==replyDraft.id || v.turn!==replyDraft.turn ||
      !["replyDesktop","replyIndependent"].includes(v.route))
    return cancelReply("Could not verify this chat. No reply sent.");
  const desktop=v.route==="replyDesktop";
  $("#replyTitle").textContent=current.title||"Confirm reply";
  $("#replyDetail").textContent=desktop
    ? "Desktop owns this chat. Codex can use tools and change files with Desktop permissions. Approvals stay on the PC."
    : "This sends a text-only reply through the independent host. It cannot change project files.";
  const send=$("#confirmReply");
  send.textContent=desktop?"Send via Desktop":"Send text only";
  send.onclick=()=>{
    if(!replyDraft || replyDraft.id!==current?.id || replyDraft.turn!==current?.turn)
      return cancelReply("Conversation changed. No reply sent.");
    const args=replyDraft;
    replyDraft=null;
    pending=false;
    replyDialog.close();
    enable(true);
    call(v.route,args);
  };
  receipt("Ready to confirm · No reply sent yet");
  replyDialog.showModal();
}
function receipt(message="",error=false) {
  const box=$("#delivery");
  box.toggleAttribute("data-error",error);
  box.textContent=message;
}
function uncertain() {
  if(sendingAction==="replyCheck")return cancelReply("Could not verify the reply destination. No reply sent.");
  receipt("Delivery unknown · Check history before resending. Your draft is saved.",true);
  show("Delivery unknown. Check the conversation before sending again.");
  pending = false;
  $("#uncertain").hidden = false;
  enable(false);
}
let config = JSON.parse(Android.routes?.() || "{}");
let candidates = routes(config), selected = 0, detach;
let leaseVersion=0, syncBase=null, syncRevision=0, leaseRequested=null;
let appForeground=true;
const visible=()=>appForeground&&!document.hidden;
const publicBudget=quota({limit:PUBLIC_BUDGET.phone,reserve:20,
  read:()=>Android.loadQuota?.() ?? null,
  write:data=>Android.saveQuota?.(data) ?? false});
function transmit(packet, token, critical=false) {
  if (!online || ws?.readyState !== 1) return window.deliveryFailed(token);
  if (candidates[selected].url) ws.send(packet);
  else {
    if (!publicBudget.take(critical)) return window.deliveryFailed(token, 429);
    Android.publish(channel.send, packet, token);
  }
}
for (const up of document.querySelectorAll("#privateRoutes button")) {
  up.onclick = () => {
    const row = up.parentNode;
    row.previousElementSibling?.before(row);
  };
}
$("#route").onclick = () => {
  for (const id of config.order ?? ["lan","vpn","relay"])
    $("#privateRoutes").append($("#" + id).closest("div"));
  for (const id of ["lan","vpn","relay"]) $("#" + id).value = config[id] || "";
  $("#ntfy").checked = candidates.some(r => !r.url);
  $("#routeError").textContent = "";
  $("#settings").showModal();
};
$("#cancelRoutes").onclick = () => $("#settings").close();
$("#applyRoutes").onclick = () => {
  if (pending) { $("#routeError").textContent = "Wait for the current send."; return; }
  const order = Array.from(document.querySelectorAll("#privateRoutes input"), el => el.id);
  const next = {ntfy:$("#ntfy").checked, order};
  for (const id of ["lan","vpn","relay"]) next[id] = $("#" + id).value.trim();
  try {
    const checked = routes(next);
    Android.saveRoutes(JSON.stringify(next));
    candidates = checked;
    config = next;
    $("#settings").close();
    connect();
  } catch { $("#routeError").textContent = "Choose ntfy.sh or enter a valid wss://host address without a path."; }
};
let readRetries = 0;
function readFailure() {
  waiting = false;
  if (channel && !pending && visible() && readRetries++ === 0) connect((selected + 1) % candidates.length);
  else show("No reply · check the PC host and refresh");
}
async function call(action, args = {}) {
  if (pending) return;
  if (!online || ws?.readyState !== 1) {
    if (!["view", "list"].includes(action)) {
      remember();
      receipt("Offline · Draft kept. Send when connected.",true);
      return;
    }
    show("Offline · will load when connected");
    return;
  }
  const write = !["list", "view"].includes(action);
  pending = write;
  waiting = true;
  request = crypto.randomUUID();
  syncBase=null; syncRevision=0;
  sequence = -1;
  clearTimeout(timeout);
  const token = request, connection = ws;
  if (write) {
    remember();
    persist();
    sendingAction=action;
    receipt(action==="replyCheck" ? "Checking which app owns this chat…" : "Sending to PC…");
    enable(false);
  }
  show(action==="replyCheck" ? "Checking reply destination…" : write ? "Sending…" : cache.size ? "Cached · updating…" : "Loading…");
  try {
    const packet = await channel.seal({ action, request, receipts:write, ...args, ...(leaseVersion===1 && candidates[selected].url?{leaseVersion:1}:{}) });
    if (request !== token || ws !== connection) return;
    timeout = setTimeout(() => {
      if (write) uncertain();
      else readFailure();
    }, 20000);
    transmit(packet, token, write);
  } catch {
    clearTimeout(timeout);
    pending = false;
    enable(true);
    receipt("Could not send. Try a shorter message.",true);
  }
}
window.deliveryFailed = (id, statusCode, retryAfter) => {
  if (statusCode === 429 && retryAfter !== undefined) publicBudget.coolDown(retryAfter);
  if (statusCode === 429 && id === olderToken) {
    clearTimeout(olderTimer);olderToken=null;
    show("Public relay paused · Earlier messages remain cached");return;
  }
  if (id === request) {
    clearTimeout(timeout);
    if (pending) uncertain();
    else if(statusCode===429) waiting=false;
    else readFailure();
    if (statusCode === 429) show("ntfy rate limit reached. Try a private route or wait before refreshing.");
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
  receipt();
  clearTimeout(timeout);
  clearTimeout(olderTimer);
  olderToken = null;
  queuedOlder = false;
  request = null;
  syncBase=null; syncRevision=0;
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
    current = { ...pages[0], write: false, canReply: false, desktopSteer: false, desktopQueue: false };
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
    if (token === olderToken) transmit(packet, token);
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
    (current.write || current.canReply || current.desktopSteer) &&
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
      : current.desktopReply ? "Desktop · ready" : current.desktopSteer ? "Desktop · live" : current.canReply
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
  const layout = v.desktopSteer ? (v.desktopQueue ? "desktopQueue" : "desktopSteer") : mode;
  const suggestion = v.status==="completed" && v.nativeSuggestion===true && typeof v.suggestion === "string" && v.suggestion.trim() ? v.suggestion : "";
  function hint(input) {
    input.dataset.hint=suggestion;
    input.setAttribute("aria-label",suggestion ? "Message. Press Tab or Space to accept the suggestion." : "Message");
    input.title=suggestion ? "Desktop suggestion" : "";
    input.toggleAttribute("data-suggestion",!!suggestion);
    input.placeholder=suggestion || input.dataset.normal;
    input.rows=suggestion && !input.value ? Math.min(4,Math.max(2,Math.ceil(suggestion.length/35))) : 2;
  }
  if (foot.dataset.mode === layout && $("textarea") && !busy) {
    hint($("textarea"));
    enable(true);
    return;
  }
  if (busy && foot.dataset.mode === layout && $("textarea")) { enable(true); return; }
  remember();
  foot.replaceChildren();
  foot.dataset.mode = layout;
  const input = element(foot, "textarea");
  input.rows = 2;
  input.dataset.normal = v.desktopSteer && !v.desktopQueue ? "Steer active Desktop work…" : busy
    ? "Correct this turn or queue the next…"
    : "Message Codex…";
  input.value = drafts.get(v.id || "new") || "";
  hint(input);
  function accept(e) {
    if (input.value || !input.dataset.hint || e.isComposing || input.disabled) return;
    e.preventDefault();
    input.value=input.dataset.hint;
    input.setSelectionRange(input.value.length,input.value.length);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  }
  input.onkeydown=e=>{
    if((e.key===" "||e.key==="Tab") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat)accept(e);
  };
  input.onbeforeinput=e=>{
    if(e.data===" "&&e.inputType==="insertText"&&e.cancelable)accept(e);
  };
  input.oninput = e => {
    if (!e.isComposing && input.value===" " && e.data===" " && input.dataset.hint && e.inputType==="insertText")
      input.value=input.dataset.hint;
    input.rows=input.value||!input.dataset.hint ? 2 : Math.min(4,Math.max(2,Math.ceil(input.dataset.hint.length/35)));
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
    if (!text) return receipt(input.dataset.hint ? "Press Tab or Space to accept the suggestion first." : "Enter a message first.",true);
    if (new TextEncoder().encode(text).length > 2200)
      return receipt("Message is too long. Limit is 2,200 UTF-8 bytes.");
    const args={
      id: current?.id,
      turn: current?.turn,
      desktop: current?.desktopSteer || undefined,
      text,
      model: picker?.value || undefined,
      effort: thinking?.value || undefined,
    };
    if(action==="reply"){
      replyDraft=args;
      return call("replyCheck",{id:args.id,turn:args.turn});
    }
    call(action,args);
  }
  button(
    foot,
    busy ? "Steer now" : mode === "reply" ? "Reply" : "Send",
    () => submit(mode),
    true,
  );
  if (busy && (!v.desktopSteer || v.desktopQueue)) button(foot, "Queue next", () => submit("queue"));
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
    "This starts a separate signed-in conversation on your PC. Keep it here while you’re writing. Use Desktop Live on the PC to steer Desktop turns.",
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
  if(v.route)return confirmReply(v);
  if (v.error) {
    if(pending && sendingAction==="replyCheck")return cancelReply(v.error+" Draft kept.");
    if(!pending){ show(v.error); return; }
    pending = false;
    const unknown=/unknown|uncertain|cannot confirm|before trying again/i.test(v.error);
    if(unknown)uncertain();
    else {
      enable(true);
      receipt(v.error+" Draft kept.",true);
    }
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
    receipt(sendingAction==="queue" ? "Queued by Codex · Waiting for the current turn" :
      sendingAction==="steer" ? "Correction received by Codex" : "Sent · Codex accepted your message");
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
    show(cached ? "Saved conversations" : v.liveDesktop ? "Connected · Desktop Live" : "Connected · recent conversations");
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
      element(row, "small", !cached && t.live ? "● Live · steer or queue" : t.write ? "TurnTether · reply" : "Desktop");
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
  if(v.status==="completed" && current?.status==="inProgress" && !$("#delivery").hasAttribute("data-error"))
    receipt("Codex finished");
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
function connect(index = 0) {
  if (!channel || pending) return;
  clearTimeout(retry);
  clearTimeout(timeout);
  waiting = false;
  if (olderToken) {
    olderToken = null;
    queuedOlder = true;
  }
  selected = index;
  $("#upgrade").hidden=true;
  leaseVersion=0;syncBase=null;syncRevision=0;leaseRequested=null;
  const route = candidates[index];
  detach?.();
  detach = null;
  const old = ws;
  ws = null;
  online = false;
  lastFrame = Date.now();
  old?.close();
  $("#route").textContent = "Connecting · " + route.label;
  show(cache.size ? "Cached · reconnecting…" : "Connecting…");
  let sock;
  function failed() {
    if (sock !== ws) return;
    online = false;
    clearTimeout(timeout);
    if (pending) uncertain();
    else show("Offline · showing saved content");
    detach?.();
    ws = null;
    sock?.close();
    $("#route").textContent = "Offline · Connections";
    const next = (index + 1) % candidates.length;
    if(visible())retry = setTimeout(() => connect(next), next ? 100 : 4000);
  }
  try {
    sock = ws = new WebSocket(route.url || "wss://ntfy.sh/" + channel.receive + "/ws");
  } catch { sock = null; failed(); return; }
  function ready(probe) {
    if (sock !== ws) return;
    leaseVersion=probe?.leaseVersion===1?1:0;
    online = true;
    lastFrame = Date.now();
    $("#route").textContent = route.label + " · Connections";
    if (current && !current.id) show("New chat · ready");
    else refresh();
  }
  function receive(v) {
    if (sock !== ws) return;
    lastFrame = Date.now();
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
    if(v.syncDelta){
      try{
        const changed=applyDelta(syncBase,syncRevision,v);
        syncBase=changed.view;syncRevision=changed.revision;
        v={...changed.view,sequence:v.sequence,request:v.request};
      }catch{
        syncBase=null;syncRevision=0;
        if(!pending)refresh(); // read-only resnapshot, never resend a mutation
        return;
      }
    } else if(v.id && Array.isArray(v.messages) && !v.error){
      syncBase=viewPayload(v);syncRevision=0;
    }
    if(v.received){
      if(pending)receipt("PC received your message · Waiting for Codex…");
      return;
    }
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
  }
  if (route.url) {
    detach = privateSocket(sock, channel, ready, receive, failed, 6000, {
      foreground:visible,
      identity:()=>JSON.parse(Android.identity?.()||"null"),
      renew:()=>{
        leaseRequested=leaseVersion===1&&visible()&&!pending&&!waiting&&current?.id&&syncBase?.id===current.id?request:null;
        return leaseRequested;
      },
      heartbeat:probe=>{
        const offer=probe.upgrade,button=$("#upgrade");
        button.hidden=!offer||!Android.update||offer.until<=Date.now();
        if(!button.hidden){
          button.textContent="Update TurnTether to "+offer.version;
          button.onclick=()=>{
            if(sock!==ws||!online||pending||waiting||offer.until<=Date.now())return show("Wait for a private connection and finish pending requests.");
            Android.update(JSON.stringify(offer));
          };
        }
        lastFrame=Date.now();
        if(leaseVersion===1&&visible()&&!pending&&!waiting&&current?.id&&
          ((!syncBase) || (leaseRequested&&leaseRequested===request&&!probe.renewed)))refresh();
        leaseRequested=null;
      }
    });
    return;
  }
  const opening = setTimeout(failed, 10000);
  detach = () => clearTimeout(opening);
  sock.onmessage = async (e) => {
    if (ws !== sock) return;
    lastFrame = Date.now();
    try {
      const event = JSON.parse(e.data);
      if (event.event === "open" && !online) {
        clearTimeout(opening);
        ready();
      } else if (event.event === "message") receive(await channel.open(event.message));
    } catch {}
  };
  sock.onclose = sock.onerror = failed;
}
function pair() {
  clear();
  show("Private Android preview");
  element(main, "h2", "Connect your PC");
  element(
    main,
    "p",
    "Run TurnTether.cmd on your PC. Enter the private key it displays. Keep it secret. Choose your routes in Connection settings. Messages are encrypted.",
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
$("#uncertain").onclick = () => { $("#uncertain").hidden = true; };
$("#refresh").onclick = () => {
  if (!channel) pair();
  else if (!online || selected > 0) connect();
  else refresh();
};
$("#reset").onclick = () => {
  if(pending)return;
  replyDraft=null;
  if (!confirm("Forget this PC on this phone?")) return;
  clearTimeout(retry);
  clearTimeout(timeout);
  const old = ws;
  ws = null;
  old?.close();
  detach?.();
  Android.save("");
  Android.saveRoutes("{}");
  config = {};
  candidates = routes();
  $("#route").textContent = "Connection settings";
  $("#uncertain").hidden = true;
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
  if(replyDialog.open){cancelReply();return true;}
  if (current) {
    list();
    return true;
  }
  return false;
};
function resume() {
  if (!visible() || !channel || pending) return;
  if (!online || selected > 0 || ws?.readyState !== 1 || Date.now() - lastFrame > 45000)
    connect();
  else if (Date.now() - last > 15000 && !waiting) refresh();
}
window.turnTetherForeground=active=>{
  appForeground=!!active;
  if(active)resume();
  else {
    clearTimeout(retry);
    remember();
    persist();
  }
};
document.addEventListener("visibilitychange", resume);
window.addEventListener("online", resume);
setInterval(() => {
  if (visible() && channel && !pending && !candidates[selected]?.url && Date.now() - lastFrame > 85000)
    connect();
}, 10000);
setInterval(() => {
  if (
    current?.id &&
    !current.offset &&
    leaseVersion!==1 &&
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
