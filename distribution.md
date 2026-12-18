# TurnTether distribution and connectivity workstreams

[Project home](README.md) · [Roadmap](ROADMAP.md) · [Rulebook](rulebook.md) · [Lab evidence](lab.md)

Approved 18 December 2026. TT-DIST-01 owns installation, updates and releases; TT-NET-01 owns transport, subscriptions and quota protection. Runtime recovery and command reconciliation remain a separate workstream. No change of release authorization, live installation, network settings or account permissions follows from this plan.

## Distribution audit

Baseline inspected: c1387dd4bee99bfac586d79c2a7509993f9133f0, 0.6.3-preview. The Android guide and README advertise the APK and matching GitHub tag archive. The guide requires Node 24, manual npm ci, and a private writable source folder on Windows. The source build uses build.ps1, local JDK 21, API 36 and build tools 36.0.0, a local preview PKCS12 signer, a separate Pilot package, APK verification and a SHA-256 printout. AndroidManifest.xml has versionName 0.6.3-preview and versionCode 11. The host has launcher scripts, optional login startup, local private state and a supervisor; it has no safe updater or installation transaction. The relay is a manually started Node service. Existing scripts assume their own checkout directory. A replacement must preserve this private directory, locks, claims, account binding, startup identity, signing material and configured routes. Never copy those into build bundles or Git.

No release manifest, update client, or CI workflow was found at the checked paths; the repository connector did not expose a recursive tree or release asset inventory, so this is not an exhaustive audit of repository settings, release assets, signer identity or Actions secrets. Verify these before release work. The baseline guide reports a signed APK, not a reproducible hosted CI signing pipeline. Do not generate a replacement signing key for existing users. The installed APK's signing lineage and signed release bytes require separate verification.

## Unified version contract

- One public product sequence (semantic version, with preview/nightly channel metadata). Stable is the ordinary default; Mica uses Preview. Nightly is opt-in. One official GitHub release per product version/channel identity; a globally monotonic release sequence prevents stale manifest replay.
- Android, Windows and relay component versions use the last product version changing that component. Unchanged artifacts are referenced, not rebuilt. Each artifact has a monotonically increasing component build number. Android uses its required numeric versionCode, independent of the product release. Never reuse a build identifier for different bytes.
- Protocol capabilities are independent. The externally negotiated protocol starts at 1 for the existing envelope; the Desktop Live local protocol is separate and initially unchanged.
- The release manifest schema 1 carries productVersion (numeric SemVer core), channel, releaseSequence and descriptors for android, windows and relay: version, build, protocols, sourceCommit, originating release tag and asset filename, exact byte length and SHA-256. A product version may have separately identified preview/nightly/stable releases. Channel promotion never silently downgrades a component. Absent relay installs are excluded by the planner. The planner requires a common protocol across installed components at every intermediate update step; if none exists, ship a bridge release, not a blind simultaneous upgrade.
- The pure release-contract.mjs planner validates structure, channel, rollback and compatible sequencing. release-security.mjs implements detached Ed25519 exact-byte signing/verification and streamed artifact integrity checks for host-side use. Neither is a trusted manifest fetcher or updater; no production signing key is configured. Runtime authentication of manifest metadata, release signer and exact downloaded artifacts must precede any call that stages software. Sign the exact distributed manifest bytes with a separate owner-controlled release key; pin the verification key in shipped clients, specify key rotation and rollback/freshness handling before enabling automatic update. Never trust checksums from an unsigned manifest alone.
- GitHub Releases is the distribution endpoint, not ntfy. Use GitHub release IDs/tags with fixed owner/repository trust and verified asset identities; no arbitrary URLs or executable update commands from the manifest. Announce product version based on installed compatible component builds; distinguish staged, partial, ready, verified and failed.

## Delivery plan

| Gate | Implementation / evidence |
| --- | --- |
| DIST A | Versioning contract, compatibility planner, fixture tests, distribution audit and source-only CI. No release change. |
| NET A | Persistent conservative ntfy budgets: 140 PC, 60 phone, 50 headroom. Reserve command response capacity, coalesce public text, honor 429. Private traffic bypasses quota. Test with synthetic service only. |
| NET B | Persistent logical subscription, transcript/state revisions, bounded deltas, snapshots and adaptive observations. No arbitrary private foreground five-minute deadline; renewable lease. |
| NET C | Authenticated health path independent of slow application reads, backpressure, route qualification, migration, jitter and cooldown. No mutation replay. |
| NET D | Private relay admission credentials, connection generation, bounded decoding, negotiated per-route frame size, TLS and relay hardening. Never expose the Codex app-server. |
| NET E | Scoped observed Codex events for owned/live turns, saved-history fallback. Preserve broker ownership; coordinate interface changes with recovery work. |
| NET F | Android native lifecycle/network-state callbacks and status UI; consolidate physical LAN/relay and separate optional VPN qualification. |
| DIST B | Verify release inventory, signer continuity, CI permissions; owner-approved signed manifest generation and checksums from final artifacts; gated CI tests and Windows/Android builds with no credentials on PRs. |
| DIST C | Native update check and staged APK download with hash/signature validation and normal Android install approval; preserve regular/Pilot identity and cache. No dependency on Play services. |
| DIST D | Windows installer/runtime packaging and journaled stage/apply/verify/rollback transaction outside the active installation; side-by-side payloads, private state preserved. Update only when host, supervisor and broker are safely idle; no forced Codex quit, no process termination by name. |
| DIST E | Coordinated update status and recovery, relay operator-controlled update, component compatibility tests and signed-release verification. Explicit manual recovery path if the link itself fails. |
| Release | Ship only verified component combinations; review release notes, matching source/binary, artifact signatures and hashes. Physical checks on Pilot before regular use; owner retains publication authorization. |

Default design: automatically check and download, automatically apply idle Windows updates after user opts into the update policy, coordinate dependent updates; require Android installation approval, user-controlled relay update, no active Codex interruption. No network configuration changes by TurnTether. Update checks use ordinary HTTPS, never ntfy. No automatic downgrade from preview to stable. Stable releases require physical qualification; preview and nightly must be clearly labeled. No public shared relay service without separate security and operating-cost review.

## Testing

Keep existing recovery tests unchanged. All networking and distribution tests use disposable fixtures, injected clocks and loopback/fake transport with no real Codex account or public relay. Test interrupted download, tampered manifest/artifact, wrong signer, incomplete staging, mixed component versions, upgrade ordering, idle check, rollback and private-state preservation before enabling any automatic install. Exercise true Android install and Windows upgrade using Pilot/disposable installation only with authorization. Verify GL-MT6000 WAN and AdGuard mode separately; LAN + private relay first, split-tunnel router VPN optional.

## Current implementation evidence

This development change includes a pure release planner and initial quota protection. It does not publish an APK, sign a manifest, install an update, qualify a route or change the current preview availability. The 200 planned publication cap is per coordinated single regular installation; other installations, Pilot, devices or applications sharing an address can consume additional quota. Count attempted publications conservatively; keep quota state across re-pairing and restart. Missing/corrupt persistence blocks public publication rather than guessing. The provider can impose earlier limits. Public Android and host ledgers are independent; they do not dynamically borrow budgets. Public commands retain a final response reservation but uncertain delivery is still possible. Interim public receipts are omitted to save quota. Adaptive batching does not remove the current private five-minute watch deadline; that is NET B.
