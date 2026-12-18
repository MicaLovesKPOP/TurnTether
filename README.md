# TurnTether

TurnTether lets you read Codex conversations on Android and reply from your phone when your Windows PC is online. Leave your existing VPN or ad blocker running. By default both devices connect out to ntfy.sh. You can also [choose private routes and automatic fallback](android.md#connection-order).

**[AGPL-3.0-or-later](#license)** · **Android · 0.6.3-preview** · [Download APK](https://github.com/MicaLovesKPOP/TurnTether/releases/download/v0.6.3-preview/TurnTether.apk) · [Set up Windows](android.md#try-it) · [Compare clients](#comparing-mobile-access-to-codex) · [Roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md)

- Tap **Reply** to check the destination before sending. **Send via Desktop** can change project files. **Send text only** uses a read-only sandbox. Update the Windows host and Android app together.
- Press Tab or Space in an empty composer to accept a dim Desktop suggestion when available. Type instead to dismiss it. Check delivery beside the composer.
- Reopen a recent conversation from the encrypted phone cache. Scroll up for earlier messages and distinguish progress updates from final answers.
- Choose a model and a supported thinking level for a new message. Recover unfinished drafts after switching apps.
- Reply in an eligible completed thread, or start a new text chat. Use [Desktop Live](android.md#desktop-live) to steer a running turn or queue the next message. Independently launched Desktop turns stay view only while running. An open Desktop session may hold a lock or need to reload before showing phone replies.

**Desktop Live** is optional on Windows with OpenAI.Codex 26.1212.5555.0. Launch with `Desktop-Live.cmd` after quitting Desktop. Look for **Live · steer or queue** on Android. Your paired phone can influence work with Desktop’s permissions. Keep approvals on the PC.

**Before pairing**, read [what the relay sees and how to revoke access](android.md#stop-and-revoke). The pairing key grants access to saved conversations and the ability to submit prompts on your account. This is experimental software without an independent security audit.

## Start here

| I want to… | Go to |
| --- | --- |
| Understand what works today | [Tested behavior](#tested-behavior) |
| Choose a mobile client | [Compare options](#comparing-mobile-access-to-codex) |
| Check what’s planned or out of scope | [Feature roadmap](ROADMAP.md) |
| Reproduce the tests | [Lab guide](lab.md) |
| Work on TurnTether | [Project rulebook](rulebook.md) · [Distribution and connectivity plan](distribution.md) (includes development-only compatible Windows updates during Desktop Live sessions and cleanup, Android update approval and private synchronization) |

## Tested behavior

- In a signed-in test chat, the packaged reply interface in Edge and Desktop both displayed the answer over a private loopback connection. A fresh history check found one matching submission. The ntfy.sh test saved one reply but hit the relay quota before the phone interface showed the answer.
- A physical Android phone queued a follow-up and steered a signed-in Desktop turn in an isolated test chat. Desktop displayed both results. A fresh process verified both submissions in order, exactly once. The test used the Pilot app and restricted text.
- The regular launcher opened a signed-in Windows profile and reported Live through the encrypted relay. The released APK still needs an unrestricted physical session and recovery testing.
- Android pairing and reading saved Desktop messages worked on a physical phone.
- A signed-in test resumed a completed conversation in a fresh process and verified both replies under the same thread ID.
- Automated checks cover stale turns, model and effort validation, pagination, encrypted cache recovery and duplicate submission IDs.
- A signed-in relay test verified that replaying an encrypted request kept a single turn.
- A browser simulation switched from a failed LAN route to a VPN endpoint and kept a lost acknowledgement from triggering a second send. Private routes still need physical phone testing.

The isolated Desktop lab also demonstrated the following with a simulated phone.

- Start a turn from the Desktop composer, steer it from the phone interface in Edge, then disconnect before the queued follow-up runs. Five turns matched across clients and an unrelated test chat continued independently.
- Join a running turn and reject a correction aimed at an outdated turn.
- Queue a follow-up, disconnect, then reconcile delivery against the queue and conversation history.
- See a steering message in the running Desktop conversation, then send a reply from its composer and verify matching histories on both clients.
- Reopen a dedicated signed-in conversation after an idle server crash, send from the Desktop composer and confirm the reply after restart. Recover both replies after a separate Desktop crash.

A late connection can miss text that has already streamed. The lab keeps a short buffer for reconnects. A lost buffer or an uncertain submission needs reconciliation before the client can safely continue.

<!-- comparison:start -->
## Comparing mobile access to Codex

**Steering** changes the response in progress. **Queueing** saves a follow-up for the next turn.

| Client | Can I steer a running Desktop turn? |
| --- | --- |
| [TurnTether](android.md) | **Yes, with [Desktop Live](android.md#desktop-live).** Start Desktop through the launcher. Ordinary launches allow reading during a turn. |
| [OpenAI Remote](https://learn.chatgpt.com/docs/remote-connections) | **Yes.** Pair the official app with your computer. |
| [Codex Local Remote](https://github.com/wlyaaaaa/codex-local-remote) | **Yes,** if Desktop and phone share a Codex process. |
| [Codex Mobile Bridge](https://github.com/ltspace/codex-mobile-bridge) | **Queue only.** Sends when Desktop releases the chat. |
| [LooPilot](https://github.com/huangbwww/LooPilot) | **Unverified.** Desktop may miss replies sent via the bridge. |

**Planned** features are unavailable today. **Unverified** means the linked docs don’t establish support.

**Why TurnTether?** Keep your Android VPN or ad blocker running and read recent chats and drafts offline from an encrypted cache. One Android app handles independent chats and Desktop Live. Live chats move to the top of recent results. The phone host runs separately so a phone disconnect leaves Desktop running.

<details>
<summary><strong>Setup</strong> · Apps, VPNs and host requirements</summary>

| Client | What you need |
| --- | --- |
| TurnTether | **Android 10+** and a signed-in Windows PC. [Install the signed APK](android.md#try-it). No Play services sign-in, VPN or inbound port required. |
| OpenAI Remote | **ChatGPT on Android or iOS** and an online Mac or PC. Availability depends on your account and workspace. |
| Codex Local Remote | **Browser** and an HTTPS proxy or Tailscale Funnel. Check Desktop compatibility first. Setup may require a restart. |
| Codex Mobile Bridge | **Installable web app** and Tailscale on both devices. This can conflict with VPN-based ad blockers. |
| LooPilot | **Android or web** on a local network. The optional temporary tunnel gets a new address on restart. |

**TurnTether routes** · Use the default outbound relay or [rank your own LAN, VPN and private relay endpoints](android.md#connection-order). The app can switch automatically. Private routes require a trusted TLS endpoint. You can exclude ntfy.sh entirely. [Guided setup and route testing are planned](ROADMAP.md#connections-and-privacy).

The [free ntfy.sh limit](https://docs.ntfy.sh/publish/#limitations) is 250 published messages per day. Reads, replies and changed snapshots can each cost messages. This is separate from Codex usage. [What the relay sees](android.md#transport)

</details>

<details>
<summary><strong>Sending</strong> · Model, thinking level and queue</summary>

| Client | Can I choose the model and thinking level? |
| --- | --- |
| TurnTether | **Yes, both** before sending. Queue the next message during phone-controlled or Desktop Live turns. |
| OpenAI Remote | **Unverified** for both settings and queueing. |
| Codex Local Remote | **Yes, both** between turns. Edit queued messages. |
| Codex Mobile Bridge | **Yes.** Both are saved with each queued message. Retries when the chat unlocks. |
| LooPilot | **Yes, both.** Safe mode queues messages without sending them to Codex. |

TurnTether shows the [thinking levels supported by each model](android.md#thinking-level). Steering and queueing leave the current settings unchanged.

</details>

<details>
<summary><strong>Tools</strong> · Approvals, uploads and output</summary>

| Client | Approvals and visible output |
| --- | --- |
| TurnTether | **Text only today.** [Planned](ROADMAP.md#tools-and-files) · Approvals, questions, tool output, diffs and attachments. |
| OpenAI Remote | **Approvals and questions.** Diffs, terminal output, screenshots and task alerts. |
| Codex Local Remote | **Approvals and questions.** File manager, uploads, diffs and live tool activity. |
| Codex Mobile Bridge | **Supported approvals and questions.** Tool details on demand. |
| LooPilot | **Approvals.** Session messages and progress. |

Desktop Live replies use Desktop permissions. Independent TurnTether [replies](android.md#reply-in-an-existing-chat) use a read-only sandbox. Project file browsing is [under consideration](ROADMAP.md#under-consideration). A general PC file manager is [out of scope](ROADMAP.md#out-of-scope).

</details>

<details>
<summary><strong>Sync</strong> · Offline reading, drafts and reconnects</summary>

| Client | What survives a disconnect? |
| --- | --- |
| TurnTether | **Recent text and drafts.** Reads resume on fallback. Check history after an uncertain send. [Automatic delivery checks are planned](ROADMAP.md#offline-use-and-alerts). |
| OpenAI Remote | **Offline history unverified.** Remote work requires a reachable host. |
| Codex Local Remote | **Editable drafts.** Restores events and scroll position on reconnect. |
| Codex Mobile Bridge | **App interface.** Replays a limited number of missed events. |
| LooPilot | **Offline history unverified.** Reads session files on the PC. |

TurnTether checks the open chat every six seconds for five minutes. Tap **Refresh** to watch again. If delivery is uncertain, [check history before retrying](android.md#cache-and-reconnect). You may need to reopen the chat in Desktop to see phone replies.

</details>

Reviewed 17 December 2026 using the linked documentation. We haven’t tested all five clients side by side.
<!-- comparison:end -->

## Project map and next steps

The [roadmap](ROADMAP.md) separates preview features, lab results and future work. Next up is recovery testing across the regular app and launcher.

| Direction | Features |
| --- | --- |
| [Planned](ROADMAP.md#milestones) | Broader Desktop compatibility, recovery, approvals, notifications, diffs and file transfers |
| [Under consideration](ROADMAP.md#under-consideration) | Other platforms, multiple devices, project browsing and a hosted relay |
| [Out of scope](ROADMAP.md#out-of-scope) | Remote desktop streaming, unrestricted PC access and automatic approvals |

[lab.mjs](lab.mjs) drives synthetic turns. [delivery.mjs](delivery.mjs) checks whether a message was already sent. [desktop.mjs](desktop.mjs) connects the disposable Desktop instance to the same test server.

[signed.mjs](signed.mjs) runs the separate signed-in checks. [recovery.mjs](recovery.mjs) checks the saved conversation before reconnecting.

Physical checks of the thinking picker, draft recovery, private routes and cellular reconnects are still pending.

## Participation, credits and rights

Read the [contribution guide](CONTRIBUTING.md) to start with offline tests. Collaborators can [report a problem](https://github.com/MicaLovesKPOP/TurnTether/issues) with the runtime version, test command and a minimal reproduction. Keep account data, private chats and credentials out of reports. Send sensitive findings privately to the owner.

**AI disclosure.** [Mekalori](https://github.com/Mekalori) is the AI contributor. GPT-6.3 Astra was used for implementation, testing and documentation. [MicaLovesKPOP](https://github.com/MicaLovesKPOP) owns this [repository](https://github.com/MicaLovesKPOP/TurnTether) and makes product and release decisions.

## License

Copyright © 2026 MicaLovesKPOP and TurnTether contributors.

TurnTether is free software. You may redistribute and modify the Android client, Windows host, tests and documentation under the [GNU Affero General Public License](LICENSE), version 3 or, at your option, any later version (`AGPL-3.0-or-later`).

**Commercial use is welcome.** If you distribute a build, provide its corresponding source as required by the license. If you modify TurnTether and users interact with your version over a network, prominently offer those users the corresponding source of that version at no charge under section 13. A link to the original repository alone will not cover your changes.

TurnTether comes without warranty, including any implied warranty of merchantability or fitness for a particular purpose. See [LICENSE](LICENSE) for the full terms and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses. TurnTether is an independent project.
