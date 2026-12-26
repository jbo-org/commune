#!/usr/bin/env python3
"""Commune HTTP API & Agent Runtime Dispatcher.

Invoked per request by communed (src/commune_http.jbo).
"""
import hmac
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from email.parser import BytesHeaderParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from commune_core import (
    EMBED_DIM,
    append_audit,
    canonicalize_target,
    compute_args_hash,
    create_pending_approval,
    decide_scratchpad_proposal,
    deterministic_embed,
    evaluate_permission,
    fetch_ancestor_scratchpads,
    get_scratchpad_state,
    ingest_rag_document,
    load_json,
    load_rag_store,
    parse_ticket_markdown,
    propose_scratchpad_change,
    read_text,
    save_json,
    search_rag,
    tool_requires_approval,
    update_scratchpad,
    upsert_header_field,
    validate_permission_rules,
)

from commune_library import (
    FILE_COLLECTION_ID,
    FILE_COLLECTION_NAME,
    ROLE_FILES,
    SHARED_COLLECTION_ID,
    SHARED_COLLECTION_NAME,
    agent_setups,
    config_with_current_prompt,
    current_documents,
    markdown_library,
    shared_workspace,
    sync_workspace_rag,
    workspace_entries,
    write_current_document,
)
from commune_address import address_prefix, agent_handle, resolve_address, user_prefix, valid_route
from commune_peer import NODE_ID, normalize_endpoint, refresh_members, request_node

INSTANCE_DIR = Path(os.environ.get("COMMUNE_INSTANCE_DIR", Path.home() / ".commune/instances/default"))
INSTANCES_ROOT = Path(os.environ.get("COMMUNE_INSTANCES_DIR", INSTANCE_DIR.parent))
REPO_ROOT = Path(os.environ.get("COMMUNE_REPO_ROOT", Path(__file__).resolve().parent.parent))
ADMIN_TOKEN = os.environ.get("COMMUNE_ADMIN_TOKEN", "")
PEER_TOKEN = os.environ.get("COMMUNE_PEER_TOKEN", "")
TICKETS_DIR = REPO_ROOT / "tickets"
KEY_FILE = Path.home() / ".keys/deepinfra/commune-01.txt"

UNSUPPORTED_CONFIG_FIELDS = [
    "server.tls_cert (local communed binds loopback HTTP; outbound provider uses HTTPS)",
    "agent.streaming_sse (communed uses bounded single-request HTTP connections with client-side smooth delta rendering)",
]

UI_PLACEHOLDERS = {
    "Writing next message...",
    "Re-running response in current context...",
    "Re-sending from this message...",
}

META_PREFIX_RE = re.compile(
    r"^(?:sure[,!]?\s*)?(?:here(?:\s+is|'s)\s+(?:the\s+)?next\s+message\s*[:\-–—]\s*)+",
    re.IGNORECASE,
)

TOOL_REGISTRY = [
    {
        "name": "fs.read",
        "description": "Read the text contents of an authorized file path.",
        "parameters": {
            "type": "object",
            "properties": {"path": {"type": "string", "description": "File path to read"}},
            "required": ["path"],
        },
    },
    {
        "name": "fs.list",
        "description": "List entries inside an authorized directory path.",
        "parameters": {
            "type": "object",
            "properties": {"path": {"type": "string", "description": "Directory path to list (default '.')"}},
        },
    },
    {
        "name": "scratchpad.read",
        "description": "Read the local instance scratchpad or ancestor scratchpads.",
        "parameters": {
            "type": "object",
            "properties": {"scope": {"type": "string", "enum": ["local", "ancestors", "all"]}},
        },
    },
    {
        "name": "scratchpad.propose",
        "description": "Submit a scratchpad modification request (local or parent ancestor).",
        "parameters": {
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "Proposed full Markdown content"},
                "reason": {"type": "string", "description": "Reason for modification"},
                "target": {"type": "string", "enum": ["local", "parent"]},
            },
            "required": ["content"],
        },
    },
    {
        "name": "tickets.list",
        "description": "List Markdown tickets in the Commune ticket board, optionally filtered by status or priority.",
        "parameters": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "description": "Optional status filter (OPEN, IN_PROGRESS, BLOCKED, COMPLETE)"},
                "priority": {"type": "string", "description": "Optional priority filter"},
            },
        },
    },
    {
        "name": "tickets.read",
        "description": "Read the complete Markdown contents of a specific ticket by filename or ID.",
        "parameters": {
            "type": "object",
            "properties": {"id": {"type": "string", "description": "Ticket filename or ID (e.g. '0016' or '0001-bootstrap-commune.complete.md')"}},
            "required": ["id"],
        },
    },
    {
        "name": "tickets.create",
        "description": "Create a new Markdown ticket on the Commune ticket board.",
        "parameters": {
            "type": "object",
            "properties": {
                "filename": {"type": "string", "description": "Markdown filename (e.g. '0018-my-task.md')"},
                "title": {"type": "string", "description": "Ticket title"},
                "priority": {"type": "string", "description": "CRITICAL, HIGH, MEDIUM, or LOW"},
                "body": {"type": "string", "description": "Ticket objective and acceptance criteria"},
            },
            "required": ["title", "body"],
        },
    },
    {
        "name": "commune.message",
        "description": "Send a message to a node or write to the human with user, or user@chat-id, on the first line.",
        "parameters": {
            "type": "object",
            "properties": {
                "recipient": {"type": "string", "description": "Target instance node ID"},
                "message": {"type": "string", "description": "Message text to deliver"},
            },
            "required": ["message"],
        },
    },
    {
        "name": "commune.status",
        "description": "Retrieve current Commune instance and organizational hierarchy status.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "rag.search",
        "description": "Search the instance RAG knowledge store using hybrid semantic + lexical retrieval.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search query"},
                "top_k": {"type": "integer", "description": "Maximum chunks to return (default 4)"},
            },
            "required": ["query"],
        },
    },
]


def get_api_key() -> str:
    env_key = os.environ.get("DEEPINFRA_API_KEY", "").strip()
    if env_key:
        return env_key
    if KEY_FILE.exists():
        return KEY_FILE.read_text(encoding="utf-8").strip()
    return ""


def normalize_tool_name(name: str) -> str:
    n = (name or "").strip()
    if "__" in n and "." not in n:
        return n.replace("__", ".")
    return n


def openai_tool_name(name: str) -> str:
    return name.replace(".", "__")


def build_openai_tools(cfg: dict) -> list:
    agent = cfg.get("agent", {})
    allowed_kit = agent.get("toolkit")
    perms = agent.get("permissions", [])
    out = []
    for t in TOOL_REGISTRY:
        tname = t["name"]
        if isinstance(allowed_kit, list) and len(allowed_kit) > 0 and tname not in allowed_kit:
            continue
        # Only advertise tools that aren't globally denied
        ev_star = evaluate_permission(perms, tname, "*", REPO_ROOT)
        has_any_allow = any(
            isinstance(r, str) and not r.strip().startswith("!") and (r.strip() in ("*", "**") or r.strip().startswith(tname + ":") or r.strip().startswith(tname.split(".")[0] + ".*"))
            for r in perms
        )
        if not ev_star["allowed"] and not has_any_allow:
            continue
        out.append({
            "type": "function",
            "function": {
                "name": openai_tool_name(tname),
                "description": t["description"],
                "parameters": t["parameters"],
            },
        })
    return out


# ---------------------------------------------------------------------------
# Hierarchy Helpers (Section 10)
# ---------------------------------------------------------------------------

def node_info(cfg):
    self_id = cfg.get("id", INSTANCE_DIR.name)
    agent = cfg.get("agent") or {}
    delegate = cfg.get("delegate", "")
    has_agent = bool(str(agent.get("source") or "").strip())
    return {
        "node_id": self_id,
        "agent_name": agent.get("name", f"{self_id}-agent") if has_agent and not delegate else "",
        "local_agent_name": (agent.get("name") or f"{self_id}-agent") if has_agent else "",
        "model": agent.get("model", "") if has_agent and not delegate else "",
        "usable": has_agent or bool(delegate),
        "agent_mode": "delegated" if delegate else "local" if has_agent else "none",
        "delegate": delegate,
        "presentation": cfg.get("presentation", "individual"),
    }


def fetch_node(endpoint, trace=()):
    return request_node(endpoint, ADMIN_TOKEN, PEER_TOKEN, trace=trace)


def describe_node_route(cfg, trace):
    info = node_info(cfg)
    node_id = info["node_id"]
    delegate = info["delegate"]
    if not delegate or node_id in trace or delegate in trace or len(trace) >= 7:
        return info
    child = get_hierarchy_state(cfg)["members"].get(delegate)
    if not child:
        return info
    try:
        remote = fetch_node(child["endpoint"], [*trace, node_id])
    except (OSError, ValueError, KeyError):
        return info
    if remote.get("node_id") == delegate:
        dest = remote.get("destination")
        if dest:
            info["destination"] = {**dest, "via": [node_id, *dest["via"]]}
        elif remote.get("agent_mode") == "local":
            info["destination"] = {
                "node_id": delegate,
                "agent_name": remote["agent_name"],
                "via": [node_id],
            }
    return info


def get_hierarchy_state(cfg: dict) -> dict:
    hier_file = INSTANCE_DIR / "data/hierarchy.json"
    self_id = cfg.get("id", INSTANCE_DIR.name)
    self_port = int(cfg.get("port", os.environ.get("COMMUNE_PORT", 8787)))
    hier = load_json(hier_file, None)
    if not isinstance(hier, dict):
        hier = {
            "hierarchy_id": f"commune-{self_id}",
            "coordinator": self_id if cfg.get("parent", "self") == "self" else cfg.get("parent", "self"),
            "term": 1,
            "revision": 1,
            "next_seniority": 2,
            "webui_selected": self_id,
            "members": {},
            "revoked": [],
        }
    hier.setdefault("term", 1)
    hier.setdefault("revision", 1)
    hier.setdefault("next_seniority", 2)
    hier.setdefault("webui_selected", self_id)
    hier.setdefault("members", {})
    hier.setdefault("revoked", [])

    # Ensure self is present in members
    self_depth = 0 if cfg.get("parent", "self") == "self" else 1
    hier["members"][self_id] = {
        "node_id": self_id,
        "endpoint": f"http://127.0.0.1:{self_port}",
        "parent": cfg.get("parent", "self"),
        "depth": self_depth,
        "seniority": hier["members"].get(self_id, {}).get("seniority", 1 if self_depth == 0 else 2),
        "presentation": cfg.get("presentation", "individual"),
        **node_info(cfg),
        "connected": True,
        "ts": int(time.time()),
    }

    # Migrate children that predate explicit registration.
    for cjson in sorted(INSTANCES_ROOT.glob("*/commune.json")):
        scfg = load_json(cjson, {})
        nid = scfg.get("id", cjson.parent.name)
        if nid == self_id or nid in hier["revoked"] or nid in hier["members"]:
            continue
        if scfg.get("parent") not in (f"127.0.0.1:{self_port}", f"http://127.0.0.1:{self_port}"):
            continue
        sport = scfg.get("port")
        if type(sport) is not int or not 0 < sport < 65536 or sport == self_port:
            continue
        hier["members"][nid] = {
            **node_info(scfg),
            "endpoint": f"http://127.0.0.1:{sport}",
            "parent": self_id,
            "depth": 1,
            "seniority": hier["next_seniority"],
            "connected": False,
            "ts": int(time.time()),
        }
        hier["next_seniority"] += 1

    # Recalculate coordinator succession: depth ascending, seniority ascending, node_id ascending
    eligible = [
        m for nid, m in hier["members"].items()
        if nid not in hier["revoked"] and m.get("connected", False)
    ]
    if eligible:
        eligible.sort(key=lambda m: (int(m.get("depth", 99)), int(m.get("seniority", 9999)), str(m.get("node_id", ""))))
        hier["coordinator"] = eligible[0]["node_id"]

    return hier


def address_directory(cfg, trace):
    self_id = cfg.get("id", INSTANCE_DIR.name)
    if self_id in trace or len(trace) >= 8:
        return []
    path = [*trace, self_id]
    hier = get_hierarchy_state(cfg)
    children = [
        member for nid, member in hier["members"].items()
        if nid != self_id and nid not in trace and nid not in hier["revoked"]
    ]
    agent = cfg.get("agent", {})
    name = agent.get("name") or f"{self_id}-agent"
    directory = [{
        "route": path,
        "handle": agent_handle(name) if str(agent.get("source") or "").strip() else "",
        "has_children": bool(children),
    }]
    if len(path) >= 8:
        return directory
    for child in children:
        try:
            reply = request_node(child["endpoint"], ADMIN_TOKEN, PEER_TOKEN, trace=path, directory=True)
        except (KeyError, OSError, ValueError):
            continue
        child_path = [*path, child["node_id"]]
        if reply.get("node_id") != child["node_id"]:
            continue
        for item in reply.get("directory", []):
            if not isinstance(item, dict):
                continue
            route = item.get("route")
            if (isinstance(route, list) and 0 < len(route) <= 8
                    and route[:len(child_path)] == child_path and valid_route(route[1:])
                    and len(set(route)) == len(route) and isinstance(item.get("handle"), str)):
                directory.append(item)
    return directory


def recalculate_and_save_hierarchy(hier: dict):
    hier["revision"] = int(hier.get("revision", 1)) + 1
    save_json(INSTANCE_DIR / "data/hierarchy.json", hier)


# ---------------------------------------------------------------------------
# Tool Execution & Broker (Section 9)
# ---------------------------------------------------------------------------

def resolve_tool_target(tool_name: str, args: dict) -> str:
    if tool_name in ("fs.read", "fs.list", "fs.write"):
        return str(args.get("path", ".") or ".")
    if tool_name == "tickets.read":
        return str(args.get("id", "*") or "*")
    if tool_name == "tickets.create":
        return str(args.get("filename", "*") or "*")
    if tool_name == "commune.message":
        chat_id, _ = user_prefix(str(args.get("message") or "").strip())
        return "user" if chat_id is not None else str(args.get("recipient", "*") or "*")
    if tool_name in ("scratchpad.read", "scratchpad.propose"):
        return str(args.get("target", args.get("scope", "local")) or "local")
    return "*"


def run_tool_impl(cfg: dict, tool_name: str, args: dict, actor: str = "agent") -> tuple:
    if tool_name == "fs.read":
        raw_p = str(args.get("path", "") or "").strip()
        if not raw_p:
            return 400, {"ok": False, "error": "Argument 'path' is required"}
        p = Path(raw_p).expanduser()
        if not p.is_absolute():
            p = (REPO_ROOT / p).resolve()
        if not p.exists() or not p.is_file():
            return 404, {"ok": False, "error": f"File not found: {p}"}
        return 200, {"ok": True, "path": str(p), "content": p.read_text(encoding="utf-8", errors="replace")[:16000]}

    if tool_name == "fs.list":
        raw_p = str(args.get("path", ".") or ".").strip()
        p = Path(raw_p).expanduser()
        if not p.is_absolute():
            p = (REPO_ROOT / p).resolve()
        if not p.exists() or not p.is_dir():
            return 404, {"ok": False, "error": f"Directory not found: {p}"}
        entries = sorted([e.name + ("/" if e.is_dir() else "") for e in p.iterdir()])
        return 200, {"ok": True, "path": str(p), "entries": entries}

    if tool_name == "scratchpad.read":
        scope = str(args.get("scope", "local") or "local").lower()
        sp = get_scratchpad_state(INSTANCE_DIR)
        res = {"ok": True, "instance": cfg.get("id", INSTANCE_DIR.name), "revision": sp["meta"]["revision"], "content": sp["content"]}
        if scope in ("ancestors", "all"):
            res["ancestors"] = fetch_ancestor_scratchpads(cfg)
        return 200, res

    if tool_name == "scratchpad.propose":
        content = str(args.get("content", "") or "")
        if not content.strip():
            return 400, {"ok": False, "error": "Argument 'content' is required"}
        reason = str(args.get("reason", "Agent scratchpad proposal") or "")
        target = str(args.get("target", "local") or "local")
        if target == "parent":
            parent_ep = str(cfg.get("parent", "self") or "self")
            if parent_ep == "self":
                return 400, {"ok": False, "error": "Root instance has no parent scratchpad"}
            url = parent_ep if parent_ep.startswith("http") else f"http://{parent_ep}"
            req = urllib.request.Request(
                f"{url.rstrip('/')}/api/scratchpad",
                data=json.dumps({"action": "propose", "proposer": cfg.get("id", actor), "content": content, "reason": reason}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except Exception as e:
                return 502, {"ok": False, "error": f"Failed to contact parent scratchpad: {e}"}
        prop = propose_scratchpad_change(INSTANCE_DIR, actor, content, reason)
        return 200, {"ok": True, "proposal": prop}

    if tool_name == "tickets.list":
        st_filter = str(args.get("status", "") or "").strip().upper()
        pr_filter = str(args.get("priority", "") or "").strip().upper()
        items = []
        if TICKETS_DIR.exists():
            for tf in sorted(TICKETS_DIR.glob("*.md")):
                meta = parse_ticket_markdown(tf)
                if st_filter and meta["status"] != st_filter:
                    continue
                if pr_filter and meta["priority"] != pr_filter:
                    continue
                items.append({
                    "id": meta["id"],
                    "filename": meta["filename"],
                    "title": meta["title"],
                    "status": meta["status"],
                    "priority": meta["priority"],
                    "progress": meta["progress"],
                })
        return 200, {"ok": True, "count": len(items), "tickets": items}

    if tool_name == "tickets.read":
        q = str(args.get("id", "") or "").strip()
        if not q:
            return 400, {"ok": False, "error": "Argument 'id' is required"}
        target_file = TICKETS_DIR / Path(q).name
        if not target_file.exists() and TICKETS_DIR.exists():
            q_low = q.lower().replace("ticket-", "")
            for tf in sorted(TICKETS_DIR.glob("*.md")):
                if q_low in tf.name.lower():
                    target_file = tf
                    break
        if not target_file.exists():
            return 404, {"ok": False, "error": f"Ticket not found: {q}"}
        meta = parse_ticket_markdown(target_file)
        meta["content"] = read_text(target_file)
        meta["ok"] = True
        return 200, meta

    if tool_name == "tickets.create":
        title = str(args.get("title", "") or "").strip()
        tbody = str(args.get("body", "") or "").strip()
        if not title or not tbody:
            return 400, {"ok": False, "error": "Arguments 'title' and 'body' are required"}
        prio = str(args.get("priority", "MEDIUM") or "MEDIUM").upper()
        fname = str(args.get("filename", "") or "").strip()
        if not fname:
            slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "task"
            existing_nums = [int(m.group(1)) for f in TICKETS_DIR.glob("*.md") for m in [re.match(r"^(\d{4})", f.name)] if m] if TICKETS_DIR.exists() else []
            next_num = (max(existing_nums) + 1) if existing_nums else 18
            fname = f"{next_num:04d}-{slug}.md"
        fname = Path(fname).name
        if not fname.endswith(".md"):
            fname += ".md"
        TICKETS_DIR.mkdir(parents=True, exist_ok=True)
        md = f"# {title}\n\n**Assigned to:** {cfg.get('id', INSTANCE_DIR.name)}\n**Priority:** {prio}\n**Status:** OPEN\n\n## Objective\n\n{tbody}\n"
        (TICKETS_DIR / fname).write_text(md, encoding="utf-8")
        return 200, {"ok": True, "filename": fname, "ticket": parse_ticket_markdown(TICKETS_DIR / fname)}

    if tool_name == "commune.status":
        hier = get_hierarchy_state(cfg)
        return 200, {
            "ok": True,
            "instance": cfg.get("id", INSTANCE_DIR.name),
            "parent": cfg.get("parent", "self"),
            "coordinator": hier.get("coordinator"),
            "revision": hier.get("revision"),
            "members": list(hier.get("members", {}).values()),
            "revoked": hier.get("revoked", []),
        }

    if tool_name == "commune.message":
        recipient = str(args.get("recipient", "") or "").strip()
        msg_txt = str(args.get("message", "") or "").strip()
        chat_id, content = user_prefix(msg_txt)
        if chat_id is not None:
            return send_to_user(cfg, chat_id, content)
        if not recipient or not msg_txt:
            return 400, {"ok": False, "error": "Specify a node recipient or begin with a user address"}
        return route_inter_instance_message(cfg, recipient, msg_txt, sender=cfg.get("id", INSTANCE_DIR.name))

    if tool_name == "rag.search":
        query = str(args.get("query", "") or "").strip()
        top_k = int(args.get("top_k", 4) or 4)
        refresh_file_index(cfg)
        hits = search_rag(INSTANCE_DIR, query, top_k=top_k, mode="hybrid")
        return 200, {"ok": True, "query": query, "results": hits}

    return 400, {"ok": False, "error": f"Unsupported tool: {tool_name}"}


def execute_tool_with_broker(cfg: dict, tool_name: str, args: dict, actor: str = "user", approval_id: str = "") -> tuple:
    tool_name = normalize_tool_name(tool_name)
    args = args if isinstance(args, dict) else {}
    target = resolve_tool_target(tool_name, args)
    perms = cfg.get("agent", {}).get("permissions", [])

    perm_eval = evaluate_permission(perms, tool_name, target, REPO_ROOT)
    if not perm_eval["allowed"]:
        audit = append_audit(INSTANCE_DIR, actor, tool_name, perm_eval["target"], "denied", {"reason": perm_eval["reason"]})
        return 403, {
            "ok": False,
            "error": f"Permission denied for {tool_name}:{target} ({perm_eval['reason']})",
            "permission": perm_eval,
            "audit_id": audit["id"],
        }

    needs_approval = tool_requires_approval(cfg, tool_name, target, REPO_ROOT)
    if needs_approval:
        if not approval_id:
            rec = create_pending_approval(INSTANCE_DIR, actor, tool_name, args, perm_eval["target"])
            return 202, {
                "ok": False,
                "status": "pending_approval",
                "error": f"Operation '{tool_name}' requires approval ({rec['id']})",
                "approval": rec,
            }
        # Validate argument-bound approval & replay protection
        app_path = INSTANCE_DIR / "data/approvals.json"
        approvals = load_json(app_path, [])
        matched = next((a for a in approvals if a.get("id") == approval_id), None)
        if not matched:
            return 404, {"ok": False, "error": f"Approval '{approval_id}' not found"}
        if matched.get("status") == "rejected":
            append_audit(INSTANCE_DIR, actor, tool_name, perm_eval["target"], "blocked_rejected_approval", {"approval_id": approval_id})
            return 403, {"ok": False, "error": f"Approval '{approval_id}' was rejected; operation remains blocked"}
        if matched.get("status") != "approved":
            return 403, {"ok": False, "error": f"Approval '{approval_id}' is not approved (status={matched.get('status')})"}
        if matched.get("used"):
            append_audit(INSTANCE_DIR, actor, tool_name, perm_eval["target"], "blocked_replay", {"approval_id": approval_id})
            return 403, {"ok": False, "error": f"Replay blocked: approval '{approval_id}' has already been consumed"}
        expected_hash = compute_args_hash(tool_name, args)
        if matched.get("tool") != tool_name or matched.get("args_hash") != expected_hash:
            append_audit(INSTANCE_DIR, actor, tool_name, perm_eval["target"], "blocked_arg_mismatch", {"approval_id": approval_id})
            return 403, {"ok": False, "error": "Approval argument binding mismatch"}
        matched["used"] = True
        save_json(app_path, approvals)

    st, result = run_tool_impl(cfg, tool_name, args, actor=actor)
    outcome = "executed" if st == 200 else "failed"
    audit = append_audit(INSTANCE_DIR, actor, tool_name, perm_eval["target"], outcome, {"status": st, "args_hash": compute_args_hash(tool_name, args)})
    if isinstance(result, dict):
        result["audit_id"] = audit["id"]
    return st, result


# ---------------------------------------------------------------------------
# Inter-Instance Routing & Prompt Assembly (Sections 6, 7, 10, 11)
# ---------------------------------------------------------------------------

def relay_shared_files(cfg, operation, trace=()):
    self_id = cfg.get("id", INSTANCE_DIR.name)
    if self_id in trace or len(trace) >= 8:
        return 409, {"ok": False, "error": "Shared files parent route contains a loop or too many hops"}
    if trace:
        hierarchy = get_hierarchy_state(cfg)
        member = hierarchy["members"].get(trace[-1], {})
        if member.get("parent") != self_id or trace[-1] in hierarchy["revoked"]:
            return 403, {"ok": False, "error": "Shared files are available to linked child nodes"}
    parent = cfg.get("parent", "self")
    if parent in ("", "self"):
        try:
            return shared_workspace(INSTANCE_DIR, self_id, operation)
        except OSError:
            return 500, {"ok": False, "error": "Could not read or write the shared folder"}
    endpoint = parent if "://" in parent else "http://" + parent
    try:
        result = request_node(endpoint, ADMIN_TOKEN, PEER_TOKEN, {
            "shared_files": {"operation": operation, "trace": [*trace, self_id]},
        }, timeout=4)
    except urllib.error.HTTPError as error:
        try:
            return error.code, json.loads(error.read(8192))
        except (ValueError, OSError):
            return 502, {"ok": False, "error": f"Shared folder returned HTTP {error.code}"}
    except (OSError, ValueError):
        return 502, {"ok": False, "error": "Shared folder is unavailable from this node’s parent"}
    return 200, result


def refresh_file_index(cfg, shared=None):
    if shared is None:
        _, shared = relay_shared_files(cfg, {"action": "list"})
    def fetch_shared(path):
        _, result = relay_shared_files(cfg, {"action": "read", "path": path})
        return result.get("content") if result.get("ok") else None

    return sync_workspace_rag(INSTANCE_DIR, cfg, shared.get("entries"), fetch_shared)


def send_to_user(cfg, chat_id, message, route=(), sender_address="", message_id=""):
    self_id = cfg.get("id", INSTANCE_DIR.name)
    if self_id in route or len(route) >= 8:
        return 409, {"ok": False, "error": "User route loop or hop limit reached"}
    if not message:
        return 400, {"ok": False, "error": "Write a message below the user address line"}
    if route:
        hier = get_hierarchy_state(cfg)
        if route[-1] not in hier["members"] or route[-1] in hier["revoked"]:
            return 403, {"ok": False, "error": "Inbox sender must be linked as a child"}
        supervisor = cfg.get("agent", {})
        if sender_address.count("@") == 1 and str(supervisor.get("source") or "").strip():
            handle = agent_handle(supervisor.get("name") or self_id)
            sender_address = f"{sender_address.split('@')[0]}@{handle}@{self_id}"
    else:
        agent = cfg.get("agent", {})
        if not str(agent.get("source") or "").strip():
            return 400, {"ok": False, "error": "This node has no local agent to send from"}
        sender_address = f"{agent_handle(agent.get('name') or self_id)}@{self_id}"
        message_id = uuid.uuid4().hex
    parent = cfg.get("parent", "self")
    if parent not in ("", "self"):
        endpoint = parent if "://" in parent else "http://" + parent
        try:
            data = request_node(endpoint, ADMIN_TOKEN, PEER_TOKEN, {
                "inbox": {
                    "chat_id": chat_id, "message": message, "from": sender_address,
                    "route": [*route, self_id], "id": message_id,
                },
            }, timeout=12)
        except (OSError, ValueError) as exc:
            return 502, {"ok": False, "error": f"Could not deliver to parent {parent}: {exc}"}
        return 200, data

    memory_file = INSTANCE_DIR / "memory.json"
    memory = load_json(memory_file, {})
    if chat_id:
        thread = memory.get("sessions", {}).get(chat_id)
        if thread is None:
            return 404, {"ok": False, "error": f"Unknown user chat '{chat_id}'"}
        if not any(item.get("inbox_id") == message_id for item in thread):
            thread.append({
                "role": "assistant", "content": message, "from": sender_address,
                "to": f"user@{chat_id}", "inbox_id": message_id, "ts": int(time.time()),
            })
            save_json(memory_file, memory)
    filename = INSTANCE_DIR / "data/inbox.json"
    inbox = load_json(filename, [])
    if not any(item["id"] == message_id for item in inbox):
        inbox.append({
            "id": message_id, "from": sender_address,
            "to": f"user@{chat_id}" if chat_id else "user",
            "chat_id": chat_id, "message": message, "route": [*route, self_id],
            "ts": int(time.time()),
        })
        save_json(filename, inbox[-500:])
    return 200, {"ok": True, "id": message_id, "delivered_to": f"user@{chat_id}" if chat_id else "user"}


def route_inter_instance_message(cfg, recipient_id, message, sender="human", session_id="inter-node", trace=(), path=None, return_chat=None, shared_context=""):
    self_id = cfg.get("id", INSTANCE_DIR.name)
    if self_id in trace or len(trace) >= 8:
        return 409, {"ok": False, "error": "Node delegation loop or hop limit reached"}
    if recipient_id == self_id:
        if path:
            return route_inter_instance_message(cfg, path[0], message, sender, session_id, trace, path[1:], return_chat, shared_context)
        delegate = cfg.get("delegate") if path is None else None
        if delegate:
            return route_inter_instance_message(cfg, delegate, message, sender, session_id, trace, return_chat=return_chat, shared_context=shared_context)
        status, data = handle_request("POST", "/api/session", json.dumps({
            "session_id": session_id,
            "message": message,
            "enable_tools": False,
        }), direct_agent=True, return_chat=return_chat or session_id, shared_context=shared_context)
        if status == 200:
            data.update(recipient=self_id, route=[*trace, self_id])
        return status, data

    hier = get_hierarchy_state(cfg)
    if recipient_id in hier["revoked"]:
        return 403, {"ok": False, "error": f"Recipient node '{recipient_id}' has been revoked"}
    member = hier["members"].get(recipient_id)
    if not member:
        return 404, {"ok": False, "error": f"Unknown recipient node '{recipient_id}'"}
    if recipient_id in trace:
        return 409, {"ok": False, "error": "Node delegation loop detected"}

    try:
        data = request_node(member["endpoint"], ADMIN_TOKEN, PEER_TOKEN, {
            "recipient": recipient_id,
            "session_id": session_id,
            "message": message,
            "trace": [*trace, self_id],
            "return_chat": return_chat or session_id,
            "shared_context": shared_context,
            **({"path": path} if path is not None else {}),
        }, timeout=120)
    except urllib.error.HTTPError as exc:
        try:
            error = json.loads(exc.read(8192)).get("error", "")
        except (ValueError, AttributeError):
            error = ""
        return 502, {"ok": False, "error": f"{recipient_id}: {error or f'HTTP {exc.code}'}"}
    except (OSError, ValueError, KeyError) as exc:
        return 502, {"ok": False, "error": f"Node '{recipient_id}' unreachable: {exc}"}
    append_audit(INSTANCE_DIR, sender, "commune.message", recipient_id, "delivered_remote", {})
    return 200, data


def assemble_system_prompt(cfg: dict, query: str = "") -> str:
    agent = cfg.get("agent", {})
    documents = current_documents(INSTANCE_DIR, cfg)
    sp = get_scratchpad_state(INSTANCE_DIR)
    scratch = sp["content"].strip()
    parts = [documents[kind].strip() for kind in ("system_prompt", "soul", "instructions", "persona")
             if documents[kind].strip()]
    if scratch:
        parts.append(f"# LOCAL SCRATCHPAD (rev {sp['meta']['revision']})\n{scratch}")

    # Include RAG context automatically when indexed chunks exist and rag_auto_context != False
    mem_cfg = agent.get("memory", {})
    if query and (not isinstance(mem_cfg, dict) or mem_cfg.get("rag_auto_context", True)):
        sync_workspace_rag(INSTANCE_DIR, cfg)
        hits = search_rag(INSTANCE_DIR, query, top_k=3, mode="hybrid", exclude_role_files=True)
        if hits:
            rag_lines = [f"- [{h['title']} | score={h['score']}]: {h['text']}" for h in hits]
            parts.append("# KNOWLEDGE CONTEXT (RAG)\n" + "\n".join(rag_lines))

    return "\n\n".join(parts)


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

    text = re.sub(
        r"<(?:think|thinking|reasoning|cot)[^>]*>([\s\S]*?)</(?:think|thinking|reasoning|cot)>",
        _collect_think,
        text,
        flags=re.IGNORECASE,
    )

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


def build_llm_messages(sys_prompt: str, clean_msgs: list, mode: str, target_content: str = "", target_role: str = "assistant", max_hist: int = 24) -> list:
    llm = [{"role": "system", "content": sys_prompt}] if sys_prompt else []

    turns = []
    for m in clean_msgs[-max(2, int(max_hist)):]:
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


def call_provider(cfg: dict, messages: list, tools: list = None) -> dict:
    agent = cfg.get("agent", {})
    endpoint = str(agent.get("endpoint", "https://api.deepinfra.com/v1/openai/chat/completions") or "").strip()
    if endpoint.endswith("/v1/openai") or endpoint.endswith("/v1"):
        endpoint = endpoint.rstrip("/") + "/chat/completions"
    model = agent.get("model", "nvidia/NVIDIA-Nemotron-3.5-Lightning")
    temperature = float(agent.get("temperature", 0.7))
    max_tokens = int(agent.get("max_tokens", 1024))
    timeout_sec = int((agent.get("limits") or {}).get("timeout_seconds", 120) or 120)

    # Local deterministic mock provider if endpoint starts with mock://
    if endpoint.startswith("mock://"):
        # If last message is a tool response, summarize it deterministically
        if messages and messages[-1].get("role") == "tool":
            return {
                "ok": True,
                "content": f"[mock:{model}] Tool result processed: {messages[-1].get('content', '')[:200]}",
                "reasoning": "",
                "tool_calls": [],
                "usage": {"prompt_tokens": 14, "completion_tokens": 16, "total_tokens": 30},
            }
        last_user = ""
        for m in reversed(messages):
            if m.get("role") == "user":
                last_user = m.get("content", "")
                break
        # Deterministic mock tool-call trigger: "[call:tickets.list:{}]"
        m_tc = re.search(r"\[call:([a-zA-Z0-9_.-]+):(\{.*?\})\]", last_user)
        if m_tc and tools:
            return {
                "ok": True,
                "content": "",
                "reasoning": "",
                "tool_calls": [{
                    "id": "call_mock_1",
                    "type": "function",
                    "function": {"name": openai_tool_name(m_tc.group(1)), "arguments": m_tc.group(2)},
                }],
                "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
            }
        return {
            "ok": True,
            "content": f"[mock:{model}] Received: {last_user}",
            "reasoning": "",
            "tool_calls": [],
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
    if agent.get("top_p") is not None:
        payload["top_p"] = float(agent.get("top_p", 1.0))
    if tools:
        payload["tools"] = tools

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            choices = data.get("choices", [])
            raw_content = ""
            raw_reasoning = ""
            tool_calls = []
            if choices:
                msg = choices[0].get("message", {})
                raw_content = msg.get("content", "") or ""
                raw_reasoning = msg.get("reasoning_content", "") or msg.get("reasoning", "") or ""
                tool_calls = msg.get("tool_calls") or []
            content, reasoning = clean_provider_text(raw_content, raw_reasoning)
            return {
                "ok": True,
                "content": content,
                "reasoning": reasoning,
                "tool_calls": tool_calls,
                "usage": data.get("usage", {}),
            }
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        # Fallback without `tools` if a model doesn't support OpenAI tool-calling schema
        if tools and e.code in (400, 422):
            return call_provider(cfg, messages, tools=None)
        return {"ok": False, "error": f"Provider HTTP {e.code}: {err_body[:300]}"}
    except Exception as e:
        return {"ok": False, "error": f"Provider error: {str(e)}"}


# ---------------------------------------------------------------------------
# Request Router
# ---------------------------------------------------------------------------

def handle_request(method: str, raw_path: str, body_str: str, *, headers=None, direct_agent=False, return_chat=None, shared_context="") -> tuple:
    parsed = urllib.parse.urlparse(raw_path)
    path = parsed.path
    qs = urllib.parse.parse_qs(parsed.query)
    if path == "/api/peer" or (headers is not None and path not in ("/", "/health", "/app.js", "/commune_ui.js", "/favicon.ico")):
        headers = headers if headers is not None else {}
        supplied = headers.get("Authorization", "")
        token = PEER_TOKEN if path == "/api/peer" else ADMIN_TOKEN
        if (path == "/api/peer" and (not token or token == ADMIN_TOKEN)) or (
            token and not hmac.compare_digest(supplied.encode(), ("Bearer " + token).encode())
        ):
            return 401, {"ok": False, "error": "Valid Commune token required"}
        if not token and headers.get("Host"):
            host = headers["Host"]
            if not re.fullmatch(r"(?:127\.0\.0\.1|localhost)(?::[0-9]+)?", host, re.I):
                return 403, {"ok": False, "error": "Local API requires a loopback Host"}
            origin = headers.get("Origin")
            if origin and origin not in ("http://" + host, "https://" + host):
                return 403, {"ok": False, "error": "Local API requires a same-origin request"}

    body = {}
    if body_str.strip():
        try:
            body = json.loads(body_str)
        except Exception:
            return 400, {"ok": False, "error": "Invalid JSON body"}

    if not isinstance(body, dict):
        return 400, {"ok": False, "error": "Expected a JSON object"}

    if path == "/favicon.ico" and method == "GET":
        svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0f172a"/><text x="16" y="22" font-size="18" text-anchor="middle" fill="#38bdf8" font-family="monospace">C</text></svg>'
        return 200, ("image/svg+xml", svg)

    if path == "/" and method == "GET":
        html = (REPO_ROOT / "web/index.html").read_text(encoding="utf-8")
        return 200, ("text/html; charset=utf-8", html)

    if path == "/app.js" and method == "GET":
        js = (REPO_ROOT / "web/app.js").read_text(encoding="utf-8")
        return 200, ("application/javascript; charset=utf-8", js)

    if path == "/commune_ui.js" and method == "GET":
        cjs = (REPO_ROOT / "web/commune_ui.js").read_text(encoding="utf-8")
        return 200, ("application/javascript; charset=utf-8", cjs)

    cfg = load_json(INSTANCE_DIR / "commune.json", {})
    self_id = cfg.get("id", INSTANCE_DIR.name)

    if path == "/api/inbox" and method == "GET":
        return 200, {"ok": True, "messages": load_json(INSTANCE_DIR / "data/inbox.json", [])}

    if path in ("/api/node", "/api/peer"):
        if method == "GET":
            trace = qs.get("via", [""])[0].split(",")
            if qs.get("directory") == ["1"]:
                if not valid_route(trace) or not trace:
                    return 400, {"ok": False, "error": "Invalid directory route"}
                return 200, {"ok": True, "node_id": self_id, "directory": address_directory(cfg, trace)}
            info = describe_node_route(cfg, trace) if valid_route(trace) else node_info(cfg)
            return 200, {"ok": True, **info}
        if method == "POST":
            if "shared_files" in body:
                item = body["shared_files"]
                if not isinstance(item, dict) or not isinstance(item.get("operation"), dict):
                    return 400, {"ok": False, "error": "Invalid shared file request"}
                trace = item.get("trace")
                if not valid_route(trace) or not trace:
                    return 400, {"ok": False, "error": "Invalid shared file parent route"}
                return relay_shared_files(cfg, item["operation"], trace)
            if "inbox" in body:
                item = body["inbox"]
                if not isinstance(item, dict):
                    return 400, {"ok": False, "error": "Invalid inbox message"}
                route = item.get("route")
                address = item.get("from")
                chat_id = item.get("chat_id")
                message_id = item.get("id")
                content = item.get("message")
                if (not valid_route(route) or not route
                        or not isinstance(address, str) or address.rpartition("@")[2] not in route
                        or not re.fullmatch(r"(?:[a-zA-Z0-9_.-]+@)+[a-zA-Z0-9_.-]+", address)
                        or not isinstance(chat_id, str) or not re.fullmatch(r"[a-zA-Z0-9_.:-]{0,128}", chat_id)
                        or not isinstance(message_id, str) or not re.fullmatch(r"[a-f0-9]{32}", message_id)
                        or not isinstance(content, str)):
                    return 400, {"ok": False, "error": "Invalid inbox message"}
                return send_to_user(cfg, chat_id, content.strip(), route, address, message_id)
            trace = body.get("trace", [])
            message = body.get("message")
            path = body.get("path")
            return_chat = body.get("return_chat")
            shared_context = body.get("shared_context", "")
            if not isinstance(shared_context, str) or len(shared_context) > 4096:
                return 400, {"ok": False, "error": "Invalid shared knowledge context"}
            if return_chat is not None and (
                not isinstance(return_chat, str) or not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,128}", return_chat)
            ):
                return 400, {"ok": False, "error": "Invalid reply address"}
            if path is not None and not valid_route(path):
                return 400, {"ok": False, "error": "Invalid addressed route"}
            if body.get("recipient") != self_id:
                return 409, {"ok": False, "error": "Endpoint belongs to a different node"}
            if not isinstance(trace, list) or any(not isinstance(nid, str) or not NODE_ID.fullmatch(nid) for nid in trace):
                return 400, {"ok": False, "error": "Invalid node route"}
            if not isinstance(message, str) or not message.strip():
                return 400, {"ok": False, "error": "Message required"}
            # Namespace remote history by initial sender to avoid collisions with local chats.
            sid = str(body.get("session_id") or "inter-node")
            if len(trace) == 1:
                sid = f"peer:{trace[0]}:{sid}"
            status, data = route_inter_instance_message(cfg, self_id, message, session_id=sid, trace=trace, path=path, return_chat=return_chat, shared_context=shared_context)
            if status == 200:
                return 200, {
                    "ok": True,
                    "recipient": data.get("recipient", self_id),
                    "agent": data.get("agent", node_info(cfg)["agent_name"]),
                    "model": data.get("model", node_info(cfg)["model"]),
                    "reply": data.get("reply", ""),
                    "reasoning": data.get("reasoning", ""),
                    "route": data.get("route", [*trace, self_id]),
                }
            return status, data
        return 400, {"ok": False, "error": "Use GET or POST"}

    if path == "/api/status":
        agent = cfg.get("agent", {})
        ver = read_text(REPO_ROOT / "VERSION", "0.0.1").strip() or "0.0.1"
        approvals = load_json(INSTANCE_DIR / "data/approvals.json", [])
        sp = get_scratchpad_state(INSTANCE_DIR)
        rag = load_rag_store(INSTANCE_DIR)
        hier = get_hierarchy_state(cfg)
        info = node_info(cfg)
        return 200, {
            "ok": True,
            "version": ver,
            "instance": self_id,
            "port": int(cfg.get("port", os.environ.get("COMMUNE_PORT", 8787))),
            "parent": cfg.get("parent", "self"),
            "presentation": cfg.get("presentation", "individual"),
            "coordinator": hier.get("coordinator", self_id),
            "webui_selected": hier.get("webui_selected", self_id),
            "agent": agent.get("name", "commune-agent"),
            "model": agent.get("model", ""),
            "provider": agent.get("provider", "deepinfra"),
            "provider_ready": bool(get_api_key()) or str(agent.get("endpoint", "")).startswith("mock://"),
            "usable": info["usable"],
            "agent_mode": info["agent_mode"],
            "delegate": info["delegate"],
            "pending_approvals": sum(1 for a in approvals if a.get("status") == "pending"),
            "pending_proposals": sum(1 for p in sp["meta"].get("proposals", []) if p.get("status") == "pending"),
            "rag_chunks": len(rag.get("chunks", [])),
        }

    if path in ("/api/agent-setups", "/api/files", "/api/markdown"):
        try:
            shared_scope = path == "/api/files" and (
                qs.get("scope") == ["shared"] or body.get("scope") == "shared"
            )
            if path == "/api/agent-setups":
                status, result = agent_setups(INSTANCE_DIR, cfg, method, body)
            elif shared_scope:
                operation = {"action": "read", "path": qs.get("path", [""])[0]} if method == "GET" else body
                status, result = relay_shared_files(cfg, operation)
            elif path == "/api/files" and method == "GET" and qs.get("live") == ["1"]:
                status, result = 200, {"ok": True, "entries": workspace_entries(INSTANCE_DIR)}
            else:
                status, result = markdown_library(INSTANCE_DIR, cfg, method, body, qs)
            if status == 200 and not shared_scope and path != "/api/agent-setups" and method == "GET" and not qs.get("path"):
                _, shared = relay_shared_files(cfg, {"action": "list"})
                result["shared"] = shared
                result["indexed_files"] = sum(
                    doc.get("collection_id") in (FILE_COLLECTION_ID, SHARED_COLLECTION_ID)
                    for doc in refresh_file_index(cfg, shared)["documents"]
                )
            elif status == 200 and method == "POST" and (
                path != "/api/agent-setups" or body.get("action") == "activate"
            ):
                refresh_file_index(cfg)
        except OSError:
            return 500, {"ok": False, "error": "Could not read or write the workspace library"}
        if status == 200 and method == "POST":
            append_audit(INSTANCE_DIR, "webui", path.removeprefix("/api/") + "." + body["action"], self_id, "executed", {})
        return status, result

    if path == "/api/config":
        if method == "GET":
            sp = get_scratchpad_state(INSTANCE_DIR)
            documents = current_documents(INSTANCE_DIR, cfg)
            return 200, {
                "ok": True,
                "config": config_with_current_prompt(cfg, documents["system_prompt"]),
                **{kind: documents[kind] for kind in ROLE_FILES},
                "scratchpad": sp["content"],
                "scratchpad_revision": sp["meta"]["revision"],
                "unsupported_fields": UNSUPPORTED_CONFIG_FIELDS,
            }
        elif method == "POST":
            documents = current_documents(INSTANCE_DIR, cfg)
            prompt = documents["system_prompt"]
            if "config" in body:
                inc = body["config"]
                if not isinstance(inc, dict):
                    return 400, {"ok": False, "error": "'config' must be a JSON object"}
                inc_agent = inc.get("agent")
                if "agent" in inc and not isinstance(inc_agent, dict):
                    return 400, {"ok": False, "error": "Agent configuration must be an object. Use an empty source to disable it."}
                if "delegate" in inc and inc["delegate"] not in ("", cfg.get("delegate")):
                    delegate = inc["delegate"]
                    members = get_hierarchy_state(cfg)["members"]
                    if not isinstance(delegate, str) or delegate == self_id or delegate not in members:
                        return 400, {"ok": False, "error": "Choose a linked child node as the delegate"}
                if isinstance(inc_agent, dict) and "permissions" in inc_agent:
                    valid_p, errs = validate_permission_rules(inc_agent["permissions"])
                    if not valid_p:
                        return 400, {"ok": False, "error": "Invalid permission rules", "details": errs}
                if body.get("replace"):
                    cfg = inc
                else:
                    for k, v in inc.items():
                        if (k == "agent" and isinstance(v, dict) and isinstance(cfg.get("agent"), dict)
                                and body.get("replace_agent") is not True):
                            cfg["agent"].update(v)
                        else:
                            cfg[k] = v
                agent = cfg.get("agent")
                if isinstance(inc_agent, dict) and "system_prompt" in inc_agent:
                    prompt = str(inc_agent["system_prompt"] or "")
                    write_current_document(INSTANCE_DIR, cfg, "system_prompt", prompt)
                if isinstance(agent, dict):
                    agent.pop("system_prompt", None)
                save_json(INSTANCE_DIR / "commune.json", cfg)
            for kind in ROLE_FILES:
                if kind in body:
                    write_current_document(INSTANCE_DIR, cfg, kind, str(body[kind]))
            if "scratchpad" in body:
                update_scratchpad(INSTANCE_DIR, str(body["scratchpad"]), author="webui", summary="Updated via Settings")
            append_audit(INSTANCE_DIR, "webui", "config.update", self_id, "executed", {})
            return 200, {"ok": True, "config": config_with_current_prompt(cfg, prompt), "unsupported_fields": UNSUPPORTED_CONFIG_FIELDS}

    # Permission validation, effective preview, and update (TICKET-0008 / 0009 / 0011)
    if path in ("/api/permissions/validate", "/permissions/validate") and method == "POST":
        rules = body.get("permissions")
        valid_p, errs = validate_permission_rules(rules)
        return (200 if valid_p else 400), {"ok": valid_p, "valid": valid_p, "errors": errs}

    if path in ("/api/permissions/preview", "/permissions/preview") and method == "POST":
        rules = body.get("permissions", cfg.get("agent", {}).get("permissions", []))
        valid_p, errs = validate_permission_rules(rules)
        if not valid_p:
            return 400, {"ok": False, "valid": False, "errors": errs}
        probes = body.get("probes") or [
            {"capability": "fs.read", "target": "README.md"},
            {"capability": "fs.write", "target": "../compiler/CMakeLists.txt"},
            {"capability": "tickets.list", "target": "*"},
            {"capability": "tickets.create", "target": "*"},
            {"capability": "scratchpad.read", "target": "local"},
            {"capability": "scratchpad.propose", "target": "parent"},
            {"capability": "commune.message", "target": "*"},
            {"capability": "rag.search", "target": "*"},
        ]
        results = [evaluate_permission(rules, p.get("capability", ""), p.get("target", "*"), REPO_ROOT) for p in probes]
        return 200, {"ok": True, "valid": True, "results": results}

    if path in ("/api/permissions", "/permissions"):
        if method == "GET":
            return 200, {"ok": True, "permissions": cfg.get("agent", {}).get("permissions", [])}
        if method in ("PUT", "POST"):
            rules = body.get("permissions")
            valid_p, errs = validate_permission_rules(rules)
            if not valid_p:
                return 400, {"ok": False, "errors": errs}
            cfg.setdefault("agent", {})["permissions"] = rules
            save_json(INSTANCE_DIR / "commune.json", cfg)
            append_audit(INSTANCE_DIR, "webui", "permissions.update", self_id, "executed", {"count": len(rules)})
            return 200, {"ok": True, "permissions": rules}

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
                return 200, {"ok": True, "session_id": sid, "messages": mem.get("sessions", {}).get(sid, [])}

            if not mode:
                mode = "chat"

            if not direct_agent and user_msg.startswith("/"):
                command = user_msg.split()[0]
                if user_msg == "/help":
                    reply = "**Local commands**\n\n- `/help` — Show commands\n- `/status` — Show this node and its local agent"
                elif user_msg == "/status":
                    info = node_info(cfg)
                    agent_name = info["local_agent_name"]
                    agent = f"{agent_handle(agent_name)}@{self_id}" if agent_name else "No local agent"
                    reply = f"**Node** {self_id}\n\n**Local agent** {agent}"
                else:
                    return 400, {"ok": False, "error": f"Unknown command {command}. Use /help to list local commands."}
                return 200, {"ok": True, "session_id": sid, "command": command, "instance": self_id, "reply": reply}

            address, addressed_message = address_prefix(user_msg) if not direct_agent else ("", user_msg)
            if not address and not user_msg and mode in ("resend", "rerun") and has_client_msgs:
                for item in reversed(body["messages"]):
                    if isinstance(item, dict) and item.get("role") == "user":
                        earlier = str(item.get("content") or "").strip()
                        address, addressed_message = address_prefix(earlier)
                        if address:
                            user_msg = earlier
                        break
            deliveries = []
            if address:
                if not addressed_message:
                    return 400, {"ok": False, "error": "Write a message below the address line"}
                try:
                    deliveries = resolve_address(address, address_directory(cfg, ()))
                except ValueError as exc:
                    return 400, {"ok": False, "error": str(exc)}

            # Multi-recipient or collective hierarchy messaging from Chat UI (Section 10 & 11)
            recipients = body.get("recipients")
            local_only = recipients == []
            if recipients is not None:
                if not isinstance(recipients, list) or len(recipients) > 16 or any(
                    not isinstance(nid, str) or not NODE_ID.fullmatch(nid) for nid in recipients
                ):
                    return 400, {"ok": False, "error": "Choose up to 16 node recipients"}
                recipients = list(dict.fromkeys(recipients))
            delegate = cfg.get("delegate") if not direct_agent and not local_only else None
            if not recipients and delegate:
                recipients = [self_id]
            collective_mode = body.get("collective", cfg.get("presentation") == "collective")
            if deliveries or (recipients and (recipients != [self_id] or delegate)):
                if not user_msg and has_client_msgs:
                    if mode in ("resend", "rerun"):
                        user_msg = next((
                            str(m.get("content") or "").strip() for m in reversed(body["messages"])
                            if isinstance(m, dict) and m.get("role") == "user"
                        ), "")
                    elif mode in ("next", "continue"):
                        user_msg = "Continue your reply."
                if not user_msg:
                    return 400, {"ok": False, "error": "Enter a message for the selected nodes"}
                refresh_file_index(cfg)
                shared_hits = search_rag(
                    INSTANCE_DIR, addressed_message if deliveries else user_msg,
                    top_k=3, mode="hybrid", collection_id=SHARED_COLLECTION_ID,
                )
                routed_context = "\n\n".join(
                    f"{hit['title']}: {hit['text']}" for hit in shared_hits
                )[:4096]
                node_replies = []
                targets = deliveries or [{"route": [self_id, rid]} for rid in recipients]
                for target in targets:
                    rid = target["route"][-1]
                    node_session = sid if rid != self_id or delegate else f"local-route:{sid}"
                    if deliveries:
                        st, rdata = route_inter_instance_message(
                            cfg, self_id, addressed_message, sender=self_id, session_id=node_session,
                            path=target["route"][1:], return_chat=sid, shared_context=routed_context
                        )
                    else:
                        st, rdata = route_inter_instance_message(cfg, rid, user_msg, sender=self_id, session_id=node_session, return_chat=sid, shared_context=routed_context)
                    node_replies.append({
                        "node_id": rid,
                        "address": target.get("address"),
                        "answered_by": rdata.get("recipient", rid),
                        "route": rdata.get("route", []),
                        "ok": st == 200,
                        "agent": rdata.get("agent", str(rid)),
                        "reply": rdata.get("reply", rdata.get("error", "")),
                        "ts": int(time.time()),
                    })
                if not any(reply["ok"] for reply in node_replies):
                    return 502, {"ok": False, "error": "; ".join(reply["reply"] for reply in node_replies), "node_replies": node_replies}
                responder = None
                if collective_mode and len(node_replies) > 1 and node_info(cfg)["agent_mode"] == "local":
                    synth_prompt = "Synthesize the following node responses into one cohesive collective Commune response:\n\n" + "\n\n".join(
                        f"[{nr['node_id']} ({nr['agent']})]: {nr['reply']}" for nr in node_replies
                    )
                    sres = call_provider(cfg, [{"role": "system", "content": assemble_system_prompt(cfg)}, {"role": "user", "content": synth_prompt}])
                    synthesis = sres.get("content", "").strip()
                    if synthesis:
                        responder = {"agent": node_info(cfg)["agent_name"], "node_id": self_id}
                    combined_reply = synthesis or "\n\n".join(f"**[{nr['node_id']}]**: {nr['reply']}" for nr in node_replies)
                elif len(node_replies) == 1:
                    combined_reply = node_replies[0]["reply"]
                else:
                    combined_reply = "\n\n".join(
                        f"**[{nr['address'] or (nr['answered_by'] + ' · ' + nr['agent'])}]**\n{nr['reply']}"
                        for nr in node_replies
                    )
                hist = mem.setdefault("sessions", {}).setdefault(sid, [])
                if user_msg:
                    hist.append({"role": "user", "content": user_msg, "ts": int(time.time())})
                hist.append({"role": "assistant", "content": combined_reply, "node_replies": node_replies, "ts": int(time.time())})
                save_json(INSTANCE_DIR / "memory.json", mem)
                return 200, {
                    "ok": True,
                    "session_id": sid,
                    "reply": combined_reply,
                    "node_replies": node_replies,
                    "responder": responder,
                    "address": address,
                    "reasoning": "",
                    "messages": hist,
                }

            # Missing-agent detection (TICKET-0016 / Section 4)
            if not str(cfg.get("agent", {}).get("source", "") or "").strip():
                return 400, {"ok": False, "error": f"Instance '{self_id}' has no local agent. Enter an agent address or a local command."}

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

            last_query = user_msg
            if not last_query and clean_history:
                last_query = clean_history[-1].get("content", "")

            if not direct_agent and last_query:
                refresh_file_index(cfg)
            base_sys = assemble_system_prompt(cfg, query=last_query)
            agent_memory = cfg.get("agent", {}).get("memory") or {}
            if shared_context and (not isinstance(agent_memory, dict) or agent_memory.get("rag_auto_context", True)):
                base_sys += "\n\n# SHARED KNOWLEDGE (RAG)\n" + shared_context
            reply_address = return_chat or sid
            if isinstance(reply_address, str) and re.fullmatch(r"[a-zA-Z0-9_.:-]{1,128}", reply_address):
                base_sys += (
                    f"\n\nTo reply in this conversation, start your message with user@{reply_address},"
                    " on its own line."
                )
                if not direct_agent:
                    base_sys += (
                        " If the commune.message tool is available, use it with user, on the first line "
                        "to send a separate inbox message."
                    )
            sys_prompt = (base_sys + "\n\n" + client_sys_extra).strip() if client_sys_extra else base_sys

            target_content = str(body.get("target_content", "") or "")
            target_role = str(body.get("target_role", "assistant") or "assistant")
            max_hist = int((cfg.get("agent", {}).get("memory") or {}).get("max_history_messages", 24) or 24)

            llm_messages = build_llm_messages(sys_prompt, clean_history, mode, target_content, target_role, max_hist=max_hist)
            enabled_tools = build_openai_tools(cfg) if mode != "continue" and body.get("enable_tools", True) else None

            executed_tool_records = []
            all_reasoning = []
            res = {"ok": False}

            # Multi-turn agent tool execution loop (up to 4 tool rounds)
            for _round in range(4):
                res = call_provider(cfg, llm_messages, tools=enabled_tools)
                if res.get("reasoning"):
                    all_reasoning.append(res["reasoning"])
                tcalls = res.get("tool_calls") or []
                if not res.get("ok") or not tcalls or not enabled_tools:
                    break
                llm_messages.append({
                    "role": "assistant",
                    "content": res.get("content") or "",
                    "tool_calls": tcalls,
                })
                for tc in tcalls:
                    fn = tc.get("function") or {}
                    raw_tname = fn.get("name", "")
                    canon_tname = normalize_tool_name(raw_tname)
                    try:
                        targs = json.loads(fn.get("arguments") or "{}")
                    except Exception:
                        targs = {}
                    tst, tout = execute_tool_with_broker(cfg, canon_tname, targs, actor=f"agent:{self_id}")
                    executed_tool_records.append({
                        "id": tc.get("id", ""),
                        "tool": canon_tname,
                        "args": targs,
                        "status": tst,
                        "result": tout,
                    })
                    llm_messages.append({
                        "role": "tool",
                        "tool_call_id": tc.get("id", "call_1"),
                        "name": raw_tname,
                        "content": json.dumps(tout)[:8000],
                    })

            if (not res.get("ok")) or is_empty_or_done(res.get("content", "")):
                force_note = (
                    "IMPORTANT: You failed to produce a response on the previous attempt (or answered empty/done without content). "
                    "You MUST say something directly to the user right now rather than not answering: "
                    "proactively suggest a concrete next step or helpful idea, check whether a task still needs doing, "
                    "or ask if an inquiry was left unanswered. Output ONLY your direct response with no meta-commentary."
                )
                retry_messages = [dict(m) for m in llm_messages if m.get("role") in ("system", "user", "assistant") and not m.get("tool_calls")]
                if retry_messages and retry_messages[-1]["role"] == "user":
                    retry_messages[-1]["content"] = retry_messages[-1]["content"] + "\n\n" + force_note
                else:
                    retry_messages.append({"role": "user", "content": force_note})
                res2 = call_provider(cfg, retry_messages, tools=None)
                if res2.get("reasoning"):
                    all_reasoning.append(res2["reasoning"])
                if res2.get("ok") or not res.get("ok"):
                    res = res2

            if not res.get("ok"):
                mem.setdefault("sessions", {})[sid] = clean_history
                save_json(INSTANCE_DIR / "memory.json", mem)
                return 502, {"ok": False, "error": res.get("error", "Provider failed")}

            reply = res.get("content", "").strip()
            reply_chat, reply_body = user_prefix(reply)
            if reply_chat and reply_chat != reply_address:
                return 409, {"ok": False, "error": "The agent addressed its reply to a different chat"}
            if reply_chat is not None and reply_body:
                reply = reply_body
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
                clean_history.append({
                    "role": "assistant",
                    "content": reply,
                    "agent": cfg.get("agent", {}).get("name", f"{self_id}-agent"),
                    "node_id": self_id,
                    "ts": int(time.time()),
                })

            if (cfg.get("agent", {}).get("memory") or {}).get("persistent", True) is not False:
                mem.setdefault("sessions", {})[sid] = clean_history
                save_json(INSTANCE_DIR / "memory.json", mem)

            return 200, {
                "ok": True,
                "session_id": sid,
                "instance": self_id,
                "agent": cfg.get("agent", {}).get("name", f"{self_id}-agent"),
                "reply": reply,
                "reasoning": "\n\n---\n\n".join(r for r in all_reasoning if r),
                "tool_calls": executed_tool_records,
                "usage": res.get("usage", {}),
                "messages": clean_history,
            }

    if path == "/api/tools":
        if method == "POST":
            # Persist enabled tool selection into agent.toolkit
            enabled = body.get("enabled")
            if isinstance(enabled, list):
                cfg.setdefault("agent", {})["toolkit"] = [normalize_tool_name(str(x)) for x in enabled]
                save_json(INSTANCE_DIR / "commune.json", cfg)
            return 200, {"ok": True, "toolkit": cfg.get("agent", {}).get("toolkit", [])}
        kit = cfg.get("agent", {}).get("toolkit")
        tools_out = []
        for t in TOOL_REGISTRY:
            is_on = True if not isinstance(kit, list) or len(kit) == 0 else (t["name"] in kit)
            tools_out.append(dict(t, enabled=is_on))
        return 200, {"ok": True, "tools": tools_out}

    if path == "/api/tools/exec" and method == "POST":
        tool_name = body.get("tool", "")
        args = body.get("args", {})
        actor = str(body.get("actor", "user") or "user")
        approval_id = str(body.get("approval_id", "") or "")
        return execute_tool_with_broker(cfg, tool_name, args, actor=actor, approval_id=approval_id)

    if path == "/api/approvals":
        if method == "GET":
            items = load_json(INSTANCE_DIR / "data/approvals.json", [])
            return 200, {"ok": True, "approvals": list(reversed(items))}

    if path == "/api/approvals/decide" and method == "POST":
        approval_id = str(body.get("approval_id", "") or "").strip()
        decision = str(body.get("decision", "") or "").strip().lower()
        reviewer = str(body.get("reviewer", "human") or "human").strip()
        if not approval_id or decision not in ("approve", "reject"):
            return 400, {"ok": False, "error": "approval_id and decision ('approve' or 'reject') required"}
        app_path = INSTANCE_DIR / "data/approvals.json"
        approvals = load_json(app_path, [])
        rec = next((a for a in approvals if a.get("id") == approval_id), None)
        if not rec:
            return 404, {"ok": False, "error": f"Approval '{approval_id}' not found"}
        if rec.get("status") != "pending":
            return 400, {"ok": False, "error": f"Approval already decided ({rec.get('status')})"}
        # Circular authorization guard (TICKET-0005)
        if reviewer == rec.get("requester") and reviewer != "human":
            return 403, {"ok": False, "error": "Circular approval forbidden: requester cannot self-approve"}
        rec["reviewer"] = reviewer
        rec["decided_at"] = int(time.time())
        if decision == "reject":
            rec["status"] = "rejected"
            save_json(app_path, approvals)
            append_audit(INSTANCE_DIR, reviewer, "broker.reject", rec["tool"], "rejected", {"approval_id": approval_id})
            return 200, {"ok": True, "approval": rec}
        # Approve and execute once
        rec["status"] = "approved"
        save_json(app_path, approvals)
        append_audit(INSTANCE_DIR, reviewer, "broker.approve", rec["tool"], "approved", {"approval_id": approval_id})
        st, exec_res = execute_tool_with_broker(cfg, rec["tool"], rec["args"], actor=rec["requester"], approval_id=approval_id)
        approvals = load_json(app_path, [])
        rec2 = next((a for a in approvals if a.get("id") == approval_id), rec)
        rec2["result"] = exec_res
        save_json(app_path, approvals)
        return st, {"ok": st == 200, "approval": rec2, "execution": exec_res}

    if path in ("/api/journal", "/api/audit"):
        entries = load_json(INSTANCE_DIR / "data/audit.json", [])
        if method == "POST":
            ev = append_audit(INSTANCE_DIR, body.get("actor", "webui"), body.get("action", "note"), body.get("target", self_id), body.get("outcome", "logged"), body.get("details", {}))
            return 200, {"ok": True, "entry": ev}
        return 200, {"ok": True, "items": list(reversed(entries[-200:]))}

    # Scratchpad API (Section 13)
    if path == "/api/scratchpad":
        if method == "GET":
            scope = qs.get("scope", ["all"])[0]
            sp = get_scratchpad_state(INSTANCE_DIR)
            out = {
                "ok": True,
                "instance": self_id,
                "parent": cfg.get("parent", "self"),
                "revision": sp["meta"]["revision"],
                "content": sp["content"],
                "history": list(reversed(sp["meta"].get("history", [])[-30:])),
                "proposals": list(reversed(sp["meta"].get("proposals", []))),
            }
            if scope in ("ancestors", "all"):
                out["ancestors"] = fetch_ancestor_scratchpads(cfg)
            return 200, out
        if method == "POST":
            action = str(body.get("action", "update") or "update").lower()
            if action == "update":
                exp_rev = body.get("expected_revision")
                return update_scratchpad(
                    INSTANCE_DIR,
                    str(body.get("content", "")),
                    author=str(body.get("author", self_id)),
                    expected_revision=exp_rev,
                    summary=str(body.get("summary", "Scratchpad update")),
                )
            if action == "propose":
                target = str(body.get("target", "local") or "local")
                if target == "parent":
                    return run_tool_impl(cfg, "scratchpad.propose", {"content": body.get("content", ""), "reason": body.get("reason", ""), "target": "parent"}, actor=self_id)
                prop = propose_scratchpad_change(
                    INSTANCE_DIR,
                    proposer=str(body.get("proposer", "child")),
                    proposed_content=str(body.get("content", "")),
                    reason=str(body.get("reason", "")),
                    base_revision=body.get("base_revision"),
                )
                return 200, {"ok": True, "proposal": prop}
            if action in ("approve", "reject"):
                return decide_scratchpad_proposal(
                    INSTANCE_DIR,
                    proposal_id=str(body.get("proposal_id", "")),
                    decision=action,
                    reviewer=str(body.get("reviewer", self_id)),
                    force=bool(body.get("force", False)),
                )
            return 400, {"ok": False, "error": f"Unknown scratchpad action: {action}"}

    # Ticket Board API (Section 12)
    if path == "/api/tickets":
        if method == "GET":
            tid = qs.get("id", [""])[0]
            if tid:
                tf = TICKETS_DIR / Path(tid).name
                if not tf.exists():
                    return 404, {"ok": False, "error": "Ticket not found"}
                meta = parse_ticket_markdown(tf)
                meta["content"] = read_text(tf)
                meta["ok"] = True
                return 200, meta
            st_filter = qs.get("status", [""])[0].strip().upper()
            pr_filter = qs.get("priority", [""])[0].strip().upper()
            node_filter = qs.get("node", [""])[0].strip().lower()
            items = []
            if TICKETS_DIR.exists():
                for tf in sorted(TICKETS_DIR.glob("*.md")):
                    meta = parse_ticket_markdown(tf)
                    if st_filter and meta["status"] != st_filter:
                        continue
                    if pr_filter and meta["priority"] != pr_filter:
                        continue
                    if node_filter and not any(node_filter in a.lower() for a in meta["assigned_to"]):
                        continue
                    items.append(meta)
            return 200, {"ok": True, "tickets": items}

        if method == "POST":
            action = str(body.get("action", "upsert") or "upsert").lower()
            perms = cfg.get("agent", {}).get("permissions", [])

            if action == "create" or (action == "upsert" and not (TICKETS_DIR / Path(body.get("filename", "__none__")).name).exists()):
                ev = evaluate_permission(perms, "tickets.create", "*", REPO_ROOT)
                if perms and not ev["allowed"]:
                    return 403, {"ok": False, "error": "Permission denied for tickets.create"}
                title = str(body.get("title", "") or "").strip()
                raw_content = str(body.get("content", "") or "").strip()
                fname = str(body.get("filename", "") or "").strip()
                if not fname:
                    if not title:
                        return 400, {"ok": False, "error": "filename or title required"}
                    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "ticket"
                    existing_nums = [int(m.group(1)) for f in TICKETS_DIR.glob("*.md") for m in [re.match(r"^(\d{4})", f.name)] if m] if TICKETS_DIR.exists() else []
                    next_num = (max(existing_nums) + 1) if existing_nums else 18
                    fname = f"{next_num:04d}-{slug}.md"
                fname = Path(fname).name
                if not fname.endswith(".md"):
                    fname += ".md"
                if not raw_content:
                    prio = str(body.get("priority", "MEDIUM") or "MEDIUM").upper()
                    status_v = str(body.get("status", "OPEN") or "OPEN").upper()
                    assigned = body.get("assigned_to", self_id)
                    if isinstance(assigned, list):
                        assigned = ", ".join(assigned)
                    deps = body.get("depends_on", "")
                    if isinstance(deps, list):
                        deps = ", ".join(deps)
                    desc = str(body.get("body", "") or "Describe ticket requirements.")
                    dep_line = f"**Depends on:** {deps}\n" if deps else ""
                    raw_content = (
                        f"# {title or fname}\n\n"
                        f"**Assigned to:** {assigned}\n"
                        f"**Priority:** {prio}\n"
                        f"**Status:** {status_v}\n"
                        f"{dep_line}\n"
                        f"## Objective\n\n{desc}\n"
                    )
                TICKETS_DIR.mkdir(parents=True, exist_ok=True)
                tf = TICKETS_DIR / fname
                tf.write_text(raw_content, encoding="utf-8")
                append_audit(INSTANCE_DIR, self_id, "tickets.create", fname, "executed", {})
                return 200, {"ok": True, "filename": fname, "ticket": parse_ticket_markdown(tf)}

            # Existing ticket update / comment / link_session
            fname = Path(str(body.get("filename", "") or "")).name
            tf = TICKETS_DIR / fname
            if not fname or not tf.exists():
                return 404, {"ok": False, "error": f"Ticket '{fname}' not found"}

            txt = read_text(tf)
            if action == "comment":
                author = str(body.get("author", self_id) or self_id).strip()
                comment_txt = str(body.get("comment", "") or "").strip()
                if not comment_txt:
                    return 400, {"ok": False, "error": "comment text required"}
                ts_iso = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime())
                block = f"\n### Comment ({author} | {ts_iso})\n{comment_txt}\n"
                if "## Comments" not in txt:
                    txt = txt.rstrip() + "\n\n## Comments\n" + block
                else:
                    txt = txt.rstrip() + "\n" + block
                tf.write_text(txt, encoding="utf-8")
                append_audit(INSTANCE_DIR, author, "tickets.comment", fname, "executed", {})
                meta = parse_ticket_markdown(tf)
                meta["content"] = txt
                return 200, {"ok": True, "ticket": meta}

            if action == "link_session":
                link_sid = str(body.get("session_id", "") or "").strip()
                if not link_sid:
                    return 400, {"ok": False, "error": "session_id required"}
                cur_meta = parse_ticket_markdown(tf)
                sessions = list(dict.fromkeys(cur_meta["linked_sessions"] + [link_sid]))
                txt = upsert_header_field(txt, "Linked Sessions", ", ".join(sessions))
                tf.write_text(txt, encoding="utf-8")
                return 200, {"ok": True, "ticket": parse_ticket_markdown(tf)}

            # General update (content and/or status/priority/assigned_to)
            if "content" in body and isinstance(body["content"], str) and body["content"].strip():
                txt = body["content"]
            if "status" in body:
                new_st = str(body["status"]).upper().replace(" ", "_")
                txt = upsert_header_field(txt, "Status", new_st)
                # Rename .md <-> .complete.md when status changes to/from COMPLETE
                if new_st == "COMPLETE" and ".complete." not in tf.name:
                    new_tf = TICKETS_DIR / (tf.name[:-3] + ".complete.md")
                    tf.write_text(txt, encoding="utf-8")
                    tf.rename(new_tf)
                    tf = new_tf
                elif new_st != "COMPLETE" and ".complete.md" in tf.name:
                    new_tf = TICKETS_DIR / tf.name.replace(".complete.md", ".md")
                    tf.write_text(txt, encoding="utf-8")
                    tf.rename(new_tf)
                    tf = new_tf
            if "priority" in body:
                txt = upsert_header_field(txt, "Priority", str(body["priority"]).upper())
            if "assigned_to" in body:
                asg = body["assigned_to"]
                if isinstance(asg, list):
                    asg = ", ".join(str(x).strip() for x in asg if str(x).strip())
                txt = upsert_header_field(txt, "Assigned to", str(asg))
            tf.write_text(txt, encoding="utf-8")
            append_audit(INSTANCE_DIR, self_id, "tickets.update", tf.name, "executed", {})
            meta = parse_ticket_markdown(tf)
            meta["content"] = txt
            return 200, {"ok": True, "filename": tf.name, "ticket": meta}

    # RAG API (Section 14 + Import/Export)
    if path == "/api/rag":
        if method == "GET":
            store = refresh_file_index(cfg)
            doc_id = qs.get("doc_id", [""])[0]
            if doc_id:
                document = next((doc for doc in store.get("documents", []) if doc.get("id") == doc_id), None)
                if document is None:
                    return 404, {"ok": False, "error": "Knowledge document not found"}
                return 200, {"ok": True, "document": {
                    **document, "workspace_file": document.get("collection_id") in (FILE_COLLECTION_ID, SHARED_COLLECTION_ID)
                }}
            return 200, {
                "ok": True,
                "backend": store.get("backend", "commune_json_file_store"),
                "sqlite_note": "Primary RAG store uses Commune JSON persistence (data/rag_store.json); SQLite import/export is available via /api/rag/export?format=sqlite and /api/rag/import.",
                "embedding_space": store.get("embedding_space"),
                "collections": store.get("collections", []),
                "documents": [
                    {"id": d["id"], "collection_id": d.get("collection_id"), "title": d.get("title", d["id"]), "updated_at": d.get("updated_at"), "chars": len(d.get("content", "")), "revision": d.get("content_hash"), "workspace_file": d.get("collection_id") in (FILE_COLLECTION_ID, SHARED_COLLECTION_ID)}
                    for d in store.get("documents", [])
                ],
                "chunks_count": len(store.get("chunks", [])),
            }
        if method == "DELETE":
            doc_id = qs.get("doc_id", [body.get("doc_id", "")])[0]
            store = load_rag_store(INSTANCE_DIR)
            if doc_id:
                if any(doc["id"] == doc_id and doc.get("collection_id") in (FILE_COLLECTION_ID, SHARED_COLLECTION_ID) for doc in store["documents"]):
                    return 409, {"ok": False, "error": "This document is indexed from a workspace file"}
                store["documents"] = [d for d in store["documents"] if d.get("id") != doc_id]
                store["chunks"] = [c for c in store["chunks"] if c.get("doc_id") != doc_id]
            else:
                store["collections"] = []
                store["documents"] = []
                store["chunks"] = []
            save_json(INSTANCE_DIR / "data/rag_store.json", store)
            return 200, {"ok": True, "chunks_count": len(store["chunks"])}

    if path == "/api/rag/ingest" and method == "POST":
        content = str(body.get("content", "") or "")
        if not content.strip():
            return 400, {"ok": False, "error": "Document 'content' is required"}
        collection_name = str(body.get("collection", "default")).strip()
        if collection_name in (FILE_COLLECTION_ID, FILE_COLLECTION_NAME, SHARED_COLLECTION_ID, SHARED_COLLECTION_NAME):
            return 400, {"ok": False, "error": "Workspace files are indexed automatically. Choose another collection."}
        res = ingest_rag_document(
            INSTANCE_DIR,
            collection_name=collection_name,
            title=str(body.get("title", "Document")),
            content=content,
            chunk_size=int(body.get("chunk_size", 500) or 500),
            overlap=int(body.get("overlap", 80) or 80),
        )
        append_audit(INSTANCE_DIR, self_id, "rag.ingest", res["doc_id"], res["status"], {"chunks": res["chunks_added"]})
        return 200, res

    if path == "/api/rag/search" and method == "POST":
        q = str(body.get("query", "") or "").strip()
        mode = str(body.get("mode", "hybrid") or "hybrid").lower()
        top_k = int(body.get("top_k", 5) or 5)
        col_id = str(body.get("collection_id", "") or "")
        refresh_file_index(cfg)
        hits = search_rag(INSTANCE_DIR, q, top_k=top_k, mode=mode, collection_id=col_id)
        return 200, {"ok": True, "query": q, "mode": mode, "results": hits}

    if path == "/api/rag/export" and method == "GET":
        fmt = qs.get("format", ["json"])[0]
        mode = qs.get("mode", ["embedded"])[0]
        store = refresh_file_index(cfg)
        export_store = {
            "backend": store.get("backend", "commune_json_file_store"),
            "embedding_space": store.get("embedding_space"),
            "collections": store.get("collections", []),
            "documents": store.get("documents", []),
            "chunks": (
                [{k: v for k, v in c.items() if k != "embedding"} for c in store.get("chunks", [])]
                if mode == "raw"
                else store.get("chunks", [])
            ),
        }
        if fmt == "sqlite":
            db_path = INSTANCE_DIR / "rag.sqlite"
            conn = sqlite3.connect(str(db_path))
            conn.execute("CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, name TEXT)")
            conn.execute("CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, collection_id TEXT, title TEXT, content TEXT)")
            conn.execute("CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, doc_id TEXT, collection_id TEXT, title TEXT, text TEXT, embedding TEXT)")
            conn.execute("DELETE FROM collections")
            conn.execute("DELETE FROM documents")
            conn.execute("DELETE FROM chunks")
            for c in export_store["collections"]:
                conn.execute("INSERT INTO collections VALUES (?, ?)", (c.get("id", ""), c.get("name", "")))
            for d in export_store["documents"]:
                conn.execute("INSERT INTO documents VALUES (?, ?, ?, ?)", (d.get("id", ""), d.get("collection_id", ""), d.get("title", ""), d.get("content", "")))
            for ch in export_store["chunks"]:
                emb = json.dumps(ch.get("embedding")) if mode == "embedded" and "embedding" in ch else ""
                conn.execute(
                    "INSERT INTO chunks VALUES (?, ?, ?, ?, ?, ?)",
                    (ch.get("id", ""), ch.get("doc_id", ""), ch.get("collection_id", ""), ch.get("title", ""), ch.get("text", ""), emb),
                )
            conn.commit()
            conn.close()
            return 200, {"ok": True, "format": "sqlite", "mode": mode, "path": str(db_path), "chunks_count": len(export_store["chunks"])}
        return 200, {"ok": True, "format": "json", "mode": mode, "data": export_store}

    if path == "/api/rag/import" and method == "POST":
        fmt = body.get("format", "json")
        mode = body.get("mode", "embedded")
        rag_json_path = INSTANCE_DIR / "data/rag_store.json"
        if fmt == "sqlite":
            db_path = Path(body.get("path", str(INSTANCE_DIR / "rag.sqlite")))
            if not db_path.exists():
                return 404, {"ok": False, "error": f"SQLite file not found: {db_path}"}
            conn = sqlite3.connect(str(db_path))
            cols = [{"id": r[0], "name": r[1]} for r in conn.execute("SELECT id, name FROM collections")]
            doc_cols = [r[1] for r in conn.execute("PRAGMA table_info(documents)")]
            if "title" in doc_cols:
                docs = [{"id": r[0], "collection_id": r[1], "title": r[2], "content": r[3]} for r in conn.execute("SELECT id, collection_id, title, content FROM documents")]
            else:
                docs = [{"id": r[0], "collection_id": r[1], "title": r[0], "content": r[2]} for r in conn.execute("SELECT id, collection_id, content FROM documents")]
            ch_cols = [r[1] for r in conn.execute("PRAGMA table_info(chunks)")]
            chunks = []
            if "collection_id" in ch_cols:
                rows = conn.execute("SELECT id, doc_id, collection_id, title, text, embedding FROM chunks")
                for r in rows:
                    ch = {"id": r[0], "doc_id": r[1], "collection_id": r[2], "title": r[3], "text": r[4]}
                    if mode == "embedded" and r[5]:
                        ch["embedding"] = json.loads(r[5])
                    else:
                        ch["embedding"] = deterministic_embed(r[4], EMBED_DIM)
                    chunks.append(ch)
            else:
                rows = conn.execute("SELECT id, doc_id, text, embedding FROM chunks")
                for r in rows:
                    ch = {"id": r[0], "doc_id": r[1], "text": r[2]}
                    if mode == "embedded" and r[3]:
                        ch["embedding"] = json.loads(r[3])
                    else:
                        ch["embedding"] = deterministic_embed(r[2], EMBED_DIM)
                    chunks.append(ch)
            conn.close()
            store = load_rag_store(INSTANCE_DIR)
            store["collections"] = cols
            store["documents"] = docs
            store["chunks"] = chunks
            save_json(rag_json_path, store)
            return 200, {"ok": True, "format": "sqlite", "mode": mode, "counts": {"collections": len(cols), "documents": len(docs), "chunks": len(chunks)}}

        data = body.get("data", {})
        if not isinstance(data, dict):
            return 400, {"ok": False, "error": "'data' object required"}
        store = load_rag_store(INSTANCE_DIR)
        store["collections"] = data.get("collections", [])
        store["documents"] = data.get("documents", [])
        in_chunks = []
        for c in data.get("chunks", []):
            ch = dict(c)
            if mode == "raw" or not isinstance(ch.get("embedding"), list):
                ch["embedding"] = deterministic_embed(ch.get("text", ""), EMBED_DIM)
            in_chunks.append(ch)
        store["chunks"] = in_chunks
        save_json(rag_json_path, store)
        return 200, {"ok": True, "format": "json", "mode": mode, "counts": {"collections": len(store["collections"]), "documents": len(store["documents"]), "chunks": len(in_chunks)}}

    # Hierarchy & Inter-Instance Endpoints (Section 10)
    if path == "/api/hierarchy":
        hier = get_hierarchy_state(cfg)
        if method == "POST":
            if "presentation" in body and body["presentation"] in ("individual", "collective"):
                cfg["presentation"] = body["presentation"]
                save_json(INSTANCE_DIR / "commune.json", cfg)
                hier = get_hierarchy_state(cfg)
                recalculate_and_save_hierarchy(hier)
        refresh_members(hier["members"], lambda endpoint: fetch_node(endpoint, [self_id]), self_id)
        if hier.get("coordinator") not in hier["members"] or not hier["members"][hier["coordinator"]]["connected"]:
            hier["coordinator"] = self_id
        return 200, {"ok": True, "self": self_id, "parent": cfg.get("parent", "self"), "hierarchy": hier}

    if path == "/api/webui/select" and method == "POST":
        hier = get_hierarchy_state(cfg)
        target_inst = str(body.get("instance", self_id) or self_id)
        if target_inst not in hier["members"]:
            return 404, {"ok": False, "error": "Unknown node"}
        hier["webui_selected"] = target_inst
        recalculate_and_save_hierarchy(hier)
        append_audit(INSTANCE_DIR, "cli", "webui.transfer", target_inst, "executed", {})
        return 200, {"ok": True, "webui_selected": target_inst}

    if path == "/api/message" and method == "POST":
        recipient = str(body.get("recipient", "") or "").strip()
        msg_txt = str(body.get("message", "") or "").strip()
        chat_id, content = user_prefix(msg_txt)
        if chat_id is not None:
            return send_to_user(cfg, chat_id, content)
        if not recipient or not msg_txt:
            return 400, {"ok": False, "error": "Specify a node recipient or begin with a user address"}
        return route_inter_instance_message(cfg, recipient, msg_txt, sender=str(body.get("sender", self_id)))

    if path in ("/connect", "/reconnect", "/revoke") and method == "POST":
        hier = get_hierarchy_state(cfg)
        node_id = str(body.get("node_id", "") or "").strip()
        if not NODE_ID.fullmatch(node_id) or node_id == self_id:
            return 400, {"ok": False, "error": "Enter a valid child node ID distinct from this node"}
        if path == "/connect":
            if node_id in hier.get("revoked", []):
                return 403, {"ok": False, "error": f"Node '{node_id}' is revoked and cannot connect"}
            existing = hier["members"].get(node_id, {})
            try:
                endpoint = normalize_endpoint(body.get("endpoint") or existing.get("endpoint", ""))
                if endpoint == hier["members"][self_id]["endpoint"]:
                    raise ValueError("Cannot link this node to itself")
                remote = fetch_node(endpoint)
                if remote.get("node_id") != node_id:
                    raise ValueError(f"Endpoint reports node '{remote.get('node_id')}', expected '{node_id}'")
            except (OSError, ValueError) as exc:
                return 400, {"ok": False, "error": f"Could not link {node_id}: {exc}"}
            sen = existing.get("seniority")
            if not sen:
                sen = hier["next_seniority"]
                hier["next_seniority"] += 1
            hier["members"][node_id] = {
                **{key: remote[key] for key in ("agent_name", "model", "usable", "agent_mode",
                                                "delegate", "presentation") if key in remote},
                "node_id": node_id,
                "endpoint": endpoint,
                "parent": self_id,
                "depth": 1,
                "seniority": sen,
                "connected": True,
                "ts": int(time.time()),
            }
            recalculate_and_save_hierarchy(hier)
            append_audit(INSTANCE_DIR, node_id, "hierarchy.connect", self_id, "executed", {"seniority": sen})
            return 200, {"ok": True, "hierarchy": hier}

        if path == "/reconnect":
            if node_id in hier.get("revoked", []):
                return 403, {"ok": False, "error": "Revoked node cannot reconnect"}
            inc_rev = body.get("revision", hier.get("revision", 1))
            if type(inc_rev) is not int:
                return 400, {"ok": False, "error": "Revision must be an integer"}
            if inc_rev < int(hier.get("revision", 1)) and body.get("overwrite_authoritative"):
                return 409, {"ok": False, "error": "Stale revision rejected"}
            if node_id not in hier["members"]:
                return 404, {"ok": False, "error": "Unknown child node"}
            return handle_request("POST", "/connect", json.dumps(body))

        if path == "/revoke":
            if node_id not in hier["members"]:
                return 404, {"ok": False, "error": "Unknown child node"}
            # Support both full TICKET-0004 `change` map and simple `node_id` revocation
            change_map = body.get("change", {})
            if not isinstance(change_map, dict):
                return 400, {"ok": False, "error": "'change' parameter must be an object map"}
            target_depth = hier.get("members", {}).get(node_id, {}).get("depth", 1)
            # Apply child promotions in `change` map
            for child_id, dest in change_map.items():
                if child_id in hier.get("members", {}) and child_id not in (node_id, self_id):
                    new_depth = dest.get("depth", target_depth) if isinstance(dest, dict) else target_depth
                    if type(new_depth) is not int or new_depth < target_depth:
                        return 400, {"ok": False, "error": f"Cannot promote '{child_id}' above revoked depth {target_depth}"}
                    hier["members"][child_id]["depth"] = new_depth
                    hier["members"][child_id]["parent"] = dest.get("parent", self_id) if isinstance(dest, dict) else str(dest)
            # Revoke target node and any direct children omitted from `change`
            to_revoke = [node_id]
            for cid, cm in list(hier.get("members", {}).items()):
                if cm.get("parent") == node_id and cid not in change_map:
                    to_revoke.append(cid)
            for rid in to_revoke:
                if rid not in hier["revoked"]:
                    hier["revoked"].append(rid)
                hier.get("members", {}).pop(rid, None)
            recalculate_and_save_hierarchy(hier)
            append_audit(INSTANCE_DIR, self_id, "hierarchy.revoke", node_id, "executed", {"revoked": to_revoke})
            return 200, {"ok": True, "revoked_nodes": to_revoke, "hierarchy": hier}

    # Inherited FFA endpoints reconciled with JBO Commune (Section 5)
    if path == "/api/skills":
        return 200, {"ok": True, "skills": []}

    if path == "/api/packages":
        jbo_pkg = load_json(REPO_ROOT / "jbo.package.json", {})
        pkgs = [{
            "name": m.replace("packages/commune/", "").replace(".jbo", ""),
            "version": jbo_pkg.get("version", "0.0.1"),
            "installed": True,
            "description": f"JBO Commune module ({m})",
        } for m in (jbo_pkg.get("outputs", [{}])[0].get("sources", []))]
        return 200, {"ok": True, "packages": pkgs}

    if path == "/api/pkg":
        return 501, {
            "ok": False,
            "error": "External Lua package manager (/api/pkg) is unsupported in JBO Commune; modules are compiled via jbo.package.json and communed.sources.",
        }

    return 404, {"ok": False, "error": f"Unknown endpoint: {path}"}


def main():
    headers = None
    if sys.argv[1:] == ["--http"]:
        request_file = INSTANCE_DIR / "data/http-request.bin"
        raw = request_file.read_bytes()
        request_file.unlink()
        header, _, body = raw.partition(b"\r\n\r\n")
        line, _, raw_headers = header.partition(b"\r\n")
        words = line.decode("ascii", errors="replace").split()
        method, raw_path = words[:2] if len(words) >= 2 else ("", "")
        headers = BytesHeaderParser().parsebytes(raw_headers)
        body_str = body.decode("utf-8", errors="replace")
        resp_file = INSTANCE_DIR / "data/http-response.bin"
    elif len(sys.argv) == 5:
        method, raw_path, req_body_file, resp_file = sys.argv[1:]
        body_str = read_text(Path(req_body_file))
    else:
        sys.exit(1)

    status, data = handle_request(method, raw_path, body_str, headers=headers)
    reason = {
        200: "OK",
        202: "Accepted",
        400: "Bad Request",
        401: "Unauthorized",
        403: "Forbidden",
        404: "Not Found",
        409: "Conflict",
        501: "Not Implemented",
        502: "Bad Gateway",
    }.get(status, "OK")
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
