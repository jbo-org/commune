# Random bytes

Assemble one UNIX libc profile, random/unix.jbo, caller input, then
random/read.jbo. Set randomsize to 0–4096. When randomvalid is true,
randombytes[0..randomused) holds bytes from the OS getentropy interface.
An error leaves randomused zero. There is no fallback PRNG. This adapter
was verified on little-endian Linux with glibc and needs a host libc
with getentropy. It does not use an external crypto provider.
