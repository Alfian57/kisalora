<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:08dbb84710a8aeb7c0028d754671329aeb39750b898bf35cfccb2c455ddadfae -->
# docs

Update affected documentation with behavior changes. Describe implemented behavior, not assumptions.

## Document present behavior

- Update the owning document when a change alters behavior, contracts, setup, operations, or verification.

- Separate current behavior from targets or plans. Label status and cite source evidence so plans are not mistaken for implemented features.

- Explain the reasons and boundaries of important rules; avoid slogans that do not help implementation decisions.

- Use examples from patterns that actually exist. Mark conceptual examples as illustrations, not repository contracts.


## Sources of truth and maintenance

- Give each fact one owning document; other documents link to it instead of duplicating content that can drift.

- Link to valid relative paths and use filenames with clear meaning.

- Remove or mark stale information when implementation evidence changes. Do not keep instructions merely because they were once true.

- Never copy `.env` values, credentials, or personal data into documentation; use variable names and safe placeholders when needed.


## Change example

- An API contract change updates its contract reference and related tests, not only release notes.

- A setup-command change updates onboarding steps and required environment information.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
