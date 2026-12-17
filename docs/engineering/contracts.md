<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:ffea94dc65c1c3852a47d8c96e0801bce4a1073bb9b0f9d52bd63683ec20339a -->
# contracts

Preserve API contracts, authorization, ownership and privacy boundaries. Never expose credentials or sensitive payloads in logs.

## Contracts and compatibility

- Before changing an endpoint, event, schema, or file format, find all callers and tests that depend on it.

- Preserve field names, status/error semantics, date formats, pagination, and response shapes unless a contract change is requested.

- Database changes must account for existing data, deployment order, rollback, and processes that read the schema.

- Do not broaden permissions, ownership, tenant scope, or visibility merely to simplify a new flow.


## Validation, authorization, and privacy

- Validate untrusted data on the server at the input boundary; client-side validation only improves user experience.

- Check authorization on every resource read and write; hiding a UI button is not authorization.

- Return only fields the caller needs. Audit logs store minimal metadata, not secrets or full payloads.

- Use transactions and idempotency when multiple changes must succeed as a unit or callbacks may be retried.


## Changing a contract

- State who is affected, which fields or behavior change, and the compatibility strategy.

- Add tests for allowed access, denied access, and data that must not leak.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
