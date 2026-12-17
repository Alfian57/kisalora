<!-- BEGIN my-skill-gweh -->
<!-- my-skill-gweh-sha256:f8b3acbc529d1b0232daf24da5023ac154ab5737d13683488da6764f4b9e858c -->
# testing

Maintain meaningful regression tests for changed behavior. Report actual results and commands not run.

## Map behavior before testing

- Find nearby tests, fixtures, fakes, factories, and helpers before adding a new pattern.

- Test observable outcomes and promised contracts, not implementation details that may change freely.

- For a bug, add a scenario that fails before the fix or other evidence that the regression is covered.

- Do not delete or weaken tests just to make the suite pass without fixing behavior.


## Case coverage

- Cover the normal path, boundaries, empty data, invalid input, and relevant dependency failures.

- For access control, test the rightful owner, another user, and unauthenticated access as required by the contract.

- For data UI, check loading, empty, error, and large datasets when the component supports those states.

- Ensure tests do not depend on ordering, wall-clock time, external network, or uncontrolled local data.


## Verification and reporting

- Use repository-declared commands and run the smallest relevant subset before a broader suite.

- Do not claim a build or test passed if it was not run or returned a failure status.

- If the environment blocks a test, report the attempted command and the specific blocker.


## Apply to the detected stack

- No stack-specific adaptation is included here. Follow the framework-neutral rules, inspect manifests, project instructions, and neighboring files, and use documentation for the installed version. Do not transfer conventions from another framework.


[Project context](../project/context.md)
<!-- END my-skill-gweh -->
