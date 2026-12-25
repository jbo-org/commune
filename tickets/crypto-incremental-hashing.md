# Incremental hashing

Status: in progress.

Implement pure JBO initialization, chunk updates and finalization with bounded working memory. Start with SHA-224 and SHA-256, then cover the remaining pure JBO hash families and incremental SHAKE output. Preserve existing one-shot entry points. Document context ownership, length limits, invalid operations and reset behavior.

Verify against independent implementations for empty inputs, block and padding boundaries, varied chunk splits, and messages beyond the one-shot buffer. Record results and remaining work here before starting another ticket.

SHA-224 and SHA-256 now share a compressor between one-shot and incremental
operations. Python hashlib matched eight incremental cases, including empty
input, both sides of the padding boundary and a message longer than 8192
bytes. A JBO fixture covers the two-chunk entry point. Continue with SHA-1,
SHA-512 variants, MD5, Keccak/SHAKE and BLAKE2, then document and verify
their respective boundary behavior.
