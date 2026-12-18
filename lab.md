# TurnTether lab guide and evidence

[Project home](README.md) · [Acceptance rules](rulebook.md)

Tested 17 December 2026 on Windows, Node 24.19.0, Desktop 26.1212.5555.0 and its bundled Codex 0.178.0-alpha.5. This guide covers the disposable desktop tests. See [the Android preview](android.md) for the separate phone app and relay.

## Test delivery recovery

Run `npm test` with Node 24. No account or Codex installation is needed for these unit tests. Keep `delivery.mjs` beside `lab.mjs`.

## Run the protocol lab

Use Node 24 on Windows. From this folder, pass the absolute path of the Desktop installation's resources/codex.exe as the first argument. The PowerShell example uses the executable of a running bundled Codex process. It leaves the running process alone.

~~~powershell
$exe = Get-Process -Name codex | Where-Object { $_.Path -like '*\OpenAI.Codex_*\app\resources\codex.exe' } | Select-Object -First 1 -ExpandProperty Path
if (!$exe) { throw 'No bundled Codex executable found' }
node .\lab.mjs $exe
node .\lab.mjs $exe --duplicate-probe
~~~

Each invocation uses a fresh temporary Codex home, an independent child server with token-authenticated loopback WebSockets, and a loopback HTTP fixture generating deterministic Responses events. Do not expose either port. The clients are separate WebSocket connections in one Node process. The model issues no tool calls. The harness cleans up its own child and temporary directory on normal completion. If interrupted, inspect the test's turntether- temporary folder. The protocol-only runs use Node built-ins.

## Windows Desktop

Use the Windows Store build tested above, Node 24, Python 3.11 on PATH, Windows PowerShell with UI Automation and a local checkout. Use a disposable Windows environment with an English interface. From the repository root, set `$exe` as shown above, then run each test separately.

~~~powershell
npm ci --ignore-scripts --no-audit --no-fund
node .\lab.mjs $exe --desktop
node .\lab.mjs $exe --desktop --send-test
~~~

The Desktop path requires the pinned [ws](https://github.com/websockets/ws) dependency. The Python launcher creates a separate Win32 desktop without switching to it. It confines the new process tree to a temporary job. The UI Automation script operates only on the test process, skips onboarding and selects the synthetic conversation. It checks accessibility labels, without taking screenshots or using the system keyboard or clipboard.

The test passes a random loopback URL and disposable profile paths only to the fixture. The local adapter forwards a narrow set of requests to the authenticated child runtime. It subscribes to the test thread after Desktop reads it. It refuses general setup and send requests. The optional fourth turn permits one matching text submission for the fixture thread and forwards only the thread and test input. The adapter is a development tool. Never expose it to other devices or point it at personal data. A separate desktop isolates windows, not the Windows account or all operating system effects.

Close or stop the test if its isolation conditions are unavailable. The job ends when the launcher closes. On unexpected termination, check for leftover test processes before removing that run's temporary directory. No startup registration or change to the regular Desktop connection is required. Remove the local checkout and test dependencies to uninstall.

### What the test established on 2026-12-17

Two successive four-turn trials passed on the tested build, including one after tightening the request filter. Earlier failures are recorded below.

The first startup handshake alone produced no conversation. A direct thread link triggered a read, but reading alone did not establish a subscription. An early attempt to open the thread also timed out during onboarding. The current checks require an actual conversation selection and a read of turn history.

The Desktop test held generation open until UI Automation found the steering message. It then required the queued follow-up, its reply, and the next message and reply after the simulated phone disconnected. The model was a local fixture throughout.

The reverse probe first failed when the forwarded text did not exactly match the expected string. The revised test uses a simple alphanumeric marker and permits surrounding whitespace. The first test used an underscore in the marker. The successful probe changed both the marker and the whitespace check, so the precise cause is unresolved. It requires the UI to invoke Send, the server to accept the Desktop request, the simulated phone to receive the new user item and the fixture window to show the fourth turn's reply. Both clients must return identical four-turn histories. The test strips unrelated Desktop options before forwarding the text. It does not validate normal account permissions, tool calls, attachments or model settings.

The new profile showed a Windows setup notice. Do not complete setup or grant system permissions for this test. The adapter rejects setup requests. Treat a timeout as a failed check, even if the Desktop handshake succeeded. Recheck labels and protocol compatibility after app updates.

### Private routes and shared steering in 0.5.0-preview

The offline protocol lab now passes a synthetic encrypted steering request through the same companion handler as the host. Only the lab grants permission for the known subscription and active turn. The regular PC host still grants none. On 17 December 2026 the protocol lab passed with three matching turns, and the isolated Desktop run with `--send-test` showed the correction before completion and matched four turns after a reverse send. The simulated phone rejected replay. No production Desktop account was used in those runs.

Run `npm ci --ignore-scripts` before `npm test`. The route tests use loopback sockets and temporary keys. The browser test described in [Android checks](android.md#reproduce) simulates route failure, selection, and a lost acknowledgement. These tests do not establish remote TLS proxy compatibility, physical network switching or production Desktop recovery.

## Protocol baseline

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

1. Keep one server as the sole writer. The running Desktop server used private stdio. Its managed socket was unavailable. A fresh Desktop process used a child-only WebSocket setting to reach the disposable server. This does not attach to an existing stdio session. Never change the current process or persist a global override.
2. Subscribe after the thread is persisted. An early attempt to resume an empty thread failed because there was no stored rollout. In this experiment a separate observer joined after the first request began and before the fixture released the first delta. A production integration should capture events from the first connection. Late observer attachment cannot recover earlier deltas through this buffer.
3. Enforce expectedTurnId on steering. A successful steer can preempt model generation within the turn. Use the native queue to wait for completion. Never infer completion from an empty queue alone.
4. Give each user action a stable ID before transmission. Raw queue/add accepted two records with the same clientUserMessageId. The exclusive local claim file prevents a second submission from the same ledger. Reconcile queue clientUserMessageId and historical userMessage.clientId. Preserve uncertain status without resending. Recovery scans up to 100 pages of 25 entries per endpoint and stops on invalid or repeated cursors. Keep the same request body and private claim directory across retries. A recorded receipt means the user message exists, not that the work succeeded. Production still needs retention and process-crash tests.
5. The observer retains 512 deltas in memory. Treat an epoch change or cursor gap as requiring authoritative history. Missing partial output may require waiting for item completion. Never assume a complete transcript after a gap.

## Signed-in lifecycle

This separate opt-in check uses the installed Codex account and real model usage. It creates a conversation called **TurnTether connection check** that may appear in your history. Keep it closed in other clients. Only run with authorization on a private machine. This is a bounded test, with no login startup registration, permanent watchdog or phone endpoint.

Use the Windows prerequisites above. Keep the same private temporary directory across runs. Run each command separately and stop on failure.

~~~powershell
node .\signed.mjs $exe --check
node .\signed.mjs $exe --prepare
node .\signed.mjs $exe --server-check
node .\signed.mjs $exe --lifecycle
node .\signed.mjs $exe --desktop-check
node .\signed.mjs $exe --window-check
~~~

- `--check` checks the ChatGPT sign-in and account-scoped listing. An empty list can be valid.
- `--prepare` creates the dedicated thread once and requests TTConnected. The host uses private stdio and the normal bundled runtime login. The test asks for no tools and sets a read-only sandbox.
- `--server-check` terminates the owned idle server, reconnects once, then checks a normal stdin close and fresh startup.
- `--lifecycle` adds a disposable Desktop window. After server recovery the composer can send TurnTetherReply once. The test checks the live completion, visible TTConfirmed response and stored client receipt. Later runs with that receipt skip submission.
- `--desktop-check` exercises the server restart with Desktop attached and sends nothing.
- `--window-check` terminates only the new Desktop process by its original handle, starts a fresh window and checks the same replies and turn IDs without another submission.

The isolated Desktop gets configuration and account requests from a separate unsigned local runtime with an unused model endpoint. Thread operations go to the signed-in runtime for the dedicated ID only. This avoids passing login tokens through the loopback adapter. The signed-in process uses normal Codex account storage. The window has its own disposable profile. Do not expose this development relay beyond loopback.

Keep `turntether-signed-check` under the temporary directory private and out of Git. Its session file holds the account fingerprint, thread ID and submission keys. Losing it breaks continuity. A stale running.lock requires checking that the previous harness and children are gone before removing just the lock. Never delete a missing-receipt claim to force a retry. The check rejects an unexpected account, thread, folder, busy state, partial history, pending queue or mismatched message. It does not repair ambiguous deliveries.

### Signed-in results on 17 December 2026

The original attempt to drive the signed-in shell without credentials stalled at thread selection. Separating local window setup from signed-in thread operations worked. The real composer sent a follow-up after the idle host crash and both completed turns survived shutdown and restart. A separate forced Desktop exit and relaunch restored both replies with no send. The window accepted WM_CLOSE. Its background process remained alive and the private Windows job cleaned it up. The signed-in server exited normally on EOF. This does not establish graceful exit of the entire Desktop app or continuation of an interrupted model request.

## Remaining qualification

Verify crashes during a real turn, long histories, pending approvals, sleep, updates and Android access over a private authenticated link. Joining an already-running everyday Desktop session remains unverified.

## Shared turn pilot

**Single-thread pilot.** These instructions describe the isolated test path. See [Desktop Live](android.md#desktop-live) for the regular launcher. The shared broker observes an acknowledged Desktop turn start on a selected thread. The phone can read that thread, steer the matching active turn or explicitly queue text. The broker keeps its internal RPC replies separate from Desktop traffic. Losing the Desktop peer revokes its live grant. Closing the phone socket leaves Desktop connected.

### Reproduce offline

Use the Windows prerequisites above, including the pinned dependencies. With the bundled executable in `$exe`, run separately on an idle test machine.

~~~powershell
node .\lab.mjs $exe --desktop --send-test --shared-test
node .\lab.mjs $exe --desktop --send-test --shared-test --phone-ui
~~~

Both commands use disposable profiles and the local model fixture. The first uses a WebSocket test client and checks a stale turn and duplicate queue packet. The second runs the Android HTML and JavaScript in headless Edge with temporary preferences and loopback transport. It exercises **Steer now** and **Queue next**. Neither command starts the signed-in launcher.

On 17 December 2026 with the versions above, the UI test saw a correction in a Desktop-originated turn and the pending follow-up on the phone. The client disconnected before the response finished. The follow-up ran once, the Desktop window showed the final answer and three protocol clients matched across five turns. A second synthetic conversation remained in progress until separately released and finished under its original turn ID. No phone hardware, account credentials or model allowance were needed.

Earlier trials hit a disconnect timeout with the Node test socket, a fast history update overwriting the test client's acknowledgement, and a Desktop onboarding timeout. The protocol check uses the pinned WebSocket client, keeps the first reply per request and allows more time for the disposable Desktop to become ready. Startup timing remains a test risk.

### Physical Android qualification

This is a separate manual test. Use a private test machine and a [separate pilot APK](android.md#separate-pilot-app). Forward a trusted, access-restricted WebSocket TLS proxy to **127.0.0.1:8790** on the PC. Never forward the broker or Codex ports. Configure just that secure address in the pilot app. Use a private interactive PowerShell terminal without transcript recording.

~~~powershell
node .\lab.mjs $exe --desktop --send-test --shared-test --physical-test
~~~

When the temporary key appears, pair the pilot app. Within 160 seconds open the shared conversation, steer with exactly `DesktopCorrection`, then queue exactly `DesktopFollowup`. Wait for the queued item and disconnect the pilot app by force-stopping it. The fixture checks that Desktop completes both turns and that the unrelated conversation remains independent. Unpair the temporary key afterward. Do not share the console output. This test still uses a synthetic model.

### Signed-in cold start

**Untested development entry point.** Only after separate authorization, on a private Windows test setup with no ongoing work, a dedicated signed-in test conversation and the physical check above completed, a maintainer can run `node .\shared-launch.mjs --test-thread <uuid>` with the actual test thread UUID. The launcher checks the pinned package version and refuses an existing ChatGPT or Codex process. Leave existing processes alone. It never hot-attaches or changes login startup. It supplies a private broker address only to a newly launched Desktop and a fresh pairing key for the private phone route on port 8790. Start a turn in the selected Desktop chat, then refresh the pilot app.

The phone can influence work with Desktop’s permissions and consume account allowance. Keep approvals on Desktop. Use a harmless test conversation with no tools or sensitive context. Keep the terminal open until all work finishes and Desktop exits. A launcher failure or closing the terminal could interrupt this pilot. Ctrl+C disables the phone listener. No automatic crash recovery or compatibility guarantee is provided. After a normal exit, launch Desktop normally to return to independent mode.

## Desktop Live preview

On 17 December 2026 with Windows package 26.1212.5555.0, Node 24 and Android 15, a physical Pilot phone sent Q through Queue next, then S through Steer now. The signed-in disposable Desktop showed both expected replies. A fresh process checked the correction on the original turn, one later follow-up with the matching client ID and an empty queue. This used a restricted test adapter and separate window configuration. Direct startup of that disposable profile initially timed out before sending.

The 0.6 launcher uses a separate phone host, an authenticated loopback engine and an encrypted local link. An isolated rehearsal exercised the new link, account check and relay with a simulated phone. A normal profile cold start loaded recent chats and returned the Live status and test chat through the regular relay. No prompts were submitted in ordinary user chats. The release APK and login shortcut still need physical testing together.

Run `npm test` for competing turns, account changes, duplicate and stale requests, disconnect and fallback. Run the shared phone UI test above for a synthetic Desktop turn, correction, one queued follow-up, disconnect and independent work. The general crash and login recovery plan remains open.

### Reply verification in 0.6.2

On 17 December 2026, a test harness extracted the signed APK’s HTML and JavaScript and loaded them in headless Edge. It supplied a test Android bridge and loopback transport adapter. Each run used a dedicated conversation, an isolated Desktop window, a signed-in engine and a separate pairing key. The harness started from cached history missing the Desktop ownership flag. A legacy request without the flag was rejected before submission. Clicking **Reply** checked the chat without the draft. **Send via Desktop** submitted one fixed test message with model and thinking settings.

- Over ntfy.sh, Desktop showed the answer and the simulated phone received acceptance and progress. The final update did not appear on the simulated phone. The relay reported zero remaining messages.
- Over the private loopback route, both interfaces showed the answer automatically.
- A fresh process matched the client request ID to exactly one saved user message in each test, verified the completed answer and found an empty queue.

These checks cover the packaged interface and signed-in routing. Android WebView, the native Android bridge and physical networks still need testing together. Run `npm test` and `node ui-check.mjs "<path-to-Edge>"` for regression coverage without a signed-in send.


## TT-DIST-01 / TT-NET-01 source qualification

Run `node --test quota.test.mjs release-contract.test.mjs release-security.test.mjs` for the deterministic public-quota and update-ordering fixtures. These tests use no public relay, updater downloads, account or Desktop instance. See [distribution plan](distribution.md) for what remains unqualified.


Second development checkpoint: run `node --test sync.test.mjs update-coordinator.test.mjs` for accelerated private lease, revision mismatch, old-client fallback, signed discovery, interrupted staging, tamper rejection and journaled fixture activation. Run `bash build-check.sh` with SDK 36/JDK 21 for regular/Pilot unsigned packaging (no signing keys or Android device required). Do not use the CLI against an actual installation until the owner has provisioned signed releases and independently verified inventory.


GitHub Actions run 50208501909 on 2d5eee37bf1b099fcad3c5d86fce68078b88810a passed 71 source tests (including encrypted loopback watch renewal beyond five virtual minutes and reconnect) and the unsigned regular/Pilot APK packaging checks. The two earlier Android jobs stopped during SDK provisioning, before compilation; the workflow now provisions the exact SDK packages. Physical Android, Windows installation, production signing and route/AdGuard qualification remain open. Run `node --test release-prepare.test.mjs` for offline manifest preparation, unchanged signed asset reuse, tampered previous manifest and compatibility bridge fixtures; these use only ephemeral keys and files.


### Platform installer qualification

Run `node --test platform.test.mjs update-coordinator.test.mjs` with Node 24 in a disposable environment. GitHub Actions run 50213759383 passed 77 Linux tests, the Windows subset of 10 and unsigned regular/Pilot APK packaging. The Windows tests exercise real file switching and rollback using generated fixture keys, private directories, synthetic Android inventory and a dummy APK. Additional coverage launches the selected host in pairing mode only, rejects modified source, and launches the restored baseline. No live Codex, pairing or network service is required.

Before release, verify a signed disposable regular-package upgrade with the original signing identity, wrong-signer rejection, Android permission denial, cancellation, foreground loss, actual reconnect and subsequent build reporting. Pilot has a distinct package and must stay excluded from regular offers. Check Windows supervisor races, preserved startup identity, actual idle launch and rollback with authorized disposable installations. Keep physical checks separate from recovery verification.

### Scheduled Windows updater

Run `node --test automatic.test.mjs update-coordinator.test.mjs platform.test.mjs` after a clean dependency install. The Windows-only fixture builds a full package from the CI runner's Node executable and locked ws installation. The license input is a placeholder for this ephemeral test only. Never distribute fixture bundles. Verify a busy supervisor defers the switch, the following idle cycle selects the complete payload, the paired app receives its offer, modified dependency bytes block launch, and rollback restores the baseline. The scheduler tests use an injected clock and synthetic releases. The workflow parses PowerShell without registering a task. Live scheduling, launch through Windows shortcuts, private-route availability and production release signing require separate qualification.


### Maintenance and retention checks

Run `node --test automatic.test.mjs companion.test.mjs platform.test.mjs`. Fixtures exercise local clock boundaries, incoming activity during the idle check, foreground pings, uncertain sends, unfinished turns, incomplete queue evidence, supervised relaunch after a failed updater, manual stop and cleanup retention. The Windows-only full-package fixture uses a simulated host lock, requests maintenance and invokes the maintenance command after releasing the lock. The private dispatcher and supervisor use separate fixtures. No live Desktop or production phone participates. Before release, extend the timed Windows check below with a concurrent incoming request, physical Android background and resume, explicit stop during staging and low disk space.


### Desktop Live continuity during updates

Run `node --test live.test.mjs platform.test.mjs release-prepare.test.mjs` after installing the locked dependencies. The loopback broker test holds two simulated turns across read-only maintenance probes and verifies the Desktop socket stays open. The Windows-only installation fixture uses a real signed test bundle and a simulated gateway on the encrypted Desktop link. It checks the same broker identity and active turn after switching and reads that turn from the selected client. Additional cases exercise missing capabilities, disconnected and replaced sessions, a mismatched lock and cleanup protection for a broker older than the rollback selection.

For signed-in qualification, use an authorized disposable test conversation. Confirm no change of broker process, session, engine, thread or turn, no duplicate send, and successful phone reconnect after an idle handoff. Confirm the new broker version on a subsequent natural Desktop launch. No production installation or account is required for CI.

### Signed-in Windows update qualification, 18 December 2026

Tested commit `418e0146e70670f1bf8d5002f5eeae42cd8f63cc` on Windows with Desktop 26.1212.5555.0, Node 24.19.0 and ws 8.23.3. The 27 tests in `automatic.test.mjs`, `live.test.mjs`, `platform.test.mjs` and `release-prepare.test.mjs` passed. The separate live check used a dedicated conversation, a real signed-in bundled engine, a disposable Windows Desktop window on a private desktop and the production TurnTether broker and encrypted bridge. A restricted adapter allowed only the test thread and fixed inputs. The ordinary Desktop profile stayed open.

A local feed supplied GitHub-shaped responses and an ephemeral Ed25519 signature. The automatic action verified and staged a 57-file, 93,316,630-byte Windows bundle outside the configured maintenance hours. Both the bootstrap and test build 2 used the source above. Android inventory stayed at 0.6.3 build 11, with the relay absent. The supervised host used encrypted loopback only. No clock acceleration or scheduled task was used.

- In the first pass, the updater requested maintenance at 570.8 seconds and the original host was still serving at 598.6 seconds. The host released its lock before the Desktop start acknowledgement. The turn was active at the selector switch and completed, but that ordering failed the stricter overlap assertion. A separate read verified the saved IDs and empty queue. A disposable rollback blocked automatic reinstallation until explicit review.
- In the repeat, a different Desktop composer submission was confirmed live before requesting maintenance. The host released its lock at 609.3 seconds, 1.1 seconds after the start acknowledgement. The broker identity, connection, signed-in engine, thread and turn stayed continuous. The same supervisor launched the selected bundled executable. From the old host lock disappearing to the new host reporting connected took about 4.5 seconds, sampled every 75 ms. Both a new private connection and the selected client read the same active turn.
- A background test peer using `privateSocket` authenticated three heartbeats, lost its connection and reauthenticated after 8.0 seconds with a four-second retry interval. It received a full snapshot of the active turn. The 16.8-second turn completed once with the final marker visible in Desktop and on the phone protocol. The journal reached `complete` and the next automatic action reported `current`.
- A fresh disposable Desktop launched using the selected Node executable and broker, resumed the same thread, displayed its final marker and required no extra send. An independent signed-in read found exactly three completed turns (setup and two distinct test submissions), all three expected client IDs, no additional history page and an empty queue. The original Desktop processes remained running. The lab removed its temporary installation and closed its listener.

This qualifies the timed Windows handoff in isolation. The test invoked the automatic action directly, used a local release feed and exercised the phone protocol with a test client. It did not register a task, use the normal Desktop launcher, publish a release or install an APK. See the follow-up below for the scheduler, launcher and public release checks.

### Scheduled updates and GitHub distribution, 18 December 2026

A follow-up on `b6535ff32050fb81fff486693536b98dee4e7ffe` used an owner-only temporary installation, a disposable Ed25519 key and a staged Windows test package. The 30 release contract, release security, release preparation, coordinator, sync and route tests passed on Windows.

**Task Scheduler.** The standard enable command registered a limited interactive task with a hidden launcher, ten-minute repetition and duplicate runs suppressed. Its first timer fired without a manual start, returned 0 and switched from the bootstrap to build 2. The journal reached `complete` and the updater reported `current`. Cleanup status was present. A second registration used the selected build and the real release endpoint. That timer returned 1 and recorded `retry pending` because no published preview had the required signed manifest. An immediate extra trigger respected the ten-minute backoff. The selection stayed intact. The disable path removed both temporary registrations and their opt-in flags. This tested the timers and an additional trigger, without waiting for a second ten-minute repetition or signing out.

**Distribution.** All four published previews from 0.6.0 through 0.6.3 passed APK signature verification with one consistent certificate matching the local preview. Both checksums matched in every release. The latest APK matched the local build byte for byte. Its release ZIP contains the identical APK. The separate GitHub tag archive matched all 53 files in the download against commit `c1387dd4bee99bfac586d79c2a7509993f9133f0`. All five embedded APK assets matched the tag after line-ending normalization. This does not establish a reproducible build of the compiled Android code.

The updater followed GitHub's HTTPS release-asset redirects for the latest APK and ZIP, verified the downloaded files and rejected incorrect hashes. The selected Node 24.19.0 x64 executable matched the official digest and had a valid OpenJS Foundation signature. The installed and bundled ws 8.23.3 files matched all 19 files from the npm archive checked against the lockfile's SHA-512 digest.

**Release blockers.** None of the four published releases supplied a signed TurnTether manifest or a Windows bundle. The existing APK signature alone cannot establish update trust. Use an independently pinned owner release key and a reviewed, signed release to qualify positive discovery. The published 0.6.3 preview lacks Android package installation permission. The PR still declares Android version code 11, identical to that published build. Allocate a higher code for the updater-capable bootstrap and another higher one for the subsequent in-app upgrade. Preserve the existing APK signer.

**Startup and phone.** Both the manual PowerShell launcher and its login mode recognized an already-running Desktop, preserved the existing processes and test host, and created no second broker. The manual path returned 1 and login mode returned 0 as designed. A normal cold start and an actual login still need a quiet opportunity. No physical Android device was available for this check. Use a separate test installation for background, reconnect and resume before testing a regular signed update. No production key, release, network configuration or startup shortcut changed.
