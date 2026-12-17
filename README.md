# TurnTether

TurnTether lets you read Codex conversations on Android and reply from your phone when your Windows PC is online. Leave your existing VPN or ad blocker running. The PC and phone both connect out to an encrypted message relay.

**[AGPL-3.0-or-later](#license)** · **Android preview · 0.4.0** · [Build and pair](android.md#try-it) · [Compare clients](#comparing-mobile-access-to-codex) · [Contribute](CONTRIBUTING.md)

- Reopen a recent conversation from the encrypted phone cache. Scroll up for earlier messages and distinguish progress updates from final answers.
- Choose a model and a supported thinking level for a new message. Recover unfinished drafts after switching apps.
- Reply in an eligible completed thread, or start a new text chat. **Active Desktop conversations are view only.** An open Desktop session may hold a lock or need to reload before showing phone replies.

**Before pairing**, read [what the relay sees and how to revoke access](android.md#stop-and-revoke). The pairing key grants access to saved conversations and the ability to submit prompts on your account. This is experimental software without an independent security audit.

## Start here

| I want to… | Go to |
| --- | --- |
| Understand what works today | [Tested behavior](#tested-behavior) |
| Choose a mobile client | [Compare options](#comparing-mobile-access-to-codex) |
| Reproduce the tests | [Lab guide](lab.md) |
| Work on TurnTether | [Project rulebook](rulebook.md) |

## Tested behavior

- Android pairing and reading saved Desktop messages worked on a physical phone.
- A signed-in test resumed a completed conversation in a fresh process and verified both replies under the same thread ID.
- Automated checks cover stale turns, model and effort validation, pagination, encrypted cache recovery and duplicate submission IDs.

- Send an encrypted prompt through the relay to a signed-in Codex runtime and verify that replaying the packet keeps a single turn.

The isolated Desktop lab also demonstrated the following with a simulated phone.

- Join a running turn and reject a correction aimed at an outdated turn.
- Queue a follow-up, disconnect, then reconcile delivery against the queue and conversation history.
- See a steering message in the running Desktop conversation, then send a reply from its composer and verify matching histories on both clients.
- Reopen a dedicated signed-in conversation after an idle server crash, send from the Desktop composer and confirm the reply after restart. Recover both replies after a separate Desktop crash.

A late connection can miss text that has already streamed. The lab keeps a short buffer for reconnects. A lost buffer or an uncertain submission needs reconciliation before the client can safely continue.

<!-- comparison:start -->
## Comparing mobile access to Codex

**Reviewed 17 December 2026.** The most important distinction is who controls the running turn. A phone can display saved messages even when it cannot change what Desktop is doing. TurnTether is a fit when you want to keep your Android VPN slot free and reread recent chats through a connection loss. For live Desktop approvals or file inspection, consider the alternatives below.

| Feature | [TurnTether 0.4](android.md) | [OpenAI Remote](https://learn.chatgpt.com/docs/remote-connections) | [LooPilot](https://github.com/huangbwww/LooPilot) | [Codex Mobile Bridge](https://github.com/ltspace/codex-mobile-bridge) | [Codex Local Remote](https://github.com/wlyaaaaa/codex-local-remote) |
| --- | --- | --- | --- | --- | --- |
| Phone client | Android APK built from source | Official ChatGPT app on supported Android and iOS devices | Android or web | Installable web app | Browser |
| Connection | Outbound encrypted relay, no phone VPN or inbound PC port | Paired online host | Local bridge, optional temporary tunnel | Private Tailscale network | HTTPS reverse proxy or Funnel |
| Continue a Desktop conversation | Completed, unlocked chats only. Confirm before sending | Yes, on a connected host | Separate bridge. Desktop can miss phone turns | Can defer delivery until the other client releases the chat | Shared broker on compatible versions |
| Steer active Desktop work | No. Steer turns started by the current phone host | Yes | Shared active turn unverified | Queue while another client owns the chat | Yes, with shared broker |
| Queue follow-ups | Explicit queue on phone-controlled turns | — | Safe mode queues phone messages | Yes, with deferred retries | Yes |
| Model and thinking level | Both, from the signed-in catalog, before sending | — | Both described by project | Both, including settings for queued messages | Both, between turns |
| Approvals and questions | No approvals or interactive tool requests | Yes | Approvals described by project | Supported requests | Yes |
| Files and tool details | Text only. No uploads, file browsing, diffs or tool output | Review diffs, terminal output and screenshots | — | Load tool details on demand | File manager, uploads, diffs and tool activity |
| Catch up offline | Encrypted recent text and drafts on the phone | — | — | Offline app shell only | Restores drafts and scroll position |
| After a disconnect | Resume navigation and check history. No automatic resend of uncertain writes | Task notifications | Session-file sync. A temporary tunnel URL changes on restart | Incremental sync with bounded replay | Event recovery and editable drafts |
| Operating trade-off | Relay quotas, six-second checks, five-minute watch, no always-on supervisor | Device, account and host eligibility | Desktop may need a refresh | Phone must join the tailnet | Desktop integration depends on version and may require a restart |

**—** means the cited material did not establish the feature. It does not imply the feature is missing. Other clients are summarized from their own documentation, without a common hands-on benchmark.

**Steer** changes an active turn. **Queue** waits for the next turn. TurnTether's current phone host can do either for its own running work. A separate [Desktop experiment](lab.md#windows-desktop) demonstrated live steering under controlled conditions. That experiment does not give the app control over an already-running Desktop session.
<!-- comparison:end -->

## Project map and next steps

[lab.mjs](lab.mjs) drives synthetic turns. [delivery.mjs](delivery.mjs) checks whether a message was already sent. [desktop.mjs](desktop.mjs) connects the disposable Desktop instance to the same test server.

[signed.mjs](signed.mjs) runs the separate signed-in checks. [recovery.mjs](recovery.mjs) checks the saved conversation before reconnecting.

Next we need to test crashes during generation, long conversations and approvals. Android pairing and saved Desktop messages worked on a physical phone. Physical verification of the new thinking picker, draft recovery and cellular reconnects is still pending.

## Participation, credits and rights

Read the [contribution guide](CONTRIBUTING.md) to start with offline tests. Collaborators can [report a problem](https://github.com/MicaLovesKPOP/TurnTether/issues) with the runtime version, test command and a minimal reproduction. Keep account data, private chats and credentials out of reports. Send sensitive findings privately to the owner.

**AI disclosure.** [Mekalori](https://github.com/Mekalori) is the AI contributor. GPT-6.3 Astra was used for implementation, testing and documentation. [MicaLovesKPOP](https://github.com/MicaLovesKPOP) owns this [repository](https://github.com/MicaLovesKPOP/TurnTether) and makes product and release decisions.

## License

Copyright © 2026 MicaLovesKPOP and TurnTether contributors.

TurnTether is free software. You may redistribute and modify the Android client, Windows host, tests and documentation under the [GNU Affero General Public License](LICENSE), version 3 or, at your option, any later version (`AGPL-3.0-or-later`).

**Commercial use is welcome.** If you distribute a build, provide its corresponding source as required by the license. If you modify TurnTether and users interact with your version over a network, prominently offer those users the corresponding source of that version at no charge under section 13. A link to the original repository alone will not cover your changes.

TurnTether comes without warranty, including any implied warranty of merchantability or fitness for a particular purpose. See [LICENSE](LICENSE) for the full terms and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses. TurnTether is an independent project.
