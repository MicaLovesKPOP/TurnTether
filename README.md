# TurnTether

Follow and steer a running Codex conversation across devices. The current proof of concept tests the protocol with a simulated phone and a local model fixture.

Tested 17 December 2026 on Windows, Node 24.19.0, Desktop 26.1212.5555.0 and its bundled Codex 0.178.0-alpha.5. This is a disposable test harness. No phone UI or permanent service is installed.

## Test delivery recovery

Run `node --test delivery.test.mjs` with Node 24. No account or Codex installation is needed for these unit tests. Keep `delivery.mjs` beside `lab.mjs`.

## Run the protocol lab

Use Node 24 on Windows. From this folder, pass the absolute path of the Desktop installation's resources/codex.exe as the first argument. The PowerShell example uses the executable of a running bundled Codex process. It leaves the running process alone.

~~~powershell
$exe = Get-Process -Name codex | Where-Object { $_.Path -like '*\OpenAI.Codex_*\app\resources\codex.exe' } | Select-Object -First 1 -ExpandProperty Path
if (!$exe) { throw 'No bundled Codex executable found' }
node .\lab.mjs $exe
node .\lab.mjs $exe --duplicate-probe
~~~

Each invocation uses a fresh temporary Codex home, an independent child server with token-authenticated loopback WebSockets, and a loopback HTTP fixture generating deterministic Responses events. Do not expose either port. The clients are separate WebSocket connections in one Node process. The model issues no tool calls. The harness cleans up its own child and temporary directory on normal completion. If interrupted, inspect the test's turntether- temporary folder. No npm dependencies.

<!-- comparison:start -->
## Comparing mobile access to Codex

**Reviewed 17 December 2026.** The key question is what happens when you send instructions from your phone while Codex Desktop is already working on a turn.

| Option | Phone access | What happens during active work? | Main limitation |
| --- | --- | --- | --- |
| **[TurnTether](#final-five-run-series)** | Simulated phone client | A second client steered the same turn and queued a follow-up. Both clients saw matching history after reconnecting. | Protocol tests only. Real Desktop and Android integration are unverified. |
| [OpenAI Remote](https://learn.chatgpt.com/docs/remote-connections) | ChatGPT for Android or iOS | Steer active work, answer questions and approve actions on the connected host. | Requires a supported device, account pairing and an online host. |
| [LooPilot](https://github.com/huangbwww/LooPilot) | Android APK or web app | Follow local sessions and send instructions through a separate bridge. | Desktop may miss turns started from the phone. |
| [Codex Mobile Bridge](https://github.com/ltspace/codex-mobile-bridge) | Installable web app over Tailscale | Queue a follow-up when another client controls the conversation. | Delivery can wait until Desktop releases the conversation. |
| [Codex Local Remote](https://github.com/wlyaaaaa/codex-local-remote) | Browser | Desktop and the phone share one Codex server through a broker. | The [Windows recovery review](https://github.com/wlyaaaaa/codex-local-remote/blob/main/docs/failure-postmortem-2026-08-03.md) reports unreliable handoffs and restarts. |

**Steering** changes the current turn. **Queueing** saves a message for a later turn. The distinction matters when you need to correct a running task before it finishes.

TurnTether results come from the lab below. The other rows summarize linked project documentation. They have not all undergone the same tests.
<!-- comparison:end -->

## Final five-run series

All five exited 0 with three turns and matching history. Trial 1 probed duplicate insertion and removed the extra queued record before releasing the held response. Trials 2–5 discarded the submission acknowledgement inside the client. The phone client's connection closed and a fresh client checked the pending queue before execution and the recorded clientId afterward. This simulates a dropped acknowledgement, not a radio or host failure.

| Condition | Observed |
| --- | --- |
| Join after first partial text | Same active turn ID, missing earlier partial text |
| Observer subscribed before first text | Replayed missing sample using buffer and cursor |
| Steering against stale turn ID | Rejected |
| Steer active turn | Main client received user item, fixture received steer, turn ID unchanged |
| Native queue while active | Main saw pending record and queue notification |
| Reconnect while pending | One queued item, same turn |
| Completion | Server automatically launched queued turn, exactly one follow-up fixture request |
| Replay consumed queue start | Rejected |
| Disconnect phone and observer | Main completed third turn, returning client matched history |

## Findings for implementation

1. Keep one server as the sole writer. The running Desktop server used private stdio. Its managed socket was unavailable. The installed Desktop build contains a WebSocket URL option, but connecting the real GUI to a shared server remains unverified. Never change the current process or persist a global override.
2. Subscribe after the thread is persisted. An early attempt to resume an empty thread failed because there was no stored rollout. In this experiment a separate observer joined after the first request began and before the fixture released the first delta. A production integration should capture events from the first connection. Late observer attachment cannot recover earlier deltas through this buffer.
3. Enforce expectedTurnId on steering. A successful steer can preempt model generation within the turn. Use the native queue to wait for completion. Never infer completion from an empty queue alone.
4. Give each user action a stable ID before transmission. Raw queue/add accepted two records with the same clientUserMessageId. The exclusive local claim file prevents a second submission from the same ledger. Reconcile queue clientUserMessageId and historical userMessage.clientId. Preserve uncertain status without resending. Recovery scans up to 100 pages of 25 entries per endpoint and stops on invalid or repeated cursors. Keep the same request body and private claim directory across retries. A recorded receipt means the user message exists, not that the work succeeded. Production still needs retention and process-crash tests.
5. The observer retains 512 deltas in memory. Treat an epoch change or cursor gap as requiring authoritative history. Missing partial output may require waiting for item completion. Never assume a complete transcript after a gap.

## Remaining qualification

Use a separate Windows test environment with an isolated Desktop profile. Verify the actual GUI accepts the shared transport, shows cross-client steering, and remains usable if the companion dies. Check normal startup after exit, sleep and update. Test long histories, pending approvals, concurrent send attempts and reconnects on the physical Android device over a private authenticated link. Testing used a simulated model and two protocol clients. Desktop GUI and mobile network tests remain outstanding.