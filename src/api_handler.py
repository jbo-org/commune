#!/usr/bin/env python3
"""Commune API & Runtime Backend Handler.

Handles /api/status, /api/config, /api/session, /api/tools, /api/tools/exec,
/api/skills, /api/packages, /api/pkg, /api/journal, /api/tickets,
/connect, /reconnect, /revoke.
"""
import json
import os
import re
import sqlite3
import sys
import time
import urllib.request
import urllib.error
import urllib.parse
from pathlib import Path

INSTANCE_DIR = Path(os.environ.get("COMMUNE_INSTANCE_DIR", Path.home() / ".commune/instances/default"))
REPO_ROOT = Path(os.environ.get("COMMUNE_REPO_ROOT", Path(__file__).resolve().parent.parent))
TICKETS_DIR = REPO_ROOT / "tickets"
KEY_FILE = Path.home() / ".keys/deepinfra/commune-01.txt"


def load_json(path: Path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def read_text(path: Path, default=""):
    if not path.exists():
        return default
    return path.read_text(encoding="utf-8")


def get_api_key():
    env_key = os.environ.get("DEEPINFRA_API_KEY", "").strip()
    if env_key:
        return env_key
    if KEY_FILE.exists():
        return KEY_FILE.read_text(encoding="utf-8").strip()
    return ""


def perm_matches(pattern: str, target: str) -> bool:
    if pattern == "*" or pattern == "**":
        return True
    if pattern.endswith(":**"):
        prefix = pattern[:-2]
        return target.startswith(prefix)
    if pattern.endswith(":*"):
        prefix = pattern[:-1]
        return target.startswith(prefix)
    return pattern == target


def resolve_perm(permissions: list, capability: str) -> bool:
    allowed = False
    for rule in permissions:
        if rule.startswith("!"):
            if perm_matches(rule[1:], capability):
                return False
        else:
            if perm_matches(rule, capability):
                allowed = True
    return allowed


def assemble_system_prompt() -> str:
    soul = read_text(INSTANCE_DIR / "SOUL.md").strip()
    instr = read_text(INSTANCE_DIR / "INSTRUCTIONS.md").strip()
    persona = read_text(INSTANCE_DIR / "PERSONA.md").strip()
    scratch = read_text(INSTANCE_DIR / "SCRATCHPAD.md").strip()
    parts = [p for p in [soul, instr, persona, f"# SCRATCHPAD\n{scratch}" if scratch else ""] if p]
    return "\n\n".join(parts)


UI_PLACEHOLDERS = {
    "Writing next message...",
    "Re-running response in current context...",
    "Re-sending from this message...",
}

META_PREFIX_RE = re.compile(
    r"^(?:sure[,!]?\s*)?(?:here(?:\s+is|'s)\s+(?:the\s+)?next\s+message\s*[:\-–—]\s*)+",
    re.IGNORECASE,
)


def clean_provider_text(raw_content: str, raw_reasoning: str) -> tuple:
    thoughts = []
    if raw_reasoning and str(raw_reasoning).strip():
        thoughts.append(str(raw_reasoning).strip())

    text = str(raw_content or "")

    def _collect_think(match):
        inner = (match.group(1) or "").strip()
        if inner and inner not in thoughts:
            thoughts.append(inner)
        return ""

    text = re.sub(r"<(?:think|thinking|reasoning|cot)[^>]*>([\s\S]*?)</(?:think|thinking|reasoning|cot)>", _collect_think, text, flags=re.IGNORECASE)

    # Handle Nemotron responses that emit reasoning before a closing </think> without an opening <think>
    if "</think>" in text.lower():
        idx = text.lower().rfind("</think>")
        pre = text[:idx].strip()
        if pre and pre not in thoughts:
            thoughts.append(pre)
        text = text[idx + len("</think>"):]

    text = text.strip()
    text = META_PREFIX_RE.sub("", text).strip()
    return text, "\n\n---\n\n".join(thoughts)


def is_empty_or_done(text: str) -> bool:
    t = (text or "").strip().lower()
    return (not t) or t in ("done", "done.", "[done]", "<done>", "none")


def build_llm_messages(sys_prompt: str, clean_msgs: list, mode: str, target_content: str = "", target_role: str = "assistant") -> list:
    llm = [{"role": "system", "content": sys_prompt}] if sys_prompt else []

    # Coalesce consecutive identical roles (e.g. when a middle message was deleted)
    turns = []
    for m in clean_msgs[-24:]:
        role = m.get("role", "")
        if role not in ("user", "assistant"):
            continue
        content = str(m.get("content", "") or "").strip()
        if not content or content in UI_PLACEHOLDERS:
            continue
        if turns and turns[-1]["role"] == role:
            turns[-1]["content"] = turns[-1]["content"] + "\n\n" + content
        else:
            turns.append({"role": role, "content": content})

    # If first message was deleted so conversation starts with assistant, anchor with a synthetic user turn
    if turns and turns[0]["role"] == "assistant":
        turns.insert(0, {"role": "user", "content": "Hello."})

    llm.extend(turns)

    if mode == "continue":
        cont_directive = (
            f"Continue the following {target_role} message seamlessly from the exact point where it ends. "
            "Output ONLY the new continuation text to append directly after it (do NOT repeat any existing words, "
            "and do NOT wrap in quotes or add meta-commentary). If the existing text is already a complete sentence "
            "or greeting, proactively add a natural next thought, concrete suggestion, or question checking whether "
            "a task still needs doing or an inquiry was left unanswered.\n\n"
            f"Existing {target_role} text:\n{target_content}"
        )
        if llm and llm[-1]["role"] == "user":
            llm.append({"role": "assistant", "content": "Understood."})
        llm.append({"role": "user", "content": cont_directive})
    else:
        # Ensure the outbound request ends with a user turn so strict chat templates always generate a reply
        has_turns = any(m["role"] in ("user", "assistant") for m in llm)
        if (not has_turns) or llm[-1]["role"] == "assistant":
            llm.append({
                "role": "user",
                "content": (
                    "Respond directly as the assistant in-character (never use meta-commentary like "
                    "'Sure, here is the next message'). You must say something substantive: proactively "
                    "suggest a concrete next step or topic, check whether a task still needs doing, or "
                    "follow up on any inquiry left unanswered."
                ),
            })

    return llm


def call_provider(cfg: dict, messages: list) -> dict:
    agent = cfg.get("agent", {})
    endpoint = agent.get("endpoint", "https://api.deepinfra.com/v1/openai/chat/completions")
    model = agent.get("model", "nvidia/NVIDIA-Nemotron-3.5-Lightning")
    temperature = agent.get("temperature", 0.7)
    max_tokens = agent.get("max_tokens", 1024)

    # Local deterministic mock provider if endpoint starts with mock://
    if endpoint.startswith("mock://"):
        last_user = ""
        for m in reversed(messages):
            if m.get("role") == "user":
                last_user = m.get("content", "")
                break
        return {
            "ok": True,
            "content": f"[mock:{model}] Received: {last_user}",
            "reasoning": "",
            "usage": {"prompt_tokens": 10, "completion_tokens": 12, "total_tokens": 22},
        }

    api_key = get_api_key()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            choices = data.get("choices", [])
            raw_content = ""
            raw_reasoning = ""
            if choices:
                msg = choices[0].get("message", {})
                raw_content = msg.get("content", "") or ""
                raw_reasoning = msg.get("reasoning_content", "") or msg.get("reasoning", "") or ""
            content, reasoning = clean_provider_text(raw_content, raw_reasoning)
            return {
                "ok": True,
                "content": content,
                "reasoning": reasoning,
                "usage": data.get("usage", {}),
            }
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        return {"ok": False, "error": f"Provider HTTP {e.code}: {err_body[:300]}"}
    except Exception as e:
        return {"ok": False, "error": f"Provider error: {str(e)}"}


def handle_request(method: str, raw_path: str, body_str: str) -> tuple:
    parsed = urllib.parse.urlparse(raw_path)
    path = parsed.path
    qs = urllib.parse.parse_qs(parsed.query)
    body = {}
    if body_str.strip():
        try:
            body = json.loads(body_str)
        except Exception:
            return 400, {"ok": False, "error": "Invalid JSON body"}

    if path == "/favicon.ico" and method == "GET":
        svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0f172a"/><text x="16" y="22" font-size="18" text-anchor="middle" fill="#38bdf8" font-family="monospace">C</text></svg>'
        return 200, ("image/svg+xml", svg)

    if path == "/" and method == "GET":
        html = (REPO_ROOT / "web/index.html").read_text(encoding="utf-8")
        return 200, ("text/html; charset=utf-8", html)

    if path == "/app.js" and method == "GET":
        js = (REPO_ROOT / "web/app.js").read_text(encoding="utf-8")
        return 200, ("application/javascript; charset=utf-8", js)

    cfg = load_json(INSTANCE_DIR / "commune.json", {})

    if path == "/api/status":
        agent = cfg.get("agent", {})
        ver = read_text(REPO_ROOT / "VERSION", "0.0.1").strip() or "0.0.1"
        return 200, {
            "ok": True,
            "version": ver,
            "instance": cfg.get("id", INSTANCE_DIR.name),
            "parent": cfg.get("parent", "self"),
            "agent": agent.get("name", "commune-agent"),
            "model": agent.get("model", ""),
            "provider": agent.get("provider", "deepinfra"),
            "provider_ready": bool(get_api_key()) or agent.get("endpoint", "").startswith("mock://"),
            "usable": bool(agent.get("source", "")),
        }

    if path == "/api/config":
        if method == "GET":
            return 200, {
                "ok": True,
                "config": cfg,
                "soul": read_text(INSTANCE_DIR / "SOUL.md"),
                "instructions": read_text(INSTANCE_DIR / "INSTRUCTIONS.md"),
                "persona": read_text(INSTANCE_DIR / "PERSONA.md"),
                "scratchpad": read_text(INSTANCE_DIR / "SCRATCHPAD.md"),
            }
        elif method == "POST":
            if "config" in body and isinstance(body["config"], dict):
                cfg.update(body["config"])
                save_json(INSTANCE_DIR / "commune.json", cfg)
            if "soul" in body:
                (INSTANCE_DIR / "SOUL.md").write_text(str(body["soul"]), encoding="utf-8")
            if "instructions" in body:
                (INSTANCE_DIR / "INSTRUCTIONS.md").write_text(str(body["instructions"]), encoding="utf-8")
            if "persona" in body:
                (INSTANCE_DIR / "PERSONA.md").write_text(str(body["persona"]), encoding="utf-8")
            if "scratchpad" in body:
                (INSTANCE_DIR / "SCRATCHPAD.md").write_text(str(body["scratchpad"]), encoding="utf-8")
            return 200, {"ok": True, "config": cfg}

    if path == "/api/session":
        mem = load_json(INSTANCE_DIR / "memory.json", {"sessions": {}})
        sid = qs.get("session_id", [body.get("session_id", "default")])[0] or "default"
        if method == "GET":
            return 200, {
                "ok": True,
                "session_id": sid,
                "messages": mem.get("sessions", {}).get(sid, []),
            }
        elif method == "POST":
            if body.get("clear_history"):
                mem.setdefault("sessions", {})[sid] = []
                save_json(INSTANCE_DIR / "memory.json", mem)

            mode = str(body.get("mode", "") or "").strip().lower()
            has_client_msgs = isinstance(body.get("messages"), list)
            user_msg = str(body.get("message", body.get("content", "")) or "").strip()

            if not mode and not user_msg and not has_client_msgs:
                # State sync from WebUI ssApi.updateSession()
                return 200, {"ok": True, "session_id": sid, "messages": mem.get("sessions", {}).get(sid, [])}

            if not mode:
                mode = "chat"

            now_ts = int(time.time())
            client_sys_extra = ""
            if has_client_msgs:
                clean_history = []
                for m in body["messages"]:
                    if not isinstance(m, dict):
                        continue
                    r = str(m.get("role", "") or "").strip()
                    c = str(m.get("content", "") or "")
                    if r == "system":
                        if c.strip():
                            client_sys_extra = c.strip()
                        continue
                    if r in ("user", "assistant") and c.strip() and c.strip() not in UI_PLACEHOLDERS:
                        clean_history.append({"role": r, "content": c, "ts": int(m.get("ts", now_ts))})
            else:
                clean_history = list(mem.setdefault("sessions", {}).setdefault(sid, []))
                if user_msg:
                    clean_history.append({"role": "user", "content": user_msg, "ts": now_ts})

            base_sys = assemble_system_prompt()
            sys_prompt = (base_sys + "\n\n" + client_sys_extra).strip() if client_sys_extra else base_sys

            target_content = str(body.get("target_content", "") or "")
            target_role = str(body.get("target_role", "assistant") or "assistant")

            llm_messages = build_llm_messages(sys_prompt, clean_history, mode, target_content, target_role)
            res = call_provider(cfg, llm_messages)

            if (not res.get("ok")) or is_empty_or_done(res.get("content", "")):
                force_note = (
                    "IMPORTANT: You failed to produce a response on the previous attempt (or answered empty/done without content). "
                    "You MUST say something directly to the user right now rather than not answering: "
                    "proactively suggest a concrete next step or helpful idea, check whether a task still needs doing, "
                    "or ask if an inquiry was left unanswered. Output ONLY your direct response with no meta-commentary."
                )
                retry_messages = [dict(m) for m in llm_messages]
                if retry_messages and retry_messages[-1]["role"] == "user":
                    retry_messages[-1]["content"] = retry_messages[-1]["content"] + "\n\n" + force_note
                else:
                    retry_messages.append({"role": "user", "content": force_note})
                res2 = call_provider(cfg, retry_messages)
                if res2.get("ok") or not res.get("ok"):
                    res = res2

            if not res.get("ok"):
                mem.setdefault("sessions", {})[sid] = clean_history
                save_json(INSTANCE_DIR / "memory.json", mem)
                return 502, {"ok": False, "error": res.get("error", "Provider failed")}

            reply = res.get("content", "").strip()
            if mode == "continue" and target_content.strip():
                tc_strip = target_content.strip()
                if reply.startswith(tc_strip):
                    reply = reply[len(tc_strip):].lstrip()

            if is_empty_or_done(reply):
                reply = (
                    "I want to make sure nothing is left unanswered—would you like to continue with our current task, "
                    "review open tickets, or explore a specific next step?"
                )

            if mode == "continue":
                sep = ""
                if target_content and not target_content[-1].isspace() and reply and not reply[0].isspace() and reply[0] not in ".,!?;:)]}":
                    sep = " "
                combined = target_content + sep + reply
                clean_history.append({"role": target_role, "content": combined, "ts": int(time.time())})
                reply = sep + reply
            else:
                clean_history.append({"role": "assistant", "content": reply, "ts": int(time.time())})

            mem.setdefault("sessions", {})[sid] = clean_history
            save_json(INSTANCE_DIR / "memory.json", mem)
            return 200, {
                "ok": True,
                "session_id": sid,
                "reply": reply,
                "reasoning": res.get("reasoning", ""),
                "usage": res.get("usage", {}),
                "messages": clean_history,
            }

    if path == "/api/tools":
        tools = [
            {"name": "fs.read", "description": "Read an authorized file"},
            {"name": "fs.list", "description": "List an authorized directory"},
            {"name": "scratchpad.read", "description": "Read local scratchpad"},
            {"name": "scratchpad.propose", "description": "Propose scratchpad update"},
            {"name": "tickets.list", "description": "List Markdown tickets"},
            {"name": "tickets.read", "description": "Read a Markdown ticket"},
            {"name": "commune.status", "description": "Get organizational status"},
        ]
        return 200, {"ok": True, "tools": tools}

    if path == "/api/tools/exec" and method == "POST":
        tool_name = body.get("tool", "")
        args = body.get("args", {})
        target = args.get("path", args.get("id", "*"))
        perms = cfg.get("agent", {}).get("permissions", [])
        if not resolve_perm(perms, f"{tool_name}:{target}"):
            return 403, {"ok": False, "error": f"Permission denied for {tool_name}:{target}"}

        if tool_name == "fs.read":
            p = Path(args.get("path", ""))
            if not p.exists() or not p.is_file():
                return 404, {"ok": False, "error": "File not found"}
            return 200, {"ok": True, "content": p.read_text(encoding="utf-8", errors="replace")}
        if tool_name == "fs.list":
            p = Path(args.get("path", "."))
            if not p.exists() or not p.is_dir():
                return 404, {"ok": False, "error": "Directory not found"}
            return 200, {"ok": True, "entries": sorted([e.name for e in p.iterdir()])}
        if tool_name == "scratchpad.read":
            return 200, {"ok": True, "content": read_text(INSTANCE_DIR / "SCRATCHPAD.md")}
        if tool_name == "tickets.list":
            files = sorted([f.name for f in TICKETS_DIR.glob("*.md")]) if TICKETS_DIR.exists() else []
            return 200, {"ok": True, "tickets": files}
        if tool_name == "tickets.read":
            tf = TICKETS_DIR / Path(args.get("id", "")).name
            if not tf.exists():
                return 404, {"ok": False, "error": "Ticket not found"}
            return 200, {"ok": True, "content": tf.read_text(encoding="utf-8")}
        if tool_name == "commune.status":
            return 200, {"ok": True, "instance": cfg.get("id"), "parent": cfg.get("parent")}
        return 400, {"ok": False, "error": f"Unsupported tool: {tool_name}"}

    if path == "/api/tickets":
        if method == "GET":
            tid = qs.get("id", [""])[0]
            if tid:
                tf = TICKETS_DIR / Path(tid).name
                if not tf.exists():
                    return 404, {"ok": False, "error": "Ticket not found"}
                return 200, {"ok": True, "filename": tf.name, "content": tf.read_text(encoding="utf-8")}
            items = []
            if TICKETS_DIR.exists():
                for tf in sorted(TICKETS_DIR.glob("*.md")):
                    txt = tf.read_text(encoding="utf-8", errors="replace")
                    title = tf.name
                    status_val = "COMPLETE" if ".complete." in tf.name else "OPEN"
                    for line in txt.splitlines()[:15]:
                        if line.startswith("# "):
                            title = line[2:].strip()
                        elif line.startswith("**Status:**"):
                            status_val = line.split("**Status:**", 1)[1].strip()
                    items.append({"filename": tf.name, "title": title, "status": status_val})
            return 200, {"ok": True, "tickets": items}
        if method == "POST":
            name = body.get("filename", "")
            content = body.get("content", "")
            if not name or not content:
                return 400, {"ok": False, "error": "filename and content required"}
            TICKETS_DIR.mkdir(parents=True, exist_ok=True)
            (TICKETS_DIR / Path(name).name).write_text(content, encoding="utf-8")
            return 200, {"ok": True, "filename": Path(name).name}

    if path == "/api/rag/export" and method == "GET":
        fmt = qs.get("format", ["json"])[0]
        mode = qs.get("mode", ["embedded"])[0]
        rag_json_path = INSTANCE_DIR / "data/rag_store.json"
        store = load_json(rag_json_path, {"collections": [], "documents": [], "chunks": []})
        if mode == "raw":
            store = {
                "collections": store.get("collections", []),
                "documents": store.get("documents", []),
                "chunks": [{k: v for k, v in c.items() if k != "embedding"} for c in store.get("chunks", [])],
            }
        if fmt == "sqlite":
            db_path = INSTANCE_DIR / "rag.sqlite"
            conn = sqlite3.connect(str(db_path))
            conn.execute("CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, name TEXT)")
            conn.execute("CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, collection_id TEXT, content TEXT)")
            conn.execute("CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, doc_id TEXT, text TEXT, embedding TEXT)")
            conn.execute("DELETE FROM collections")
            conn.execute("DELETE FROM documents")
            conn.execute("DELETE FROM chunks")
            for c in store.get("collections", []):
                conn.execute("INSERT INTO collections VALUES (?, ?)", (c.get("id", ""), c.get("name", "")))
            for d in store.get("documents", []):
                conn.execute("INSERT INTO documents VALUES (?, ?, ?)", (d.get("id", ""), d.get("collection_id", ""), d.get("content", "")))
            for ch in store.get("chunks", []):
                emb = json.dumps(ch.get("embedding")) if mode == "embedded" and "embedding" in ch else ""
                conn.execute("INSERT INTO chunks VALUES (?, ?, ?, ?)", (ch.get("id", ""), ch.get("doc_id", ""), ch.get("text", ""), emb))
            conn.commit()
            conn.close()
            return 200, {"ok": True, "format": "sqlite", "mode": mode, "path": str(db_path)}
        return 200, {"ok": True, "format": "json", "mode": mode, "data": store}

    if path == "/api/rag/import" and method == "POST":
        fmt = body.get("format", "json")
        mode = body.get("mode", "embedded")
        rag_json_path = INSTANCE_DIR / "data/rag_store.json"
        if fmt == "sqlite":
            db_path = Path(body.get("path", str(INSTANCE_DIR / "rag.sqlite")))
            if not db_path.exists():
                return 404, {"ok": False, "error": "SQLite file not found"}
            conn = sqlite3.connect(str(db_path))
            cols = [{"id": r[0], "name": r[1]} for r in conn.execute("SELECT id, name FROM collections")]
            docs = [{"id": r[0], "collection_id": r[1], "content": r[2]} for r in conn.execute("SELECT id, collection_id, content FROM documents")]
            chunks = []
            for r in conn.execute("SELECT id, doc_id, text, embedding FROM chunks"):
                ch = {"id": r[0], "doc_id": r[1], "text": r[2]}
                if mode == "embedded" and r[3]:
                    ch["embedding"] = json.loads(r[3])
                chunks.append(ch)
            conn.close()
            store = {"collections": cols, "documents": docs, "chunks": chunks}
            save_json(rag_json_path, store)
            return 200, {"ok": True, "format": "sqlite", "mode": mode, "counts": {"collections": len(cols), "documents": len(docs), "chunks": len(chunks)}}
        data = body.get("data", {})
        if not isinstance(data, dict):
            return 400, {"ok": False, "error": "data object required"}
        if mode == "raw":
            data["chunks"] = [{k: v for k, v in c.items() if k != "embedding"} for c in data.get("chunks", [])]
        save_json(rag_json_path, data)
        return 200, {"ok": True, "format": "json", "mode": mode}

    if path in ("/api/skills", "/api/packages", "/api/journal"):
        return 200, {"ok": True, "items": []}

    if path in ("/connect", "/reconnect", "/revoke") and method == "POST":
        hier_file = INSTANCE_DIR / "data/hierarchy.json"
        hier = load_json(hier_file, {"members": {}, "revoked": []})
        node_id = body.get("node_id", "")
        if not node_id:
            return 400, {"ok": False, "error": "node_id required"}
        if path == "/connect":
            if node_id in hier.get("revoked", []):
                return 403, {"ok": False, "error": "Node is revoked"}
            hier["members"][node_id] = {"depth": body.get("depth", 1), "ts": int(time.time())}
            save_json(hier_file, hier)
            return 200, {"ok": True, "hierarchy": hier}
        if path == "/reconnect":
            if node_id in hier.get("revoked", []):
                return 403, {"ok": False, "error": "Revoked node cannot reconnect"}
            return 200, {"ok": True, "hierarchy": hier}
        if path == "/revoke":
            hier.setdefault("revoked", []).append(node_id)
            hier.get("members", {}).pop(node_id, None)
            save_json(hier_file, hier)
            return 200, {"ok": True, "hierarchy": hier}

    return 404, {"ok": False, "error": f"Unknown endpoint: {path}"}


def main():
    if len(sys.argv) < 4:
        sys.exit(1)
    method = sys.argv[1]
    raw_path = sys.argv[2]
    req_body_file = sys.argv[3]
    resp_file = sys.argv[4]

    body_str = ""
    if os.path.exists(req_body_file):
        body_str = Path(req_body_file).read_text(encoding="utf-8", errors="replace")

    status, data = handle_request(method, raw_path, body_str)
    reason = {200: "OK", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 502: "Bad Gateway"}.get(status, "OK")
    if isinstance(data, tuple) and len(data) == 2 and isinstance(data[0], str):
        ctype, payload = data
    else:
        ctype = "application/json"
        payload = json.dumps(data)
    http_resp = (
        f"HTTP/1.1 {status} {reason}\r\n"
        f"Content-Type: {ctype}\r\n"
        f"Cache-Control: no-store\r\n"
        f"Content-Length: {len(payload.encode('utf-8'))}\r\n"
        f"Connection: close\r\n\r\n"
        f"{payload}"
    )
    Path(resp_file).write_text(http_resp, encoding="utf-8")


if __name__ == "__main__":
    main()
