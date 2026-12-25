# Public-key interoperability tests

Run from the repository root with `jbocc` set to a compiler that
honors `--no-loop-limit` for the evaluator's cumulative statement budget.
The full suite performs several interpreted scalar multiplications
and can take several minutes.

```sh
mkdir -p .build
testdir=tests/crypto/public-key
dir=packages/crypto/x25519

cat $(cat "$dir/setup.sources") \
    "$testdir/x-rfc-public.jbo" $(cat "$dir/exchange.sources") "$testdir/x-rfc-public-check.jbo" \
    "$testdir/x-rfc-exchange.jbo" $(cat "$dir/exchange.sources") "$testdir/x-rfc-exchange-check.jbo" \
    "$testdir/x-mask-reduce.jbo" $(cat "$dir/exchange.sources") "$testdir/x-rfc-public-check.jbo" \
    "$testdir/x-zero.jbo" $(cat "$dir/exchange.sources") "$testdir/x-rejected.jbo" \
    "$testdir/x-invalid-length.jbo" $(cat "$dir/exchange.sources") "$testdir/x-rejected.jbo" \
    > .build/x25519-suite.jbo
test "$("$jbocc" --run --no-loop-limit .build/x25519-suite.jbo)" = "$(printf 'true\n%.0s' 1 2 3 4 5)" || exit 1

dir=packages/crypto/ed25519
for vector in ed-rfc-sign ed-independent-sign; do
    cat $(cat "$dir/setup.sources") "$testdir/$vector.jbo" \
        $(cat "$dir/operate.sources") "$testdir/$vector-check.jbo" > ".build/$vector.jbo"
    test "$("$jbocc" --run --no-loop-limit ".build/$vector.jbo")" = true || exit 1
done

cat $(cat "$dir/setup.sources") "$testdir/ed-independent-verify.jbo" \
    $(cat "$dir/operate.sources") "$testdir/ed-verified.jbo" > .build/ed-verify.jbo
test "$("$jbocc" --run --no-loop-limit .build/ed-verify.jbo)" = true || exit 1

for rejection in ed-mutated ed-invalid-length ed-out-of-range-s ed-noncanonical; do
    cat $(cat "$dir/setup.sources") "$testdir/ed-independent-verify.jbo" "$testdir/$rejection.jbo" \
        $(cat "$dir/operate.sources") "$testdir/ed-rejected.jbo" > ".build/$rejection.jbo"
    test "$("$jbocc" --run --no-loop-limit ".build/$rejection.jbo")" = true || exit 1
done

for pair in x25519:x ed25519:ed; do
    dir="packages/crypto/${pair%:*}"
    cat $(cat "$dir/setup.sources") packages/unix/linux-glibc.jbo packages/random/unix.jbo \
        $(cat "$dir/generate.sources") "$testdir/${pair#*:}-generated.jbo" > ".build/${pair%:*}-generated.jbo"
    test "$("$jbocc" --run --no-loop-limit ".build/${pair%:*}-generated.jbo")" = true || exit 1
done
```

X25519 uses the RFC 7748 Alice and Bob vector and checks a high-bit-set
encoding of `p + 9`. Ed25519 uses the first RFC 8032 vector and a
Python `cryptography` fixture whose seed and 256-byte binary message
are the ascending byte sequences. The expected public key and
signature were generated using `Ed25519PrivateKey.from_private_bytes`,
`public_bytes_raw` and `sign`. Python `cryptography` also confirmed
the RFC 7748 public key, shared secret and noncanonical-input fixture.
[RFC 7748 vectors](https://www.rfc-editor.org/rfc/rfc7748.html#section-6.1)
[RFC 8032 vectors](https://www.rfc-editor.org/rfc/rfc8032.html#section-7.1)
