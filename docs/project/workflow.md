<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:c2d1d4f2e3044cb7532b83240b7e0313de73fad587e0c65e0775b793dca08538 -->
# Workflow

Ask before running tests, lint, typecheck, or builds unless the current task explicitly requests those checks.

Follow established repository patterns and verify them in source files. Keep changes within the requested scope. Update the owning documentation when behavior, setup, contracts or operations change. Never claim a command passed unless it was run successfully.

## Selected stack

Languages: JavaScript, TypeScript
Frameworks: Next.js
Libraries and integrations: React (required by Next.js)

## Detected evidence

Languages: JavaScript, TypeScript
Frameworks: Next.js
Libraries and integrations: React (required by Next.js)

## Git workflow

- Start new branches from a synced, long-lived integration branch such as `main` or `staging`, even if a feature or fix branch is checked out. Create a focused feature branch from the integration branch that the PR will target. Ask which base to use if it is unclear.
- Review the branch, worktree, and final diff before reporting the result. Ask before committing, pushing, opening a PR, merging, or creating other remote resources unless requested. A request to merge into `main` covers the Git steps needed for that workflow.
- When asked to merge into `main`, open or reuse a matching pull request. Complete required checks and reviews, then squash and merge the PR. Report any repository rule that blocks squash merging.
- After the work branch’s PR is confirmed merged, check that the worktree is clean and the local branch tip matches the merged PR head before deleting it. Verify remote deletion. If the remote branch still exists, delete it only if its tip matches the merged PR head. Keep integration branches and report any work branch kept because its tip changed.

[Project context map](context.md)
<!-- END my-skill-gweh -->
