# JBO standard library candidates

Assemble in the order below. girzu names functions within one source unit.
FFI declarations and top-level variables remain global. Include each file
once and reserve the names it binds.

## unix

Choose one JBO host profile. Each loads libc and sets blockmode to the
host's SIG_BLOCK constant. Linux glibc is tested. Darwin and FreeBSD are
untested profiles. Before adding a new host verify the shared library name,
SIG_BLOCK, SIGINT (2), SIGTERM (15), a four-byte int and a sigset_t no
larger than the 128 bytes allocated by signals. These are ABI assumptions.
A future compiler binding should derive them from system headers.

## io/log.jbo

Requires unix. Calling `.io .line("message")` writes a newline through
puts and flushes all open output streams with fflush(NULL) so redirected
logs appear promptly. Returns the flush status. The caller currently treats
logging as best effort. The global written holds the puts result.

## signals/wait.jbo

Requires unix and io. Inclusion installs the calling thread's signal mask
and allocates mask and received. Setup errors log and exit with status 1.
Use in a single-threaded process before starting workers. Call
`.signals .wait()` exactly once. It consumes a pending INT or TERM,
releases both buffers and returns the sigwait error code (zero on success).
The mask stays blocked through process exit. This is a process-lifetime
helper. General library use will require restoring the previous mask and
returning setup errors to the caller. The compiler currently limits control
flow inside function bodies, so setup checks run at top level.

## Pure JBO codecs

These packages use no foreign calls. Assemble one row at a time in the
order shown, starting with `bytes/buffers.jbo`. Paths below are relative
to packages. All files have the .jbo extension.

| Format | Setup after buffers | Operation | Supported value |
|---|---|---|---|
| Base64 | base64/alphabet | base64/codec | Standard padded alphabet, strict decoding including zero pad bits, no whitespace |
| JSON | bytes/rules, json/string | bytes/transform | Double-quoted string, short escapes and lowercase Unicode escapes for remaining ASCII controls |
| YAML | bytes/rules, yaml/string | bytes/transform | Double-quoted scalar with hex escapes for ASCII controls and DEL |
| CSS | bytes/rules, css/string | bytes/transform | Double-quoted string with space-terminated hex escapes, rejects NUL |
| HTML | bytes/rules, bytes/entities, html/text | bytes/transform | Text and quoted attribute escaping, numeric apostrophe, rejects NUL |
| XML | bytes/rules, bytes/entities, xml/text | bytes/transform | Five predefined entities and XML 1.0 ASCII control checks |
| CSV field | bytes/rules, csv/field | bytes/transform | Always quoted, embedded quotes doubled |
| CSV record | csv/columns | csv/record | Parse one comma-separated record, including bare, empty and multiline quoted fields |

After setup, write input bytes into `source` starting at zero and set
`size` to the byte count. Alternatively declare a .lerfu named textinput
and append bytes/load.jbo to copy its literal bytes. Set `decode` to 0
for encoding or 1 for decoding, then append the operation. Only consume
`output[0..used)` when `valid` is true. Invalid input or overflow resets
used to zero. Both buffers hold 4096 bytes, so Base64 encoding accepts
at most 3072 bytes. Reuse the operation with new input after setup.
Scratch variables are global. Keep callers' persistent state separate.

CSV record parsing ignores decode. Supply the record without its outer
line ending. The parser concatenates decoded field bodies in output.
Field i starts at zero for the first field or ends[i-1] otherwise and
stops just before ends[i]. Empty input gives one empty field. At most
4096 fields are supported.

The text decoders recognize the spellings emitted by their encoders,
plus escaped slash in JSON. They do not accept every equivalent escape.
Supply valid text for the target format. Non-ASCII bytes pass through
without Unicode validation. These are building blocks for document
parsers. HTML escaping does not sanitize URLs, CSS or script content.

### Reproducing the tests

From the repository root, concatenate each line's files into one source
unit as shown. Each test prints true on success. For other table rows,
substitute their setup, fixture and operation at every occurrence.
The fixture names are base64, json, yaml, css, html, xml and csv.

    cat packages/bytes/buffers.jbo packages/bytes/rules.jbo packages/json/string.jbo \
        tests/codecs/json.jbo packages/bytes/transform.jbo \
        tests/codecs/check.jbo packages/bytes/transform.jbo \
        tests/codecs/roundtrip.jbo packages/bytes/transform.jbo \
        tests/codecs/result.jbo > .build/test-json.jbo
    .build/jbocc --run .build/test-json.jbo

    cat packages/bytes/buffers.jbo packages/csv/columns.jbo \
        tests/codecs/record.jbo packages/csv/record.jbo \
        tests/codecs/fields.jbo packages/csv/record.jbo \
        tests/codecs/result.jbo > .build/record.jbo
    .build/jbocc --run .build/record.jbo

## Networking, TLS and records

See [networking and serialization](NETWORK.md) for the socket, HTTP,
OpenSSL, JSON and binary packages. The daemon's assembly order is in
[communed.sources](../communed.sources).

## Pickle and SQL records

Both operations reuse `serialization/schema.jbo` and its explicit ordered
`u32` field mapping. Set `decode` to 0 to write bytes into `wire`, or set
it to 1 and supply `wire` and `length` to read. Check `valid` before
using the result. A rejected record leaves `values` unchanged.

- `serialization/pickle/record.jbo` writes and reads protocol 2 tuples
  of up to 32 unsigned 32-bit integers. It accepts Python's short tuple
  opcodes and optional initial memo entry. The decoder only handles the
  supported data opcodes. Objects, references, executable opcodes and
  other pickle protocols are outside this format subset.
- `serialization/sql/row.jbo` writes and parses compact SQL integer row
  literals such as `(4294967295,0)`. SQLite accepts these in a VALUES
  clause. Decoding requires the same field count, canonical decimal
  integers and exact punctuation. This codec handles row values.
  Native SQLite database access needs pointer out-parameter support
  in the current JBO FFI for SQLite connection and statement handles.
- `io/record-file.jbo` reads or writes up to 4096 bytes in binary mode
  using libc. Include a UNIX host profile and supply a trusted
  `filename`. Read before decoding, or write only after a valid encode.
  Writing replaces the file and can leave a partial file on I/O failure.

### Direct SQLite table scans

`serialization/sqlite/table.jbo` reads SQLite table B-tree leaf and
interior pages directly from the bytes in `wire`. It uses JBO arithmetic
and arrays. Assemble a UNIX host profile and serialization/schema.jbo,
set filename and decode = 1, and append io/record-file.jbo. On successful
read set root to the table's root page and append the scan operation.
SQLite can report the root page with
`SELECT rootpage FROM sqlite_schema WHERE name = 'records'`.

The reader accepts stable, rollback-journal snapshots up to 4096 bytes
with 512, 1024, 2048 or 4096-byte pages and no reserved page bytes. It
supports ordinary rowid tables with inline unsigned 32-bit integer
columns. Use ordinary INTEGER columns if the values must be present in
the record. An INTEGER PRIMARY KEY alias is stored separately as the
rowid and currently falls outside the supported record layout. WAL mode,
overflow payloads, NULL and noninteger serial types are outside this subset.

Check valid before using rows, cells, columns or rowends. The column
values are concatenated in rowid order. Row i ends just before
rowends[i] and starts at zero or rowends[i-1]. On rejection rows and
cells are zero. The operation declares its arrays once per source unit.

See [crypto](crypto/README.md) for SHA and SHAKE digests.

See [random](random/README.md) for OS-backed entropy and
[crypto](crypto/README.md) for digests, key derivation, tokens and
authenticated encrypted records.
