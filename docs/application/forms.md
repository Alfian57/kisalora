<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:e8c0914278191b196988d329ccba169c24d5838b922d372316ec666396aecc59 -->
# forms

Provide clear field labels, server-backed validation, and visible submission and error states.

## Field contracts and validation

- Labels explain the requested data; mark required and optional fields consistently.

- Placeholders show an example format; they do not replace labels or accessible instructions.

- Server validation remains authoritative. Align constraints, formats, and messages with client validation when both exist.

- Show errors near fields and preserve valid input after a failed submit when the application pattern supports it.


## Interaction states

- Prevent duplicate submission while a request is running and show a clear loading state.

- Provide real success or failure feedback; do not clear values or close a dialog before the operation succeeds.

- Destructive actions use a custom confirmation that names the consequence and affected object.


## Apply to the detected stack

- Use explicit submission state and prevent duplicate submissions; show field errors from the authoritative validation source.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
