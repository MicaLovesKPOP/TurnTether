# TurnTether for Android · 0.4

This is an experimental preview for a single PC and phone. It needs a signed-in Codex installation on Windows, Node 24, a recent Android System WebView and access to ntfy.sh. No VPN, public listening port or Play services sign-in is required.

## Try it

1. Clone the repository to a private, writable Windows folder. Install Node 24, JDK 21 and Android SDK Platform 36 with Build Tools 36.0.0. The script expects the SDK under `%LOCALAPPDATA%\Android\Sdk`. From PowerShell in the project folder run `.\build.ps1`. Copy `.lab-tmp\apk\TurnTether.apk` to an Android 10 or newer phone and install it. Keep the generated `turntether-keys` directory private for future updates. The host uses Node built-ins. The lab tests that use WebSockets additionally need `npm ci --ignore-scripts`.
2. On the PC, run **TurnTether.cmd**. Enter the displayed 32-character key in the app once. Spaces are optional. Keep the console minimized while using the app. Keep the key private.
3. Tap a recent conversation, or type part of a title and tap **Search**. Desktop conversations show saved messages and the last reported model when available. Scroll up to fetch earlier saved text, or tap **Earlier**. The host follows Codex history cursors beyond the first 12 turns. Tool output and attachments remain outside this view. Progress, partial and final answers use Codex phase metadata when available. Desktop can still be working even if a saved turn looks complete.
4. Choose **+ New** for a separate, signed-in, text-only conversation. It uses the PC account and may consume model allowance. Use **Steer now** for a correction or **Queue next** for a follow-up while a turn is running. Leave these conversations closed in Desktop while using the phone. Phone ownership lasts until the host exits. After restart, completed threads can be resumed again.

The host checks the open conversation every six seconds for five minutes and publishes changes. Tap **Refresh** to restart watching. Relay quotas, delayed persistence, an incorrect device clock and network filters can prevent updates. This can miss partial text. No background delivery guarantee. The app does not show tool output or support approvals. A missing reply is ambiguous. Check history before manually submitting again.

## Reply in an existing chat

Open a completed conversation and wait for the live check. Confirm Desktop is finished before tapping **Reply**. The host checks the thread, last turn and queue before and after resuming the same ID. The normal Codex lock still applies. If Desktop holds the conversation, leave it alone until the lock clears. Do not send from two devices simultaneously. The independent host cannot reliably see every other process’s in-memory activity. Desktop may need to reopen the conversation to display new turns.

Replies are text-only with a read-only sandbox and no execution environments. The model picker uses the signed-in catalog. A model change applies when sending and may persist on subsequent turns. Active Desktop turns cannot be steered here. Phone steering and queueing are available for work started by this host.

## Thinking level

Select **Model**, then **Thinking**. Each model advertises its own options. The picker starts with the saved effort when supported, otherwise the model default. Changing models resets the effort. The host rechecks the selection before starting the turn. The history header reports saved configuration when available, not per-turn execution telemetry. Steering or queueing during an active turn does not change model settings.

## Cache and reconnect

Install over the old APK and restart the PC host once when no TurnTether work is running. After restart, refresh before replying. The app keeps recent conversations and searches in an encrypted local cache. It retains up to 25 entries, 40 recent pages per conversation and a combined storage budget of 350,000 serialized characters. Older pages are fetched again as needed. Unpair clears the cache. The key stays on the same device, so keep the phone locked.

When Android suspends the connection, saved messages remain visible. The current conversation, search or pending history read resumes after reconnect. Offline sends require another tap. Up to 20 nonempty drafts of up to 4,500 characters are kept in the encrypted phone cache. An accepted send clears its draft. The message limit is 2,200 UTF-8 bytes. Screenshots and recordings can include chat text. If delivery is unknown, check history before sending again.

## Stop and revoke

Press Ctrl+C in the PC console or run **Stop-TurnTether.cmd** from the project folder to stop a background host. Wait until phone work finishes first. To revoke access, stop the host and remove only `turntether-private/pair.key`, then relaunch and pair again. Unpair on the phone forgets its local key only. Keep the claim files. Do not copy the host directory, signing key or pairing data into a shared folder. The PC stores the key under the current Windows user and Android uses private app preferences with backup disabled. A compromised device or privileged app can obtain the key. Anyone with it can read saved chats and submit new prompts.

## Transport

The phone and PC make outbound HTTPS and WebSocket connections to [ntfy.sh](https://docs.ntfy.sh/publish/). HKDF derives separate topic names and directional AES-GCM keys from a random 128-bit secret. Each compressed packet has a fresh nonce and a 90-second freshness window. The host claims submission IDs on disk before sending to Codex. Topics are public. The relay sees network addresses, topic identifiers, timing and sizes. The client requests disabled message caching and Firebase forwarding. This is a prototype without independent security review. No Codex credentials are sent to the phone.

## Reproduce

Run `npm test` and see the [lab guide](lab.md) for Desktop tests. For the Android build run `build.ps1` with JDK 21, API 36 and Build Tools 36.0.0. Keep the local preview signing key for updates. The verified APK appears under `.lab-tmp/apk`. Run `node ui-check.mjs <absolute-path-to-msedge.exe>` for isolated browser checks. The browser test uses a mock Android interface and local transport.

Only with authorization, `node host.mjs <absolute-path-to-codex.exe> --probe` reads the earlier dedicated signed-in check. With the pinned ws dependency installed, `node relay-check.mjs <absolute-path-to-codex.exe> --signed-in-relay-test` uses temporary keys, a real signed-in turn and the public relay. It verifies the returned answer and replays the encrypted request to check for duplication. The real relay test and browser checks passed separately on 17 December 2026. Pairing and reading saved chats were separately verified on an Android phone. The 0.4 controls still need device testing.


## License and source

Tap **License & source** under the app name to read the bundled AGPLv3 text offline or open the [source repository](https://github.com/MicaLovesKPOP/TurnTether). TurnTether uses AGPL-3.0-or-later. If distributing a modified version, update the source link in `Main.java` and provide the complete corresponding source for your build. Keep the license available when changing the interface.
