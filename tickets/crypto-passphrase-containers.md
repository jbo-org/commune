# Passphrase containers

Define a versioned container that stores salt and bounded scrypt parameters and authenticates the header. Generate salt and nonces through the random package. Specify passphrase encoding, test interoperability and reject malformed parameters before expensive computation. Depends on the scrypt ticket. The 128-iteration PBKDF2 interface is for compatibility testing only.
