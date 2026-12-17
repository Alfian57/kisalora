<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:8a373f24757dfbe0f90809c6db4f9f0a7a4284135f343dc28dbf061ecdb70236 -->
# ui-tests

Test changed UI behavior with the project’s existing runner and meaningful user-facing assertions.

## Test behavior

- Test user-visible interactions: input, submission, navigation, feedback, and data states.

- Use role/label-based queries when available; avoid selectors coupled to internal DOM structure.

- Stub nondeterministic network or browser boundaries; do not mock pure functions that are easy to run.

- Test failed and successful submissions separately, including messages and resulting form values.


## UI states

- For data lists, cover loading, empty, error, and pagination/large data when those states exist.

- For keyboard use, verify focus order, control activation, and visible focus indicators.

- Follow the project’s existing test location and runner; do not add a second runner without need.


## Apply to the detected stack

- Test React components through roles, labels, and user interactions. Colocate tests only when that is an established repository pattern.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
