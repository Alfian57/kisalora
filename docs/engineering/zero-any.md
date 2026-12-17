<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:34b6755cb90c90fcf771a1146b18c031d3901fb5ca7887c5a6d962d3db1fc979 -->
# zero-any

Use unknown and narrowing instead of any or type suppression in TypeScript.

## TypeScript: untrusted data

- Use `unknown` for JSON, network responses, and dynamic input; validate and narrow before accessing fields.

- Avoid `any`, `as any`, `@ts-ignore`, and disabling type checks to bypass type design.

- Use discriminated unions for success/error state and exhaustive checks for important branches.

- If a library is loosely typed, confine the cast to a small adapter and document the verified invariant.


## Types aligned with runtime

- Compile-time types do not validate runtime payloads; use the parser or schema already used by the project.

- Avoid duplicating types that can be imported from their owning source.

- Do not introduce TypeScript just to apply this skill to a project that does not use it.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


## Narrowing pattern

```ts
function readName(value: unknown): string | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string'
  ) {
    return value.name;
  }
  return undefined;
}
```


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
