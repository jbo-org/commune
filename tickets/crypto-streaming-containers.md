# Streaming authenticated containers

Define versioned authenticated framing with bounded record sizes. Bind stream identity, record order and the final marker to authentication and enforce nonce uniqueness. Preserve the existing single-record format. Test empty streams, multiple records, truncation, reordering, tampering and write failures. Document when output can be committed.

## Implementation and verification

[JBOS version 1](../packages/crypto/stream/README.md) binds each frame's
stream ID, sequence, flags and length to the AEAD tag. The file driver
streams one record at a time and uses [staged UNIX output](../packages/io/staged-file/README.md)
to publish after the final marker and EOF checks, a successful flush,
sync and close. The existing JBOE format passed its regression.

The [regression suite](../tests/crypto/stream/README.md) passed on
`e2d5ad7`. It exercised empty and multi-record streams, malformed
lengths and flags, truncation, trailing bytes, reordering, cross-stream
splicing, ciphertext tampering, injected write failures and an existing
destination. Libsodium opened JBO output, and JBO opened an independent
libsodium stream. The existing ChaCha20-Poly1305 and XChaCha20-Poly1305
known-answer, round-trip and modified-tag checks passed.
