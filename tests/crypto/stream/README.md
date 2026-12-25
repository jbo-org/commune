# JBOS regression suite

Run the following from the repository root in Bash with `jbocc` set to
a compiler path. It builds a JBO test program that accepts its test
paths and mode through environment variables. Each call checks
both publication and stage cleanup.

```sh
set -eu
mkdir -p .build
work=$(mktemp -d .build/jbos-tests.XXXXXX)
stream=packages/crypto/stream
fixtures=tests/crypto/stream
cat packages/unix/linux-glibc.jbo $(cat "$stream/setup.sources") \
    "$fixtures/config.jbo" $(cat "$stream/operate.sources") "$fixtures/result.jbo" > "$work/run.jbo"

run_stream() {
    JBOS_TEST_MODE="$1" JBOS_TEST_INPUT="$2" JBOS_TEST_OUTPUT="$3" \
        JBOS_TEST_TEMP="$3.tmp.XXXXXX" "$jbocc" --run --no-loop-limit "$work/run.jbo"
}

success=$(printf 'true\ntrue')
failure=$(printf 'false\ntrue')

: > "$work/empty"
dd if=/dev/zero of="$work/payload" bs=8110 count=1 status=none
printf '\377\000\167' | dd of="$work/payload" conv=notrunc status=none
for shape in empty payload; do
    test "$(run_stream 0 "$work/$shape" "$work/$shape.jbos")" = "$success"
    test "$(run_stream 1 "$work/$shape.jbos" "$work/$shape.open")" = "$success"
    cmp "$work/$shape" "$work/$shape.open"
done
test "$(wc -c < "$work/empty.jbos")" -eq 44
test "$(wc -c < "$work/payload.jbos")" -eq 8286

# Build malformed streams from real frames. Each maximum frame is 4096 bytes.
head -c -44 "$work/payload.jbos" > "$work/no-final"
head -c -1 "$work/payload.jbos" > "$work/short-tag"
head -c 12 "$work/payload.jbos" > "$work/short-header"
cp "$work/payload.jbos" "$work/trailing"
printf 'x' >> "$work/trailing"
cp "$work/payload.jbos" "$work/tampered"
printf '\000\000\000\000\000\000\000\000' |
    dd of="$work/tampered" bs=1 seek=4124 conv=notrunc status=none
cp "$work/payload.jbos" "$work/oversized"
printf '\377\377' | dd of="$work/oversized" bs=1 seek=26 conv=notrunc status=none
cp "$work/payload.jbos" "$work/flags"
printf '\002' | dd of="$work/flags" bs=1 seek=25 conv=notrunc status=none
dd if="$work/payload.jbos" bs=4096 skip=1 count=1 status=none > "$work/reordered"
head -c 4096 "$work/payload.jbos" >> "$work/reordered"
tail -c +8193 "$work/payload.jbos" >> "$work/reordered"
test "$(run_stream 0 "$work/payload" "$work/alternate")" = "$success"
! cmp -s "$work/payload.jbos" "$work/alternate"
head -c 4096 "$work/payload.jbos" > "$work/splice"
tail -c +4097 "$work/alternate" >> "$work/splice"

for bad in no-final short-tag short-header trailing tampered oversized flags reordered splice; do
    test "$(run_stream 1 "$work/$bad" "$work/$bad.open")" = "$failure"
    test ! -e "$work/$bad.open"
done

# Exercise both the write/flush failure and the no-clobber paths.
test "$( (trap '' XFSZ; ulimit -f 1; run_stream 0 "$work/payload" "$work/write-failure") )" = "$failure"
test "$( (trap '' XFSZ; ulimit -f 1; run_stream 1 "$work/payload.jbos" "$work/open-write-failure") )" = "$failure"
test ! -e "$work/write-failure"
test ! -e "$work/open-write-failure"
test "$(run_stream 0 "$work/payload" "$work/payload.open")" = "$failure"
cmp "$work/payload" "$work/payload.open"
test -z "$(find "$work" -name '*.tmp.*' -print -quit)"
printf 'JBOS regression suite passed\n'
```

The failure tests require UNIX file size limits and a Bash that can
ignore `SIGXFSZ` so libc reports the failed write. The test key contains
the bytes 0 through 31. To cross-check with another XChaCha20-Poly1305
implementation, use each 28-byte header as associated data, the
documented nonce construction and the following ciphertext and tag.
