<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:f27d9639adcd7b20d66e3fe4e62dd7fcde18d63180adf01e9e8eaa91eabe8962 -->
# dependencies

Explain why a new dependency is needed before adding it; prefer existing suitable utilities.

## Before adding a package

- Look for existing utilities or framework capabilities before choosing a new dependency.

- Explain the need, alternatives, runtime impact, maintenance status, license, and version compatibility.

- Use the repository’s package manager and lockfile; do not edit lockfiles manually.

- Do not change direct dependencies unless that change is approved in the task scope.


## Versions and supply chain

- Check the locked version before using an API; a package name alone does not prove its version.

- Choose a version compatible with the runtime and peer dependencies without removing the lockfile.

- Do not run install scripts or unknown packages during repository analysis.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
