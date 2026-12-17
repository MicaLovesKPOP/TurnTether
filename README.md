# TurnTether

TurnTether is a [Mica Labs](https://github.com/MicaLovesKPOP) project for people who want to follow a running Codex conversation from their phone. Steer when the agent needs a correction now, or queue the next request while it finishes.

**Private developer preview.** The Windows lab uses a real Codex Desktop window, a simulated phone and a local model fixture. There is no Android download or remote service yet. The lab starts a separate instance. It cannot attach to your running Desktop session.

**[Inspect the Desktop results](lab.md#windows-desktop)**

## Start here

| I want to… | Go to |
| --- | --- |
| Understand what works today | [Tested behavior](#tested-behavior) |
| Choose a mobile client | [Compare options](#comparing-mobile-access-to-codex) |
| Reproduce the tests | [Lab guide](lab.md) |
| Work on TurnTether | [Project rulebook](rulebook.md) |

## Tested behavior

- Join a running turn and reject a correction aimed at an outdated turn.
- Queue a follow-up, disconnect, then reconcile delivery against the queue and conversation history.
- See a steering message in the running Desktop conversation, then send a reply from its composer and verify matching histories on both clients.

A late connection can miss text that has already streamed. The lab keeps a short buffer for reconnects. A lost buffer or an uncertain submission needs reconciliation before the client can safely continue.

<!-- comparison:start -->
## Comparing mobile access to Codex

**Reviewed 17 December 2026.** The key question is what happens when you send instructions from your phone while Codex Desktop is already working on a turn.

| Option | Phone access | What happens during active work? | Main limitation |
| --- | --- | --- | --- |
| **[TurnTether](lab.md#windows-desktop)** | Simulated phone client | Desktop displayed live steering and a queued follow-up. Its composer sent a message back to the simulated phone. | Isolated Windows lab. No physical phone or everyday account tested. |
| [OpenAI Remote](https://learn.chatgpt.com/docs/remote-connections) | ChatGPT for Android or iOS | Steer active work, answer questions and approve actions on the connected host. | Requires a supported device, account pairing and an online host. |
| [LooPilot](https://github.com/huangbwww/LooPilot) | Android APK or web app | Follow local sessions and send instructions through a separate bridge. | Desktop may miss turns started from the phone. |
| [Codex Mobile Bridge](https://github.com/ltspace/codex-mobile-bridge) | Installable web app over Tailscale | Queue a follow-up when another client controls the conversation. | Delivery can wait until Desktop releases the conversation. |
| [Codex Local Remote](https://github.com/wlyaaaaa/codex-local-remote) | Browser | Desktop and the phone share one Codex server through a broker. | The [Windows recovery review](https://github.com/wlyaaaaa/codex-local-remote/blob/main/docs/failure-postmortem-2026-08-03.md) reports unreliable handoffs and restarts. |

**Steering** changes the current turn. **Queueing** saves a message for a later turn. The distinction matters when you need to correct a running task before it finishes.

TurnTether results come from the [lab guide](lab.md). The other rows summarize linked project documentation. They have not all undergone the same tests.
<!-- comparison:end -->

## Project map and next steps

[lab.mjs](lab.mjs) drives synthetic turns. [delivery.mjs](delivery.mjs) checks whether a message was already sent. [desktop.mjs](desktop.mjs) connects the disposable Desktop instance to the same test server.

Next we need to test long conversations, approvals and recovery after a host restart. Android pairing and real cellular reconnects remain planned.

## Participation, credits and rights

Collaborators can [report a problem](https://github.com/MicaLovesKPOP/TurnTether/issues) with the runtime version, test command and a minimal reproduction. Keep account data, private chats and credentials out of reports. Send sensitive findings privately to the owner.

**AI disclosure.** [Mekalori](https://github.com/Mekalori) is the AI contributor. GPT-6.3 Astra was used for implementation, testing and documentation. [MicaLovesKPOP](https://github.com/MicaLovesKPOP) owns this [repository](https://github.com/MicaLovesKPOP/TurnTether) and makes product and release decisions.

No public license or distribution terms have been set. Third-party dependencies retain their own licenses. TurnTether is an independent project.