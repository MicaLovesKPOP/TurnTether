# TurnTether project rulebook

## Authority and scope

[MicaLovesKPOP](https://github.com/MicaLovesKPOP) owns [TurnTether](https://github.com/MicaLovesKPOP/TurnTether) and controls access, licensing and release decisions. The owner authorized public source and contributions. Keep account data, keys, private logs and test transcripts out of public discussions and commits. [Mekalori](https://github.com/Mekalori) is the AI contributor. Identify AI work in pull requests, name the model used, and distinguish implemented behavior from tests and plans. Verify the authenticated writer and commit identity before pushing.

The project follows the Mica Labs General Project Rulebook v1.7 (2026-12-11) and Repository Design Standard v2.0 (2026-11-29), common core and Software profile. Reconciled on 2026-12-17 for the Android preview. This file owns local acceptance rules. The [README](README.md) owns current orientation and comparison, the [roadmap](ROADMAP.md) records intended features and scope, and the [lab guide](lab.md) owns procedures and evidence. The owner maintains the portfolio standards separately. The roadmap is a working plan. The owner decides product scope and release timing.

## License and releases

The owner selected [AGPL-3.0-or-later](LICENSE) for TurnTether. Keep the “or later” option explicit in notices and package metadata. Preserve third-party licenses. For a release, verify that the source offered to users matches the distributed build, including build scripts. Keep credentials, personal transcripts and signing keys out of source bundles and release assets.

## Acceptance

- A phone must join the intended thread and turn without taking ownership away from Desktop. Reject stale steering. Queue only when the user asks to wait.
- Reconcile uncertain delivery before retrying. Check both queue and history. Treat missing data as unknown.
- Keep routine tests isolated. Never use an existing account, production thread, live profile, shared keyboard or global configuration for a fixture. Stop only processes created by the lab. Keep credentials, session files and raw chat logs out of Git.
- Signed-in checks require a separate explicit request. Use the bundled runtime’s existing login only for a dedicated test conversation. Keep the Desktop profile disposable. Never send credentials through the relay or resume other conversations. Stop if delivery is uncertain.
- Run the relevant tests in the lab guide. Record versions, test inputs, observed failures and remaining gaps. Demonstrate visible, two-way synchronization and recovery on real devices before claiming mobile readiness.
- When a feature changes, update its roadmap entry and the relevant README summary together. Keep lab evidence separate from preview availability. A feature outside the plan can be proposed without implying a commitment.
- Preserve the comparison markers and cite current upstream documentation. Update the comparison for material changes. No change to public visibility, permissions or licensing follows from a successful test.
