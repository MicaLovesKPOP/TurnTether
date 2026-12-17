# Contributing to TurnTether

Start with a [bug report or feature proposal](https://github.com/MicaLovesKPOP/TurnTether/issues), or send a focused pull request with a reproduction, your change and the checks you ran. Label AI contributions and name the model. Read the [project rules](rulebook.md) before testing.

## Choosing work

Check the [feature roadmap](ROADMAP.md) and [milestones](ROADMAP.md#milestones). For a planned feature, say which user action you want to enable and how you’ll verify it. For an idea under consideration or outside the current scope, explain the use case in an issue before investing in a large change.

When behavior changes, update the roadmap, the [comparison](README.md#comparing-mobile-access-to-codex) where relevant and the appropriate guide. Say whether you used a simulated phone, a physical device or a regular Desktop session. A lab result alone stays labelled as such.

## First checks

Use Node 24, run `npm ci --ignore-scripts`, then run `npm test` in the repository root. These tests use synthetic data and do not need a Codex account. On Windows with Edge, run the browser check described in [the Android guide](android.md#reproduce). The [lab guide](lab.md) explains the separate Desktop integration tests.

Good first contributions include testing different Android screen sizes, improving accessibility, and adding offline regression cases for history paging and reconnects. Explain whether your report concerns an existing Desktop thread or a conversation started from the phone.

## Protect your data

- Use invented examples. Never attach a real conversation, pairing key, relay topic, signing material, private path or raw session log.
- Use only accounts and devices you control or have explicit permission to test. Signed-in tests may use model allowance. Never test against someone’s active work.
- Report sensitive issues privately to the maintainer. Do not post exploit details, logs or credentials to public issues.
- Preserve the single-writer checks, explicit send behavior and duplicate protection. Document changes to relay exposure or local storage.

## License for contributions

By submitting a contribution, you agree to license it under [AGPL-3.0-or-later](LICENSE), the same terms as TurnTether. Only submit material you have the right to contribute. Preserve existing notices, identify third-party code and its license, and update [third-party notices](THIRD_PARTY_NOTICES.md) when needed. Use `SPDX-License-Identifier: AGPL-3.0-or-later` in new first-party source files.
