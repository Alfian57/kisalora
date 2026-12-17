---
name: my-skill-gweh
description: Use when planning, implementing, or reviewing project changes involving code organization, project documentation, API contracts, authorization, and privacy, regression testing, UI component size, TypeScript types, routes and navigation, forms and validation, interactive UI testing, UI accessibility, project dependencies. Follow the matching section and its detailed guide.
---
<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:0320795ad60ac3bd3c973399a7b85a3b118aff0ec1154200060f042c491a2478 -->
# Selected project skills

Use relevant selected rules. Read [project context](../../../docs/project/context.md), local agent instructions, and linked docs. Apply stack notes only when the project stack matches; otherwise follow local patterns and installed-version docs.

## quality

Keep modules focused; separate complex UI logic, colocate feature code, and reuse existing abstractions.

[quality project guide](../../../docs/engineering/quality.md)

## docs

Update affected documentation with behavior changes. Describe implemented behavior, not assumptions.

[docs project guide](../../../docs/engineering/docs.md)

## contracts

Preserve API contracts, authorization, ownership and privacy boundaries. Never expose credentials or sensitive payloads in logs.

[contracts project guide](../../../docs/engineering/contracts.md)

## testing

Maintain meaningful regression tests for changed behavior. Report actual results and commands not run.

[testing project guide](../../../docs/engineering/testing.md)

## ui-size

Review UI components exceeding 250 lines for focused extraction; this is a soft limit.

[ui-size project guide](../../../docs/application/ui-size.md)

## zero-any

Use unknown and narrowing instead of any or type suppression in TypeScript.

[zero-any project guide](../../../docs/engineering/zero-any.md)

## routes

Use the project’s established route helpers and keep URL behavior at its owning boundary.

[routes project guide](../../../docs/application/routes.md)

## forms

Provide clear field labels, server-backed validation, and visible submission and error states.

[forms project guide](../../../docs/application/forms.md)

## ui-tests

Test changed UI behavior with the project’s existing runner and meaningful user-facing assertions.

[ui-tests project guide](../../../docs/application/ui-tests.md)

## accessibility

Verify keyboard navigation, visible focus and accessible control labels.

[accessibility project guide](../../../docs/application/accessibility.md)

## dependencies

Explain why a new dependency is needed before adding it; prefer existing suitable utilities.

[dependencies project guide](../../../docs/engineering/dependencies.md)
<!-- END my-skill-gweh -->
