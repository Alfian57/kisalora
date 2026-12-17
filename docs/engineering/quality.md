<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:3c6eb40ddf3af209003ae7c8b0df1c4f262df955c5efd171b9ea574ca57a69d2 -->
# quality

Keep modules focused; separate complex UI logic, colocate feature code, and reuse existing abstractions.

## Responsibility boundaries

Changes should follow established repository patterns. Inspect sibling files, available abstractions, and related tests before choosing a new structure.

- Give each module one primary reason to change. Separate parsing, domain rules, data access, and presentation when their boundaries genuinely differ.

- Do not add a layer, service, base class, or architecture folder just to move a few lines of code.

- Refactor only what the active change requires; note unrelated findings without expanding the task scope.


## Readability and size

- Use intention-revealing names and specific types. Avoid obscure local abbreviations, hidden sentinel values, and comments that merely repeat the code.

- Prefer abstractions already used by the repository; a new generalization needs multiple real use cases or a clear domain boundary.


## Correctness and failures

- Validate input at system boundaries before using it in domain logic or persistence. Do not treat compile-time types as runtime data validation.

- Handle failures explicitly: preserve error context, return an appropriate response, and do not swallow exceptions without a reason.

- Do not log credentials, tokens, sensitive payloads, or personal data that is not needed for diagnosis.


## Apply to the detected stack

- For React UI, separate complex state/mutations from presentation only when the boundary makes behavior easier to understand or test.

- This project uses the Next.js App Router. Keep Server Components as the default and place `use client` close to browser interaction.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
