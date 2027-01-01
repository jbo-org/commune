# Per-actor branch change before file writes & primary-agent merge ticket

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Enforce that file updates happen **only after** switching to a dedicated Git branch derived from the individual user/agent's **current branch at request time**, and then create and start a ticket for the **primary agent** to attempt merging the edit into `main`.

## Design
1. **Per-actor current branch tracking** (`data/actor_branches.json`):
   - Simple JSON object mapping `<actor>` slug → current branch name (defaults to `"main"` if unset or if the branch no longer exists).
   - Exposed in `GET /api/files` (`actor_branches`) and selectable via `POST /api/files` `{"action":"switch_branch","actor":"...","branch":"..."}`.
   - Also honors an explicit `"base_branch"` field on `POST /api/files` writes when provided.
2. **Branch-change-first enforcement**:
   - On `create_file` / `write_file` / `write` for `content/...`:
     - Resolve `base_branch` from `body.base_branch` or `data/actor_branches.json[actor]` (fallback `"main"`).
     - Pick target branch `<actor>-<verb>-<slug>` (with `-2`, `-3`, ... collision suffixing).
     - Switch to `<target_branch>` based on `<base_branch>` (`git checkout -q -B <target_branch> <base_branch>`).
     - Verify `git rev-parse --abbrev-ref HEAD` matches `<target_branch>` and is **not** `main`.
     - If branch switch or verification fails, abort **before** writing any file and return `409 Conflict` with explicit JSON error details.
   - Persist `actor -> <target_branch>` in `data/actor_branches.json`.
   - Only after verification succeeds, write, stage, and commit the file on `<target_branch>`, then switch HEAD back to `main` so default reads stay on `main`.
3. **Primary-agent merge ticket (created & started)**:
   - Resolve primary agent name from `commune.json` `agent.name` (fallback `"primary-agent"`).
   - Create `<instance>/tickets/<branch>.md` with `**Assigned:** <primary-agent>`, `**Base branch:** <base_branch>`, and immediately transition it to `IN_PROGRESS` as the primary agent starts the merge attempt.
   - If the primary agent has `git.merge` permission:
     - Run `git merge --no-ff --no-edit <branch>` into `main`.
     - Clean merge → delete feature branch, reset actor's current branch to `"main"`, mark ticket `COMPLETE`, auto-import into Knowledge (unless `debug.debugScreens` is on).
     - Conflict → `git merge --abort` (keep `main` clean), preserve `<branch>`, keep actor's current branch on `<branch>`, mark ticket `NEEDS_INPUT` with conflicted-file question.
   - If the primary agent lacks `git.merge`:
     - Preserve `<branch>`, keep actor's current branch on `<branch>`, mark ticket `OPEN` (with `**Assigned:** <primary-agent>` and note that `git.merge` permission is required).
4. **API response fields**:
   - Return `branch`, `base_branch`, `assigned`, `ticket_id`, `ticket_status`, and `merge_status` on `POST /api/files` writes.
   - On `GET /api/files`, include `actor_branches`.

## Acceptance Criteria
- File writes never touch disk if branch checkout fails or HEAD remains `main` (`409`).
- Two different actors maintain independent current branches in `data/actor_branches.json`.
- A subsequent edit by an actor whose previous edit is still unmerged (conflict or missing `git.merge`) branches off their current branch at request time rather than `main`.
- Clean merge resets that actor's current branch back to `main`, deletes the feature branch, and records ticket assigned to the primary agent with `**Started:**` and `COMPLETE`.
- Conflict keeps `main` clean, preserves the branch and actor's current branch, and records `NEEDS_INPUT` assigned to the primary agent.
- `node -c web/app.js && node -c web/commune_ui.js && ./build.sh` clean; verified end-to-end on an isolated daemon.
