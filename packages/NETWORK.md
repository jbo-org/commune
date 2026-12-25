# Networking and serialization packages

The source lists are ordered text manifests. Each line names a JBO file
relative to the repository root. Concatenate in order and evaluate with
jbocc --run. Current jbocc evaluates loops and FFI during compilation,
so these packages compose through a shared source unit. Function names
use girzu where possible. Top-level variables, native declarations and
scratch buffers are shared. Use a separate unit per program and include
each declaration once. The server loop spans multiple files so an
application can supply its route logic inside it.

## Host and memory conventions

The tested ABI is little-endian Linux x86-64 with glibc and libffi.
Darwin and FreeBSD constants are provisional. Test them on the target
before deployment. The TLS and HTTP client examples use Linux socket
timeout constants and OpenSSL 3 sonames. The plain daemon needs only libc
through libffi. No package here adds native source or changes the compiler.

- Select one unix profile first. The profile defines socket options,
  send flags, and the first two bytes of both native address layouts.
- Native buffers come from ffi_alloc and must be released with ffi_free.
  io/buffer.jbo reads the low byte of an unaligned 32-bit word. Allocate
  three extra bytes after the last logical byte. Native writes of one
  byte also clear the next three bytes, so build buffers left to right.
  Only copy trusted, size-checked local strings with strcpy.
- signals/pending.jbo adds `.signals .pending(set)` after signals/wait.jbo.
  Pass a 128-byte scratch set. The server checks it between polls, then
  consumes the blocked shutdown signal in src/shutdown.jbo.

## net and socket

| File | Use |
|---|---|
| net/ipv4.jbo | Allocate 16 zeroed bytes. Call `.net .endpoint(address, inet_addr("127.0.0.1"), 8787)` to populate sockaddr_in and return its size. Supply a validated network-order IPv4 value and integer host-order port in 0–65535. Port zero selects an ephemeral port on bind. |
| net/resolve.jbo | `BIO_get_host_ip(hostname, scratch)` returns 1 on success and stores four IPv4 bytes. This legacy OpenSSL resolver is synchronous and requires the symbol in libcrypto.so.3. DNS lookup can outlast socket timeouts. |
| net/local.jbo | Supply a .lerfu pathname of 1–103 bytes. Check valid before using localaddr and locallen. Free localaddr. The binder owns filesystem cleanup after a successful bind. |
| socket/posix.jbo | `.socket .tcp()`, `.socket .udp()` and `.socket .local()` return descriptors or -1. Bind/listen/accept, connect, socketpair, getsockname, setsockopt, send/recv and sendto/recvfrom expose native return values. Close each owned descriptor, including accepted peers. |
| socket/raw.jbo | Optional `.socket .raw(protocol)` opens AF_INET/SOCK_RAW for the supplied IP protocol. It uses native OS header and permission rules. Use socket/posix for I/O and close. No custom packet builder is included. |

For readiness call `.socket .readable(watch, fd, milliseconds)` with an
eight-byte pollfd buffer. Positive results include hangup and error events.
Check the following I/O result. A zero return is a timeout. Socket calls
can fail or transfer fewer bytes than requested.

Raw sockets typically require special privileges. The daemon excludes
socket/raw.jbo. Its systemd unit drops all capabilities. Keep raw access
out of the service. The separate smoke test only opens and closes an IPv4
socket and reports availability. There is no IPv6 support yet.

## HTTP and TLS

[communed.sources](../communed.sources) is the plain server template.
src/communed.jbo prepares the address and response schema. The serializer
produces the body once before listening. server/loop.jbo binds, polls and
accepts. receive.jbo collects a bounded header, server/request.jbo validates
it, and src/routes.jbo sets matched. server/respond.jbo selects the response.
send.jbo handles partial writes. server/stop.jbo closes peers and frees
listener resources. See [the HTTPS assembly](../tests/network/https.sources)
for the TLS setup, per-peer handshake and teardown slots.

The server handles one request per connection, one peer at a time. It
accepts a narrow HTTP/1.1 GET subset with one nonempty Host, ASCII header
names made of letters, digits and hyphens, and no body framing. It rejects
Content-Length (even zero), Transfer-Encoding and extra buffered bytes.
Headers are limited to 4096 bytes, with a 500 ms idle poll and a two-second
wall-clock deadline checked between reads. A successful response contains
compact JSON delimited by connection close. Other responses use 400, 404
or 405. Keep this development listener on loopback. It has no authentication,
concurrency, request bodies, chunked transfer or persistent connections.

[The client assembly](../tests/network/client.sources) shows the input
contract. Set hostname, port, secure (0 or 1) and a trusted complete GET
request with matching Host and Connection: close. The caller supplies
the request line and headers as one local literal. Do not interpolate
untrusted text. The client checks short writes and reads through EOF.
On valid, status is the HTTP code and message[headerend..total) holds
the response body. Combined headers and body are limited to 4096 bytes.
The client checks a supplied Content-Length, rejects transfer coding and
does not follow redirects. Both client modes currently load OpenSSL 3.

TLS uses the host OpenSSL library. The client requests peer verification,
loads default trust roots and sets DNS hostname verification and SNI.
Use a DNS name for TLS. Failed verification prevents the request.
The server loads a PEM certificate chain and matching private key and
does not request client certificates. Neither side implements mutual TLS.
The Linux examples block SIGPIPE for the process lifetime. Use them in a
dedicated process. Blocking socket timeouts bound individual I/O calls,
not total handshake duration.

## Explicit struct serialization

Include serialization/schema.jbo once. Map 1–32 unsigned 32-bit struct
fields into values in schema order and set fields. For JSON, assign keys
a comma-separated .lerfu of unique ASCII identifiers, at most 127 bytes
in total. The caller owns key uniqueness. For example, this maps two
fields from an existing instance.

```jbo
keys = "id,count".
fields = 2.
values[0] = event.id.
values[1] = event.count.
decode = 0.
```

Append serialization/json/record.jbo or serialization/binary/record.jbo.
On valid, read wire[0..length). For decoding, fill wire, set length and
decode = 1, then append the operation. Only copy values to the destination
when valid. Invalid records reset length to zero and leave values unchanged.

JSON uses an exact compact representation with keys in schema order.
Numbers are unsigned decimal integers without leading zeroes. Binary
uses four bytes per value, most significant byte first, without a header.
Both sides must agree on field order, count and types. These codecs
require explicit adapters. Strings, nested structs, arbitrary JSON input,
schema discovery and version negotiation remain future work.
