# Git branch-based source of truth (`<name>-<verb>-<slug>`) and auto-merge tickets

**Status:** COMPLETE
**Priority:** HIGH

## Agreed Design
1. **Repository scope**: Single `<instance>/content/.git` repo containing all user-facing files (`wiki/`, files, `markdown/`). Secrets (`provider.key`, `peer_tokens.json`), logs, and IPC files stay strictly outside Git.
2. **Branch naming**: `<name>-<verb>-<slug>` (e.g. `user-create-home`, `deepnemo-edit-notes-md`). Collisions auto-append `-2`, `-3`, ...
3. **Reads**: Default to `main`; optional `?branch=<name>` previews unmerged branch edits.
4. **Versioning**: File versions (`v1`, `v2`, ...) derive from Git commit history (`git rev-list --count main -- <path>`) — no duplicate `markdown/versions/` snapshots.
5. **Merge agent permission & ticket workflow**:
   - Check `git.merge` / `git.*` in `agent.permissions` (explicit deny `!git.merge` wins).
   - If an agent has `git.merge`: auto-create a ticket and run `git merge --no-ff --no-edit <branch>` into `main`:
     - Clean merge → delete feature branch, mark ticket `COMPLETE`, auto-import into Knowledge unless `debug.debugScreens` is enabled.
     - Conflict → `git merge --abort` (keep `main` clean and branch intact), mark ticket `NEEDS_INPUT` with conflicted file list asking how to resolve.
   - If no agent has `git.merge`: keep branch open and create ticket with `Status: OPEN` / `Assigned: needs-git-agent`.

## Acceptance Criteria
- Branch naming `<name>-<verb>-<slug>` with `-2`/`-3` collision suffixing.
- Clean merge auto-merges with `--no-ff` and deletes the branch ref.
- Conflict leaves `main` clean, preserves the branch, and posts a `NEEDS_INPUT` ticket with conflict details.
- Missing `git.merge` permission leaves the branch open with an `OPEN` ticket (`needs-git-agent`).
- `?branch=<name>` previews unmerged branch content on `GET /api/files`.
- `node -c` and `./build.sh` clean; verified end-to-end on an isolated instance.
