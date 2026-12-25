# Public-key crypto

Add pure JBO X25519 key agreement and Ed25519 signing and verification as initial targets. Define key representations and validation, use the random package for key generation, and verify against published vectors and independent implementations. Track any additional algorithms and key interchange formats separately. Require the defensive side-channel review before recommending secret-key operations for deployment.

## Implementation

[X25519](../packages/crypto/x25519/README.md) derives public keys and
shared secrets. [Ed25519](../packages/crypto/ed25519/README.md)
generates keys, signs byte messages up to 4032 bytes and verifies
detached signatures. Both use shared JBO field arithmetic and
generate private keys via the random package.

[Interoperability fixtures](../tests/crypto/public-key/README.md) cover
published RFC vectors, an independent Python implementation, malformed
input and generation. Secret-key deployment remains gated on the
[defensive side-channel review](crypto-side-channel-review.md).

Verified on compiler revision `e2d5ad7`. Both RFC fixtures and the
independent Python vectors matched. Valid Ed25519 verification passed
and a modified message, malformed length, out-of-range scalar and
noncanonical public key were rejected. X25519 accepted the alternate
coordinate encoding and rejected an all-zero result and a short peer
key. Both generators passed with OS entropy and rejected simulated
entropy failure. The interpreted suite takes several minutes.
