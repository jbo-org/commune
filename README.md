# Commune (`commune` / `communed`) — v0.0.1

Commune is a JBO-based agent orchestration daemon and WebUI.

## Prerequisites

- `../compiler/build/jbocc` (latest JBO compiler with libffi)
- `python3` (for `src/api_handler.py`)
- DeepInfra API key at `~/.keys/deepinfra/commune-01.txt` (or `DEEPINFRA_API_KEY` env var) for live inference, or `mock://local` for deterministic testing.

## Quick Start

Create and start a Commune instance:

```bash
./bin/commune --new my-instance
```

Open the WebUI at:

```
http://127.0.0.1:8787/
```

Check status, list, stop, or restart:

```bash
./bin/commune list
./bin/commune status my-instance
./bin/commune restart my-instance
./bin/commune stop my-instance
```

Instance workspaces are stored under `~/.commune/instances/<id-slug>/` (`commune.json`, `SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `memory.json`, `SCRATCHPAD.md`, `data/`).

## Running Tests

Run the automated end-to-end integration test:

```bash
./tests/e2e_test.sh
```

Run the JBO unit test suites in `tests/commune/`:

```bash
for f in tests/commune/*.jbo; do
  cat $(cat commune.sources) "$f" > /tmp/run_test.jbo
  ../compiler/build/jbocc --run /tmp/run_test.jbo
done
```
