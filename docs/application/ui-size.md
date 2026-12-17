<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:cf7620f7379535a47e5ecd660c3eae5b44cd86a5d9d1ffe763240844be4001c6 -->
# ui-size

Review UI components exceeding 250 lines for focused extraction; this is a soft limit.

## A soft limit, not a target

- Review UI components above roughly 250 lines for genuinely separate responsibilities.

- Do not extract components merely to reduce line count if data flow and behavior remain hard to understand.

- Keep single-feature parts colocated; move them to a shared layer only when multiple features actually use them.


## Healthy extraction

- Separate UI from state/mutations when that logic can be tested or reused independently.

- Keep props and return values explicit; avoid wrapper components that only forward every prop.

- Keep extraction scoped to the active task and ensure behavior tests still protect the interaction.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
