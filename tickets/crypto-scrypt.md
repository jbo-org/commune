# scrypt

Implement RFC 7914 scrypt in pure JBO. Validate N, r and p and enforce defined resource limits before allocating memory. Reuse existing primitives and verify against RFC vectors and Python hashlib.scrypt. Document supported parameters and measured runtime. The existing PBKDF2 interface caps iterations at 128 and remains suitable only for compatibility tests.

## Implementation and verification

The [scrypt package](../packages/crypto/scrypt/README.md) includes the JBO
implementation, resource limits, usage, fixture commands, and measured
runtime. Verification passed for the RFC full KDF and ROMix vectors, two
Python interoperability vectors, 18 parameter rejection cases, and a
success/failure/success sequence in one evaluation. The existing PBKDF2
regression also passed.

Compiler revision `e85ef41` resolves the cumulative statement budget
under `--no-loop-limit`. Commune built the exact revision and verified
the statement-limit reproducer and the scrypt regression suite with
the upstream evaluator. The two higher-cost RFC fixtures still await
full JBO runs. The 1 GiB vector exceeds the package memory limit.
