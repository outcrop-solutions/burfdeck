# How can I help with burfdeck?

Thank you for wanting to. Bug reports and ideas are welcome as issues on this repository. A
security problem should be reported privately instead ([SECURITY.md](SECURITY.md)).

## How changes reach this repository

burfdeck is built in a private repository, and this one receives each release as a single commit
holding the files as they were at that release. That is why its history reads 0.2.0, 0.3.0, and
so on, and why a pull request opened here cannot be merged here directly: the next release would
overwrite it.

Pull requests are still welcome. When one is accepted, its change is applied in the private
repository with you credited as a co-author, and the pull request here is closed with a note
saying which release will carry it. Your change then arrives here, with your name on it, in that
release.

## Before you open a pull request

- Read [CLAUDE.md](CLAUDE.md) for how the code is laid out and the four rules the design keeps, and
  [docs/project-summary.md](docs/project-summary.md) for why. A change that goes against one of the
  four rules is unlikely to be taken; open an issue first to talk it through.
- Use the package scripts to build and test, and run `pnpm check` before you open the pull request.
  It is what CI runs.
- Write in plain language, in code comments too: say what was wrong, why the obvious fix didn't
  work, and what was done (CLAUDE.md, "Writing Style").

burfdeck is MIT licensed, and a change you send is under the same licence.
