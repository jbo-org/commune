# communed

`communed` is a supervised JBO process. It serves `GET /health` at
`http://127.0.0.1:8787/health`, logs startup and shutdown, and exits cleanly
on TERM or INT. This first endpoint reports process health. Collaboration
operations and authentication are still to come.

## Run locally

Use [jbocc](https://github.com/jbo-org/compiler/tree/2881f7b066895dbfd2fb66af9af0043e74fc6372)
with libffi enabled. Use direct evaluation because the FFI calls execute
during evaluation. Building a native output could block during compilation.
The following commands assume a compiler checkout in .toolchain and Linux
with glibc. Confirm CMake reports that it found libffi.

    cmake -S .toolchain -B .build
    cmake --build .build --target jbocc
    cat $(cat communed.sources) > .build/communed.jbo
    .build/jbocc --run .build/communed.jbo

After "communed started", verify the response from another terminal.

    curl -i http://127.0.0.1:8787/health

Expect HTTP 200 and `{"status":200}`. Press Ctrl-C in the daemon terminal
to see "communed stopped" and exit status 0. The default listener runs
one connection at a time and remains local. See the [network tests](tests/network/README.md)
for the JBO client, HTTPS variant and serialization checks.

## Service management

On systemd hosts, install jbocc at /usr/local/bin/jbocc and the assembled
file at /usr/local/share/commune/communed.jbo. Keep both root-owned and
readable by the dynamic service user. Install deploy/communed.service in
/etc/systemd/system. Run these administrative commands as appropriate.

    systemctl daemon-reload
    systemctl enable --now communed
    systemctl status communed
    journalctl -u communed -f
    systemctl restart communed
    systemctl stop communed
    systemctl start communed

Type=simple tracks process creation. The startup log confirms the listener is bound.
The supervisor handles restart after failure, log retention and process
tracking. For other UNIX service managers, configure the same foreground
command under an unprivileged account, capture stdout and stderr, and send
TERM to the tracked process on stop. Systems using service(8) need a
platform-specific service definition. No init scripts are included.

See [networking and serialization](packages/NETWORK.md) for the backport APIs.
See [package notes](packages/README.md) for host selection and limitations.
