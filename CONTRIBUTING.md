# Contributing to TurnTether

Start with a [bug report or feature proposal](https://github.com/MicaLovesKPOP/TurnTether/issues), or send a focused pull request with a reproduction, your change and the checks you ran. Label AI contributions and name the model. Read the [project rules](rulebook.md) before testing.

## First checks

Use Node 24 and run `npm test` in the repository root. These tests use synthetic data and do not need a Codex account. On Windows with Edge, run the browser check described in [the Android guide](android.md#reproduce). The [lab guide](lab.md) explains the separate Desktop integration tests.

Good first contributions include testing different Android screen sizes, improving accessibility, and adding offline regression cases for history paging and reconnects. Explain whether your report concerns an existing Desktop thread or a conversation started from the phone.

## Protect your data

- Use invented examples. Never attach a real conversation, pairing key, relay topic, signing material, private path or raw session log.
- Use only accounts and devices you control or have explicit permission to test. Signed-in tests may use model allowance. Never test against someone’s active work.
- Report sensitive issues privately to the maintainer. Do not post exploit details, logs or credentials to public issues.
- Preserve the single-writer checks, explicit send behavior and duplicate protection. Document changes to relay exposure or local storage.

Public visibility does not grant a general license to redistribute the software. See the [README](README.md#participation-credits-and-rights) for current terms.