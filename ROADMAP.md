# TurnTether feature roadmap

**Android and Windows · 0.6.3-preview · 17 December 2026**

The goal is to leave a task running in Codex Desktop, pick up the same conversation on Android, correct it or answer a question, and return to the PC with one coherent history. The PC runs Codex. The phone should be free to disconnect at any time.

[Desktop control](#desktop-control) · [Chats](#chats-and-models) · [Tools and files](#tools-and-files) · [Offline use](#offline-use-and-alerts) · [Connections](#connections-and-privacy) · [Setup](#setup-and-recovery) · [Other ideas](#under-consideration) · [Boundaries](#out-of-scope) · [Test plan](#milestones)

## How to read the plan

**Today** describes the regular preview built from this repository. **Lab only** means demonstrated in isolation and unavailable in regular use. **Planned** means intended work, with no promised date. **Under consideration** means there is no commitment yet. **Out of scope** means there is no plan to add it.

The [Android guide](android.md) explains how to use the preview. The [lab guide](lab.md) records the tests and their limits. An implemented feature can still need device testing.

## Desktop control

| Task | Today and intended behavior |
| --- | --- |
| Follow a running Desktop chat | **Today** · Read saved text. Updates can lag or miss partial output. **Planned** · Follow live progress, identify gaps and catch up from history. |
| Correct a running Desktop turn | **Today** · Opt in to Desktop Live. Steer an acknowledged Desktop turn. Reject stale or disconnected turns. |
| Queue a Desktop follow-up | **Today** · Queue text on a confirmed live turn. **Planned** · Edit or cancel queued work. |
| Stop work | **Planned.** Confirm the conversation and active turn before stopping. A lost connection must never stop work. |
| Reply after Desktop finishes | **Today** · Confirm Desktop or independent text-only permissions before sending. The host checks ownership again at send time. Independent replies may need a reload. **Planned** · Show the reply on both devices without reopening the chat. |
| Start work on the phone | **Today** · Start a separate text chat, steer or queue while the current TurnTether host controls it. **Planned** · Start a task in a chosen Desktop project with its normal permissions. |
| Switch between devices | **Today** · Avoid sending from both at once. **Planned** · Show which device is active, reconcile concurrent actions and preserve one history. |

**Two ways to use TurnTether.** Keep the existing independent host for people who only need saved chats and text replies. Start Desktop with [Desktop Live](android.md#desktop-live) to share confirmed active turns. A session started independently stays view-only while active. Never forcibly take it over.

## Chats and models

| Task | Today and intended behavior |
| --- | --- |
| Find a conversation | **Today** · Recent chats and title search. **Planned** · Page through older chats, group by project and show activity, time and project so identical titles are distinguishable. |
| Read long answers | **Today** · Earlier pages, basic Markdown, tables, code and progress labels. **Planned** · Search within a chat, copy code or messages and collapse lengthy progress updates. |
| Return to a chat | **Today** · Cached pages, earlier history and a jump to the latest messages. **Planned** · Restore the reading position and mark messages received while away. |
| Choose how Codex responds | **Today** · Select a model and one of its supported thinking levels before sending. Saved settings appear when available. **Planned** · Distinguish the active turn’s settings from the next turn’s selection when the runtime reports both. |
| Prepare follow-ups | **Today** · Tab or Space to accept a Desktop suggestion when available, drafts and explicit phone-side queueing. **Planned** · Inspect, edit and reorder pending messages where Codex supports it. Show which settings will apply. |
| Send longer prompts | **Today** · Up to 2,200 UTF-8 bytes. **Planned** · Show remaining capacity and support longer messages on capable routes without splitting a prompt into multiple turns. |

## Tools and files

The preview supports text replies in a read-only sandbox. It cannot handle interactive tool requests, upload attachments or show tool output. The following capabilities depend on the host’s permissions.

| Capability | Plan |
| --- | --- |
| Questions | **Planned** · Show the actual choices or free-text request. Mark it resolved if someone answers on Desktop. |
| Approvals | **Planned** · Show the action, target and permission requested. Approve or deny one pending request. Reject expired, changed or already answered requests. |
| Work details | **Planned** · Expand tool activity, commands, bounded output, test results and errors on demand. Mark truncated output. |
| Review changes | **Planned** · Inspect changed files and diffs, and preview screenshots or artifacts returned by the task. |
| Attachments | **Planned** · Select images or files, see the destination and size before sending, cancel a transfer and download task outputs. Keep large files off the text relay. |
| Browse project files | **Under consideration** · Read files within the selected workspace. General PC file management is [out of scope](#out-of-scope). |

## Offline use and alerts

| Task | Today and intended behavior |
| --- | --- |
| Read and draft offline | **Today** · Encrypted recent text, searches and drafts. **Planned** · Show cache age, let users choose retention and clear cached content without unpairing. |
| Resume after switching apps | **Today** · Keep saved content visible and resume navigation or pending history reads. **Planned** · Recover missed events and disclose gaps after suspension or a host restart. |
| Resolve a missing acknowledgement | **Today** · A warning asks you to check history. **Lab only** · Matched a queued message to history. **Planned** · Automatically show pending, recorded or still unknown. A receipt does not mean the task succeeded. |
| Compose without a connection | **Today** · Send again explicitly when online. **Planned** · Offer the saved draft for review in the original conversation, with a warning if the turn has changed. |
| Know when to come back | **Planned** · Opt-in Android alerts for completion, failure, questions and approvals. Open the relevant chat, deduplicate alerts and hide sensitive lock-screen previews by default. |

## Connections and privacy

| Capability | Today and intended behavior |
| --- | --- |
| Reach the PC | **Today** · Outbound ntfy.sh by default. Optional LAN, existing VPN and private relay routes need trusted TLS endpoints. **Planned** · Guided setup and a connection test for each route. |
| Switch routes | **Today** · Rank private endpoints, optionally fall back to ntfy.sh or exclude it. **Planned** · Show why a switch occurred and test transitions on real Wi-Fi and cellular networks. |
| Keep an ad blocker | **Today** · No VPN required. TurnTether never starts one. A VPN address alone cannot enforce network isolation. |
| Follow long tasks | **Today** · Check every six seconds for five minutes. Refresh to resume. **Planned** · Stream changes on private links, combine relay updates and show quota or retry information when available. |
| Protect conversations | **Today** · Encrypted packets and local cache. Relays still see metadata. **Planned** · Android device-backed key protection where available, optional app lock and controls for screenshots and sensitive previews. |
| Pair and revoke | **Today** · One phone and PC, manual key entry and host-side key removal. **Planned** · Short-lived QR pairing, device confirmation, key rotation and explicit revocation from the PC. |

See [connection order](android.md#connection-order) for configuration and [transport](android.md#transport) for quota and privacy limits. Private connections have passed browser and loopback checks. Physical network tests remain open.

## Setup and recovery

| Capability | Today and intended behavior |
| --- | --- |
| Install and update | **Today** · Signed APK with matching source and setup guide. **Planned** · Unified product releases, selective component updates, coordinated tandem upgrades and rollback. **Development branch** · Offline release manifest preparation, signed asset discovery, staging and compatibility journal; opt-in scheduled checks, verified downloads, graceful maintenance windows with compatible attached Desktop Live sessions, automatic installation and download cleanup, manual rollback, private Android inventory and native install consent implemented. Live installation and schedule qualification remain pending. See [distribution and connectivity workstreams](distribution.md). |
| Start and stop | **Today** · One-click Desktop Live, optional login shortcut and separate phone stop command. **Planned** · PC status panel. |
| Recover after failure | **Today** · Bounded phone-host restarts from the launcher. **Planned** · Restore Desktop subscriptions and reconcile delivery after an engine crash. |
| Handle Desktop changes | **Today** · Pinned Windows package with ordinary launch fallback. **Planned** · Qualify additional versions. |
| Diagnose problems | **Planned** · Show connection, host version, last sync and delivery state. Let users preview a redacted diagnostic report before sharing. |
| Use the phone comfortably | **Today** · Black theme and touch controls. **Planned** · Test larger fonts, TalkBack, narrow screens and keyboard navigation. Keep frequent actions reachable during reconnects. |

## Under consideration

These are open product decisions. They have no assigned milestone.

- **Other platforms** · Browser or installable web client, iOS, and macOS or Linux hosts. Android and Windows come first.
- **More devices** · Multiple paired phones or PCs, per-device permissions and a read-only guest mode.
- **Organization** · Pin, rename, archive or branch chats, full-text search across conversations and project file browsing.
- **Advanced monitoring** · Subagent views, context and usage indicators, and watching several tasks at once.
- **Convenience** · Voice input, home-screen widgets, and a hosted relay option for people who cannot run their own.

## Out of scope

- **Full remote desktop access** · Screen streaming, global mouse or keyboard control, a general remote shell and unrestricted PC file management.
- **A replacement Codex service** · Running models on the phone, continuing PC tasks with the PC offline or bypassing account, workspace or host permissions.
- **Managing the phone’s VPN** · Installing a VPN, taking over Android’s VPN slot or disabling an ad blocker.
- **Silent actions** · Automatically approving requests, replaying uncertain prompts, sending offline drafts without review or forcibly taking control of another session.

## Milestones

**Milestone 1 is in preview.** A physical Pilot phone steered and queued in one signed-in test chat. The regular launcher connected to a normal Windows profile. The release still needs a physical everyday session and broader recovery testing. See [evidence](lab.md#desktop-live-preview).

1. **Share a live Desktop turn.** Start work in Desktop, join from a physical phone, steer once, queue once and verify both histories. Reject an outdated correction. Disconnect the phone and finish on Desktop. Confirm unrelated work continues.
2. **Make switching devices dependable.** Test lost acknowledgements, phone suspension, Wi-Fi to cellular changes, relay limits, long threads, host crashes during generation and Desktop upgrades. Prove no duplicate send, no use of excluded routes and a working return to ordinary Desktop.
3. **Handle decisions remotely.** Answer a question and approve or deny a request on either device. Race both clients against the same request and verify a single resolution. Test stop, queue controls, alerts and project context.
4. **Review and exchange work.** Verify output, diffs, screenshots and file transfers against the intended project. Test interrupted uploads, size limits and a route that cannot carry attachments.
5. **Make installation repeatable.** On a clean PC and phone, install, pair, update, revoke and uninstall. Verify ordinary Desktop startup, recovery, privacy controls, accessibility and troubleshooting without developer assistance.

[Compare current clients](README.md#comparing-mobile-access-to-codex) · [Contribute or propose a change](CONTRIBUTING.md) · [Project rules](rulebook.md)
