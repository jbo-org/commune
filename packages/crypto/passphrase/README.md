# Passphrase containers

This package composes bounded scrypt key derivation with XChaCha20-Poly1305.

Assembly:

```sh
cat $(cat packages/crypto/passphrase/setup.sources) caller.jbo \
    $(cat packages/crypto/passphrase/seal.sources) \
    caller-open.jbo $(cat packages/crypto/passphrase/open.sources) > container.jbo
```

The version 1 container layout is:

- ASCII `JBPC`
- version byte 1
- 32-bit big-endian scrypt `N`, `r`, and `p`
- 32-byte random salt
- 24-byte random nonce
- 16-bit big-endian plaintext length
- ciphertext
- 16-byte Poly1305 tag

The complete 75-byte header is authenticated as associated data. Seal
inputs are `passphrase`, `passphrasepasswordsize`, `passphraseplain`,
`passphrasesize`, `scryptN`, `scryptR`, and `scryptP`. Output is
`passphrasewire` and `passphrasewirelength` when `passphrasevalid` and
the AEAD operation succeed. Open inputs are `passphrase`,
`passphrasepasswordsize`, `passphrasewire`, and `passphrasewirelength`.
The plaintext is in `passphraseplain` only when `passphrasevalid` and
the authentication operation succeed.

Plaintext is capped at 4005 bytes. This is a raw JBO container, not a
filesystem format. Callers encode passphrases and persist or transmit
the wire bytes themselves.
