# TICKET-0010 — Live DeepInfra HTTP/TLS Client

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-0007, TICKET-0009

## Objective

Hook `packages/commune/provider_deepinfra.jbo` into the JBO HTTP/TLS client to send OpenAI-compatible inference requests using the API key at `~/.keys/deepinfra/commune-01.txt` (never logging credentials), defaulting to `nvidia/NVIDIA-Nemotron-3.5-Lightning`.
---
