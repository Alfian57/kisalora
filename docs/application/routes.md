<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:eb670011fa609b4ce4d6f50f01eb2782a891db7d0cc47f706fe103ebaed0c1b7 -->
# routes

Use the project’s established route helpers and keep URL behavior at its owning boundary.

## Route mapping

- Find route definitions, middleware, route names, and callers before changing a URL or method.

- Preserve route names/constants already used for links and redirects; do not add duplicate path strings.

- Place new endpoints alongside the existing route grouping and middleware.

- Separate authentication, resource authorization, and input validation; they protect different boundaries.


## URLs and integrations

- Use the URL generator or helper already used by the project for internal links.

- For API routes, preserve versioning, response shape, status codes, and validation so clients remain compatible.

- Public route changes require access tests and the corresponding contract documentation.


## Apply to the detected stack

- Preserve the App Router structure and private files used by existing routes.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
