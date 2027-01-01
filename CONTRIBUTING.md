# Contributing

**English** · [Deutsch](CONTRIBUTING.de.md)

The working rules are in [AGENTS.md](AGENTS.md) and [basis-app's AGENTS.md](https://github.com/motom001/basis-app/blob/main/AGENTS.md). In short, for issues and pull requests:

## Where an issue stands

Every issue carries GitHub's **issue status** (the field at the top of the issue), not a label:

| Status             | Means                                         | Who sets it                                                     |
| ------------------ | --------------------------------------------- | --------------------------------------------------------------- |
| Draft              | new, still being worked out; no pull requests | every new issue starts here                                     |
| Backlog            | approved and ready to build                   | collaborators only (or a thread, when Thomas approves it there) |
| Todo               | a thread has taken it over and plans it       | that thread                                                     |
| In progress        | being built                                   | whoever opens the draft pull request with `Closes #n`           |
| In review          | done, waits for CI or a review                | whoever marks the pull request "Ready for review"               |
| Done / Not planned | merged or dropped                             | GitHub on merge / the maintainer                                |

So every pull request is opened **as a draft** first, with `Closes #n` in its description. CI refuses a pull request whose issue is still in Draft, and the heavy jobs start only with "Ready for review".

Through the API (for tools and agents): `gh api -X PATCH repos/<owner>/<repo>/issues/<n> -f status="Todo"`; allowed names from `gh api repos/<owner>/<repo>/planning-statuses`; read with `gh api repos/<owner>/<repo>/issues/<n> --jq .status`.

Details: [issue lifecycle](https://github.com/motom001/basis-app/blob/main/docs/guides/issue-lifecycle.md).

## Versions

Nobody raises the version by hand. Every Monday `.github/workflows/release.yml` opens a pull request that raises it from the commits since the last release: a fix the last number, a feature the middle one, before `1.0.0` a breaking change too. It also writes `CHANGELOG.md`, merges by itself once its checks pass, and then the release gets its tag (`v0.2.0`). **Actions → Release → Run workflow** does it at once.

Every merge in between becomes the image `next`, called after the number that follows the last release plus date and time: after `0.2.0` comes `0.2.1-next.202701041200`.

Set up once in the settings of the repository:

- the secret `RELEASE_TOKEN` (Secrets and variables → Actions): a fine-grained token for this repository only, with Contents and Pull requests **Read and write**. Checks do not run on a pull request made with the workflow's own token;
- **Allow auto-merge** (General);
- the checks `CI / Gate` and `Title / Conventional Commits` as required in the ruleset of `main`. Without them auto-merge has nothing to wait for.
