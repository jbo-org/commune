# Remove the fixed 65,536-call ceiling for trusted JBO evaluation

jbocc at 2881f7b aborts a finite loop after 65,536 evaluated calls. The ordinary function, method and operator overload paths in src/arithmetic.c enforce the same fixed ceiling. The existing --no-loop-limit flag leaves this separate guard enabled.

Reproduce with:

```sh
jbocc --run --no-loop-limit --eval 'fancu .next(n) namcu gasnu xruti n + 1. fanmo fancu. n = 0. cabna n < 65537 gasnu n = .next(n). fanmo cabna. n.'
```

Actual: `function call budget exceeded`. Expected in unrestricted mode: `65537`.

This limits bounded pure JBO library workloads, including Commune's batch hashing. Please expose an explicit unlimited evaluation mode for trusted programs, either by extending --no-loop-limit or adding a documented call-budget option with an unlimited setting. Apply it consistently to functions, methods and overloads. Keep bounded evaluation available for embedders and retain independent stack-depth protection. Add regression coverage above 65,536 calls and verify that bounded mode still reports exhaustion.
