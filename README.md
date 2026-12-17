# TurnTether

TurnTether is a [Mica Labs](https://github.com/MicaLovesKPOP) project for people who want to follow a running Codex conversation from their phone. Steer when the agent needs a correction now, or queue the next request while it finishes.

**Private Android preview · 0.3** — Read saved Desktop conversations from your phone or start a separate signed-in text chat with steering and queueing. Resume a completed Desktop chat for a text reply with model selection when Codex permits it. The encrypted relay passed a real model test. The first phone build opened Desktop conversations. Cached history and reconnection still need physical testing.

**[Pair your phone](android.md)** · [Inspect Desktop tests](lab.md#signed-in-lifecycle)

## Start here

| I want to… | Go to |
| --- | --- |
| Understand what works today | [Tested behavior](#tested-behavior) |
| Choose a mobile client | [Compare options](#comparing-mobile-access-to-codex) |
| Reproduce the tests | [Lab guide](lab.md) |
| Work on TurnTether | [Project rulebook](rulebook.md) |

## Tested behavior

- Send an encrypted prompt through the relay to a signed-in Codex runtime and verify that replaying the packet keeps a single turn.

The isolated Desktop lab also demonstrated the following with a simulated phone.

- Join a running turn and reject a correction aimed at an outdated turn.
- Queue a follow-up, disconnect, then reconcile delivery against the queue and conversation history.
- See a steering message in the running Desktop conversation, then send a reply from its composer and verify matching histories on both clients.
- Reopen a dedicated signed-in conversation after an idle server crash, send from the Desktop composer and confirm the reply after restart. Recover both replies after a separate Desktop crash.

A late connection can miss text that has already streamed. The lab keeps a short buffer for reconnects. A lost buffer or an uncertain submission needs reconciliation before the client can safely continue.

<!-- comparison:start -->
## Comparing mobile access to Codex

**Reviewed 17 December 2026.** The key question is what happens when you send instructions from your phone while Codex Desktop is already working on a turn.

| Option | Phone connection | Existing Desktop work | History and reconnect |
| --- | --- | --- | --- |
| **[TurnTether 0.3](android.md)** | Private Android APK, encrypted relay, no phone VPN | Read saved text and reply to eligible completed conversations. Steering and queueing require an active TurnTether turn. Desktop locks can prevent replies. | Scroll through saved text on demand. Recent chats stay readable from an encrypted cache. Reconnect resumes navigation, never an uncertain send. |
| [OpenAI Remote](https://learn.chatgpt.com/docs/remote-connections) | Official ChatGPT app on a supported paired device | Steer active work, answer questions and approve actions. | Requires an online host for live interaction. |
| [LooPilot](https://github.com/huangbwww/LooPilot) | Android or web, optional temporary tunnel | Sends through a separate bridge. Desktop can miss phone turns. | Follows local session files. A temporary tunnel restart changes the public URL. |
| [Codex Mobile Bridge](https://github.com/ltspace/codex-mobile-bridge) | Web app over Tailscale | Queue follow-ups and handle supported approvals. Shared Desktop processes can prevent takeover. | Bounded stream replay and incremental sync. Only static UI files are cached offline. |
| [Codex Local Remote](https://github.com/wlyaaaaa/codex-local-remote) | Browser and shared broker | Live tasks and approvals on compatible builds. Connecting may require a controlled Desktop restart. | Sidecar recovery can preserve Desktop. Loss of the broker or app server requires reopening remote access. |

**Steering** changes the current turn. **Queueing** saves a message for a later turn. The distinction matters when you need to correct a running task before it finishes.

The [Android guide](android.md) covers the phone build. The [lab guide](lab.md) separates isolated integration tests from everyday Desktop access. The other rows summarize linked project documentation. They have not all undergone the same tests.
<!-- comparison:end -->

## Project map and next steps

[lab.mjs](lab.mjs) drives synthetic turns. [delivery.mjs](delivery.mjs) checks whether a message was already sent. [desktop.mjs](desktop.mjs) connects the disposable Desktop instance to the same test server.

[signed.mjs](signed.mjs) runs the separate signed-in checks. [recovery.mjs](recovery.mjs) checks the saved conversation before reconnecting.

Next we need to test crashes during generation, long conversations and approvals. Android pairing and saved Desktop messages worked on a physical phone. Test 0.2 cache restoration and cellular reconnects on that device next.

## Participation, credits and rights

Collaborators can [report a problem](https://github.com/MicaLovesKPOP/TurnTether/issues) with the runtime version, test command and a minimal reproduction. Keep account data, private chats and credentials out of reports. Send sensitive findings privately to the owner.

**AI disclosure.** [Mekalori](https://github.com/Mekalori) is the AI contributor. GPT-6.3 Astra was used for implementation, testing and documentation. [MicaLovesKPOP](https://github.com/MicaLovesKPOP) owns this [repository](https://github.com/MicaLovesKPOP/TurnTether) and makes product and release decisions.

No public license or distribution terms have been set. Third-party dependencies retain their own licenses. TurnTether is an independent project.