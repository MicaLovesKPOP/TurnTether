# TurnTether for Android · 0.6.3-preview

This is an experimental preview for a single PC and phone. It needs a signed-in Codex installation on Windows, Node 24, a recent Android System WebView and at least one route to the phone. The default uses ntfy.sh. No VPN, public listening port or Play services sign-in is required.

## Try it

1. Download [TurnTether.apk](https://github.com/MicaLovesKPOP/TurnTether/releases/download/v0.6.3-preview/TurnTether.apk) and install it on Android 10 or later. Use the regular app, not Pilot. Updates preserve pairing when the signing key matches. If Android rejects an update, check the signer first. On Windows, extract the [matching source](https://github.com/MicaLovesKPOP/TurnTether/archive/refs/tags/v0.6.3-preview.zip) into a private, writable folder. Install Node 24 and run `npm ci --ignore-scripts` there. For existing installs, update the original folder, keep the private state and stop the old host once it is idle.
2. On the PC, run **TurnTether.cmd**. Enter the displayed 32-character key in the app once. Spaces are optional. Keep the console minimized while using the app. Keep the key private.
3. Tap a recent conversation, or type part of a title and tap **Search**. Desktop conversations show saved messages and the last reported model when available. Scroll up to fetch earlier saved text, or tap **Earlier**. The host follows Codex history cursors beyond the first 12 turns. Tool output and attachments remain outside this view. Progress, partial and final answers use Codex phase metadata when available. Desktop can still be working even if a saved turn looks complete.
4. Choose **+ New** for a separate, signed-in, text-only conversation. It uses the PC account and may consume model allowance. Use **Steer now** for a correction or **Queue next** for a follow-up while a turn is running. Leave these conversations closed in Desktop while using the phone. Phone ownership lasts until the host exits. After restart, completed threads can be resumed again.

The host checks the open conversation every six seconds for five minutes and publishes changes. Tap **Refresh** to restart watching. Relay quotas, delayed persistence, an incorrect device clock and network filters can prevent updates. This can miss partial text. No background delivery guarantee. The app does not show tool output or support approvals. A missing reply is ambiguous. Check history before manually submitting again.

## Desktop Live

Use this only with a trusted paired phone. **The existing pairing can now steer and queue work with Desktop’s permissions**, including tasks that change files. Approvals stay on the PC. For independent text replies only, keep launching Desktop normally.

1. Finish current work and use **File → Quit ChatGPT**. Closing the window may leave a tray process. Run **Desktop-Live.cmd** as your regular Windows user. It starts the phone host if needed and launches Desktop through a private local broker. Existing windows are left alone. The launcher resolves the current OpenAI.Codex package and checks initialization, paired account and thread listing over an authenticated local connection. A failed check falls back to ordinary Desktop. No conversation is resumed or submitted for the check. A successful check cannot guarantee that all future UI or protocol changes are compatible. When using TurnTether at login, turn off the standalone Codex startup entry in Windows Startup Apps. After an update that relaunches ordinary Desktop, finish current work, quit and launch via TurnTether again.
2. Start a turn in Desktop, then tap **Refresh** in the regular app. **Connected · Desktop Live** indicates a connected broker. Only chats marked **Live · steer or queue** offer control. Search by title if needed. The launcher must observe the original turn start and confirm it with the same account and runtime. Automatic follow-ups may go back to view only.
3. **Steer now** corrects the current response. **Queue next** submits the text for a later turn. Check the conversation and queue after a connection loss. Never retry a send just because its acknowledgement was lost.
4. To stop phone access, run **Stop-TurnTether.cmd**. To return to independent mode, quit Desktop when idle, wait for the broker to exit, then launch Desktop normally. The phone host can remain active after Desktop exits.

**Optional login launch.** Run `./Login-Startup.ps1 Enable` in PowerShell to add a shortcut for the current Windows user. Remove it with `./Login-Startup.ps1 Disable`. Avoid competing Desktop startup entries. If another entry wins, the launcher leaves it alone. Login startup is off by default.

**Recovery.** The launcher retries unexpected phone-host exits up to four times with increasing delays. This only supervises a host it starts itself. Restarting it does not replay prompts. Inspect `turntether-private/desktop.status` and `host.status` for the latest startup result. A broker or Codex crash can still interrupt work. Check saved history before restarting. No guarantee of continuing an interrupted generation. Do not terminate an active broker to stop phone access.

**Build your own APK.** Use JDK 21, Android SDK Platform 36 and Build Tools 36.0.0 under `%LOCALAPPDATA%\Android\Sdk`. Run `./build.ps1`. Keep `turntether-keys` private. A locally generated key cannot update an app signed with a different key.

## Suggestions and delivery

Desktop Live shows a dim suggestion only when it receives a prediction for the current conversation and turn. Press Tab or Space to copy it into an empty composer. Type to ignore it or clear the draft to see it again. Sending requires a separate tap. Without a prediction the composer stays empty and Tab moves focus normally. TurnTether makes no extra model calls.

A message beside the composer shows sending, receipt by the PC for slower requests, acceptance by Codex or a failure. A rejected reply keeps your draft editable. For unknown delivery, check history and the queue before resending. The PC may have processed the message even if its acknowledgement was lost.

## Reply in an existing chat

Update both the app and phone host to 0.6.2 or later. Tap **Reply** to check the destination. The check sends only identifiers and keeps your draft on the phone. Review the chat title and permissions. You can cancel without losing the draft.

- Choose **Send via Desktop** for work that needs Desktop tools or file changes.
- **Send text only** uses the independent host. If you need file changes, cancel, open the conversation in Desktop Live, wait for it to finish loading and refresh on Android.

The PC verifies the destination again on submission. If ownership changes, refresh and review the new destination. A relay outage during the initial check cannot submit the draft. After confirming, check history before retrying if the receipt is missing.

**Desktop · ready** means the live engine has the idle conversation loaded. Confirming Reply sends through that engine with Desktop permissions, including access to tools. The host checks the current account, conversation, last completed turn and empty queue. A changed or disconnected session cannot silently fall back to another writer.

### Independent replies

Open a completed conversation and wait for the live check. Confirm Desktop is finished before tapping **Reply**. The host checks the thread, last turn and queue before and after resuming the same ID. The normal Codex lock still applies. If Desktop holds the conversation, leave it alone until the lock clears. Do not send from two devices simultaneously. The independent host cannot reliably see every other process’s in-memory activity. Desktop may need to reopen the conversation to display new turns.

Independent replies are text-only with a read-only sandbox and no execution environments. The model picker uses the signed-in catalog. A model change applies when sending and may persist on subsequent turns. Independently launched Desktop turns remain view only while running. Phone steering and queueing are available for work started by this host.

## Thinking level

Select **Model**, then **Thinking**. Each model advertises its own options. The picker starts with the saved effort when supported, otherwise the model default. Changing models resets the effort. The host rechecks the selection before starting the turn. The history header reports saved configuration when available, not per-turn execution telemetry. Steering or queueing during an active turn does not change model settings.

## Cache and reconnect

Install over the old APK and restart the PC host once when no TurnTether work is running. After restart, refresh before replying. The app keeps recent conversations and searches in an encrypted local cache. It retains up to 25 entries, 40 recent pages per conversation and a combined storage budget of 350,000 serialized characters. Older pages are fetched again as needed. Unpair clears the cache. The key stays on the same device, so keep the phone locked.

When Android suspends the connection, saved messages remain visible. The current conversation, search or pending history read resumes after reconnect. Offline sends require another tap. Up to 20 nonempty drafts of up to 4,500 characters are kept in the encrypted phone cache. An accepted send clears its draft. The message limit is 2,200 UTF-8 bytes. Screenshots and recordings can include chat text. If delivery is unknown, check history before sending again.

## Stop and revoke

Press Ctrl+C in the PC console or run **Stop-TurnTether.cmd** from the project folder to stop a background host. Wait until phone work finishes first. To revoke access, stop the host and remove only `turntether-private/pair.key`, then relaunch and pair again. Unpair on the phone forgets its local key only. Keep the claim files. Do not copy the host directory, signing key or pairing data into a shared folder. The PC stores the key under the current Windows user and Android uses private app preferences with backup disabled. A compromised device or privileged app can obtain the key. Anyone with it can read saved chats and submit new prompts.

## Connection order

The default is ntfy.sh only. Existing pairings keep working with that default. The private routes are experimental. Update both the PC code and the Android app before using them.

1. Tap **Connections** under the app name or **Connection settings** before pairing.
2. Enter only the private endpoints you control, for example `wss://pc.example.org`. Use a hostname with a TLS certificate trusted by Android. Paths, credentials and query strings are rejected. Leave unused addresses blank.
3. Tap **↑ Up** to change priority. **Save and try** starts at the top. Each private connection needs an encrypted response from the paired PC. A socket failure or missed probe advances to the next route. Refresh or returning to the app from a fallback retries the preferred route.
4. Untick **Use ntfy.sh as the last route** to keep phone traffic off that service. Also disable it on the PC as described below. Unpair resets the phone to defaults.

| If you want… | Configure… |
| --- | --- |
| Minimal setup | Leave ntfy.sh enabled on both devices. |
| A VPN-based ad blocker | LAN first, then a private relay or ntfy.sh. |
| VPN only | Just the VPN endpoint. Disable ntfy.sh on both devices. |
| Your own relay | A separate server running the relay below and a trusted TLS proxy. |

**VPN** is an address reachable via a VPN you manage. TurnTether never starts a VPN, binds to a specific Android network or verifies the route taken by the OS. To require a VPN, restrict access to the VPN interface at your proxy or firewall. An address reachable over the public internet can still work outside the VPN.

If all routes fail, cached text remains readable. The phone retries connections and reads. **Check history after a delivery warning.** The app never replays an uncertain send on another route. If a new conversation was in flight, look in recent chats before starting it again.

### LAN and VPN setup

Run `npm ci --ignore-scripts` in the project directory. When the old host is idle and stopped, use the following in a fresh PowerShell session. These variables apply to that session and its children.

~~~powershell
$env:TURNTETHER_DIRECT = "1"
# Optional for private-only use
$env:TURNTETHER_NTFY = "0"
.\TurnTether.cmd
~~~

The host listens on **127.0.0.1:8787** only. Put a WebSocket-capable HTTPS reverse proxy on the same PC. Forward the root path to `http://127.0.0.1:8787` and restrict access to the intended LAN or VPN. Enter the proxy’s secure WebSocket address on Android. Never expose the Codex app-server. No listener or proxy is configured by default.

### Optional private relay

For use away from home, run a separate copy of the project on a server you control with Node 24 and `npm ci --ignore-scripts`. Generate a separate 32-byte random token as 64 lowercase hex characters, for example with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Keep it out of Git, logs and chat. Never give the relay the TurnTether pairing key.

- On the server, supply the token through `TURNTETHER_RELAY_TOKEN` and run `node relay.mjs`. Proxy WebSocket paths `/` and `/host` over trusted TLS to `http://127.0.0.1:8788`, preserving the Authorization header. Restrict access and rate-limit connections. The service has one phone slot and anyone able to reach it can occupy that slot. It is intended for private deployment.
- On the PC, set `TURNTETHER_RELAY_TOKEN` to the same token and `TURNTETHER_RELAY` to the proxy address such as `wss://relay.example.org` before starting the host. The PC connects out. This works independently of direct mode.
- On Android, enter the same address under **Private relay**. Only the PC and relay use the relay token. Android proves pairing through encrypted packets.

The relay forwards packets without a history store. A relay or proxy can see addresses, timing and sizes and can drop traffic. This preview retains the same message size and watch limits on every route.

## Transport

By default the phone and PC make outbound HTTPS and WebSocket connections to [ntfy.sh](https://docs.ntfy.sh/publish/). HKDF derives separate topic names and directional AES-GCM keys from a random 128-bit secret. Each compressed packet has a fresh nonce and a 90-second freshness window. The host claims submission IDs on disk before sending to Codex. Topics are public. The relay sees network addresses, topic identifiers, timing and sizes. The client requests disabled message caching and Firebase forwarding. This is a prototype without independent security review. No Codex credentials are sent to the phone.

The [ntfy.sh free service](https://docs.ntfy.sh/publish/#limitations) allows 250 published messages per day, usually counted against the publisher’s network address. Both phone requests and PC responses count on their respective networks. Checks with unchanged results stay local. A chat changing every six seconds for five minutes could consume about 50 PC updates. A rate limit may block delivery while Desktop continues. The phone reports HTTP 429 on its own main requests and the PC logs rate limiting on its side.

## Reproduce

Run `npm ci --ignore-scripts` and `npm test` and see the [lab guide](lab.md) for Desktop tests. For the Android build run `build.ps1` with JDK 21, API 36 and Build Tools 36.0.0. Keep the local preview signing key for updates. The verified APK appears under `.lab-tmp/apk`. Run `node ui-check.mjs <absolute-path-to-msedge.exe>` for isolated browser checks. The browser test uses a mock Android interface and local transport.

Only with authorization, `node host.mjs <absolute-path-to-codex.exe> --probe` reads the earlier dedicated signed-in check. With the pinned ws dependency installed, `node relay-check.mjs <absolute-path-to-codex.exe> --signed-in-relay-test` uses temporary keys, a real signed-in turn and the public relay. It verifies the returned answer and replays the encrypted request to check for duplication. The real relay test and browser checks passed separately on 17 December 2026. Pairing and reading saved chats were separately verified on an Android phone. Model and thinking controls, private routes and failover still need device testing.


## Separate pilot app

For [shared turn testing](lab.md#shared-turn-pilot), run `.\build.ps1 -Pilot` to build `.lab-tmp\pilot-apk\TurnTether.apk`. This installs as **TurnTether Pilot** with separate Android storage. Keep the existing app paired and use only the pilot app for a temporary key. Before pairing, configure the private test endpoint and deselect ntfy.sh. The pilot has no access to the regular app’s settings or cached conversations.

## License and source

Tap **License & source** under the app name to read the bundled AGPLv3 text offline or open the [source repository](https://github.com/MicaLovesKPOP/TurnTether). TurnTether uses AGPL-3.0-or-later. If distributing a modified version, update the source link in `Main.java` and provide the complete corresponding source for your build. Keep the license available when changing the interface.
