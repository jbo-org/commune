#!/usr/bin/env python3
"""Modular Commune runtime services: permissions, tool broker, approvals,
audit journal, scratchpad revisions, ticket board, hierarchy routing, and RAG.
"""
import hashlib
import json
import math
import os
import re
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

from commune_peer import NoRedirect, is_local_endpoint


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
    return path.read_text(encoding="utf-8", errors="replace")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# 1. Declarative Permission Strings (TICKET-0008 / TICKET-0011)
# ---------------------------------------------------------------------------

FS_CAPABILITIES = {"fs.read", "fs.write", "fs.list", "fs.delete", "jbo.run"}


def canonicalize_target(cap: str, target: str, base_dir: Path) -> str:
    t = (target or "*").strip()
    if t in ("*", "**"):
        return t
    if cap in FS_CAPABILITIES:
        p = Path(t).expanduser()
        if not p.is_absolute():
            p = (base_dir / p).resolve()
        else:
            p = p.resolve()
        return str(p)
    return t


def validate_permission_rules(rules) -> tuple:
    if not isinstance(rules, list):
        return False, ["Permissions must be a JSON array of strings."]
    errors = []
    for idx, r in enumerate(rules):
        if not isinstance(r, str) or not r.strip():
            errors.append(f"Rule #{idx} must be a non-empty string.")
            continue
        s = r.strip()
        body = s[1:] if s.startswith("!") else s
        if body in ("*", "**"):
            continue
        if ":" not in body:
            errors.append(f"Rule #{idx} ('{s}') must use 'capability:target' syntax.")
            continue
        cap, tgt = body.split(":", 1)
        if not cap.strip() or not tgt.strip():
            errors.append(f"Rule #{idx} ('{s}') has empty capability or target.")
    return len(errors) == 0, errors


def _wildcard_match(pattern: str, value: str) -> bool:
    if pattern in ("*", "**"):
        return True
    # Escape regex specials except *
    parts = re.split(r"(\*\*|\*)", pattern)
    regex = "^"
    for p in parts:
        if p == "**":
            regex += ".*"
        elif p == "*":
            regex += "[^/]*"
        else:
            regex += re.escape(p)
    regex += "$"
    return re.match(regex, value) is not None


def rule_matches(rule_body: str, cap: str, target: str, base_dir: Path) -> bool:
    if rule_body in ("*", "**"):
        return True
    if ":" not in rule_body:
        return False
    r_cap, r_tgt = rule_body.split(":", 1)
    if not _wildcard_match(r_cap.strip(), cap):
        return False
    r_tgt = r_tgt.strip()
    if r_tgt in ("*", "**"):
        return True
    canon_val = canonicalize_target(cap, target, base_dir)
    if cap in FS_CAPABILITIES and r_tgt not in ("*", "**"):
        # Canonicalize pattern base while preserving * / ** suffix
        wildcard_idx = r_tgt.find("*")
        if wildcard_idx > 0:
            prefix_part = r_tgt[:wildcard_idx].rstrip("/")
            suffix_part = r_tgt[len(prefix_part):]
            p = Path(prefix_part).expanduser()
            canon_prefix = str((base_dir / p).resolve() if not p.is_absolute() else p.resolve())
            canon_pat = canon_prefix + suffix_part
        elif wildcard_idx == 0:
            canon_pat = r_tgt
        else:
            p = Path(r_tgt).expanduser()
            canon_pat = str((base_dir / p).resolve() if not p.is_absolute() else p.resolve())
        if _wildcard_match(canon_pat, canon_val):
            return True
    return _wildcard_match(r_tgt, target) or _wildcard_match(r_tgt, canon_val)


def evaluate_permission(permissions: list, cap: str, target: str, base_dir: Path) -> dict:
    """Order-independent evaluation: deny-by-default; explicit '!' denial overrides allow."""
    matched_allows = []
    matched_denies = []
    for raw_rule in (permissions or []):
        if not isinstance(raw_rule, str):
            continue
        s = raw_rule.strip()
        if not s:
            continue
        if s.startswith("!"):
            if rule_matches(s[1:].strip(), cap, target, base_dir):
                matched_denies.append(s)
        else:
            if rule_matches(s, cap, target, base_dir):
                matched_allows.append(s)
    allowed = (len(matched_allows) > 0) and (len(matched_denies) == 0)
    reason = "denied_by_explicit_rule" if matched_denies else ("allowed" if matched_allows else "denied_by_default")
    return {
        "allowed": allowed,
        "capability": cap,
        "target": canonicalize_target(cap, target, base_dir),
        "reason": reason,
        "matched_allows": matched_allows,
        "matched_denies": matched_denies,
    }


# ---------------------------------------------------------------------------
# 2. Audit Journal & Approval Broker (TICKET-0006 / Section 9)
# ---------------------------------------------------------------------------

def append_audit(instance_dir: Path, actor: str, action: str, target: str, outcome: str, details: dict = None) -> dict:
    audit_path = instance_dir / "data/audit.json"
    entries = load_json(audit_path, [])
    entry = {
        "id": f"aud_{int(time.time() * 1000)}_{len(entries) + 1}",
        "ts": int(time.time()),
        "actor": actor,
        "action": action,
        "target": target,
        "outcome": outcome,
        "details": details or {},
    }
    entries.append(entry)
    save_json(audit_path, entries[-500:])
    return entry


def compute_args_hash(tool_name: str, args: dict) -> str:
    canonical = json.dumps({"tool": tool_name, "args": args or {}}, sort_keys=True)
    return sha256_hex(canonical)


def tool_requires_approval(cfg: dict, tool_name: str, target: str, base_dir: Path) -> bool:
    req_rules = cfg.get("agent", {}).get("approval_required", [])
    if not isinstance(req_rules, list) or not req_rules:
        return False
    for r in req_rules:
        if not isinstance(r, str) or not r.strip():
            continue
        s = r.strip()
        if ":" in s:
            if rule_matches(s, tool_name, target, base_dir):
                return True
        elif _wildcard_match(s, tool_name):
            return True
    return False


def create_pending_approval(instance_dir: Path, requester: str, tool_name: str, args: dict, target: str) -> dict:
    app_path = instance_dir / "data/approvals.json"
    items = load_json(app_path, [])
    ahash = compute_args_hash(tool_name, args)
    # Reuse existing pending approval if identical
    for it in items:
        if it.get("status") == "pending" and it.get("args_hash") == ahash and it.get("requester") == requester:
            return it
    rec = {
        "id": f"apr_{int(time.time() * 1000)}_{len(items) + 1}",
        "ts": int(time.time()),
        "requester": requester,
        "tool": tool_name,
        "args": args or {},
        "target": target,
        "args_hash": ahash,
        "status": "pending",
        "used": False,
        "reviewer": None,
        "decided_at": None,
        "result": None,
    }
    items.append(rec)
    save_json(app_path, items)
    append_audit(instance_dir, requester, tool_name, target, "pending_approval", {"approval_id": rec["id"], "args_hash": ahash})
    return rec


# ---------------------------------------------------------------------------
# 3. Functional Scratchpads with Revisions & Conflict Detection (Section 13)
# ---------------------------------------------------------------------------

def get_scratchpad_state(instance_dir: Path) -> dict:
    sp_file = instance_dir / "SCRATCHPAD.md"
    meta_file = instance_dir / "data/scratchpad_meta.json"
    content = read_text(sp_file, f"# Scratchpad ({instance_dir.name})\n")
    meta = load_json(meta_file, None)
    cur_hash = sha256_hex(content)
    if not isinstance(meta, dict):
        meta = {
            "revision": 1,
            "sha256": cur_hash,
            "updated_at": int(time.time()),
            "history": [{"revision": 1, "ts": int(time.time()), "author": "system", "summary": "Initial scratchpad", "sha256": cur_hash}],
            "proposals": [],
        }
        save_json(meta_file, meta)
    elif meta.get("sha256") != cur_hash:
        # Detect external disk edit and advance revision cleanly
        meta["revision"] = int(meta.get("revision", 1)) + 1
        meta["sha256"] = cur_hash
        meta["updated_at"] = int(time.time())
        meta.setdefault("history", []).append({
            "revision": meta["revision"],
            "ts": meta["updated_at"],
            "author": "disk",
            "summary": "Restored external file modification",
            "sha256": cur_hash,
        })
        save_json(meta_file, meta)
    return {"content": content, "meta": meta}


def update_scratchpad(instance_dir: Path, new_content: str, author: str = "owner", expected_revision=None, summary: str = "Direct update") -> tuple:
    state = get_scratchpad_state(instance_dir)
    meta = state["meta"]
    cur_rev = int(meta.get("revision", 1))
    if expected_revision is not None and int(expected_revision) != cur_rev:
        return 409, {
            "ok": False,
            "error": f"Scratchpad revision conflict: expected {expected_revision}, current is {cur_rev}",
            "current_revision": cur_rev,
            "current_content": state["content"],
        }
    (instance_dir / "SCRATCHPAD.md").write_text(new_content, encoding="utf-8")
    new_rev = cur_rev + 1
    new_hash = sha256_hex(new_content)
    now = int(time.time())
    meta["revision"] = new_rev
    meta["sha256"] = new_hash
    meta["updated_at"] = now
    meta.setdefault("history", []).append({
        "revision": new_rev,
        "ts": now,
        "author": author,
        "summary": summary,
        "sha256": new_hash,
    })
    meta["history"] = meta["history"][-100:]
    save_json(instance_dir / "data/scratchpad_meta.json", meta)
    append_audit(instance_dir, author, "scratchpad.write", "local", "executed", {"revision": new_rev})
    return 200, {"ok": True, "revision": new_rev, "content": new_content, "meta": meta}


def propose_scratchpad_change(instance_dir: Path, proposer: str, proposed_content: str, reason: str = "", base_revision=None) -> dict:
    state = get_scratchpad_state(instance_dir)
    meta = state["meta"]
    cur_rev = int(meta.get("revision", 1))
    b_rev = int(base_revision) if base_revision is not None else cur_rev
    proposals = meta.setdefault("proposals", [])
    prop = {
        "id": f"sp_prop_{int(time.time() * 1000)}_{len(proposals) + 1}",
        "ts": int(time.time()),
        "proposer": proposer,
        "base_revision": b_rev,
        "proposed_content": proposed_content,
        "reason": reason or "Scratchpad modification request",
        "status": "pending",
        "reviewer": None,
        "decided_at": None,
    }
    proposals.append(prop)
    save_json(instance_dir / "data/scratchpad_meta.json", meta)
    append_audit(instance_dir, proposer, "scratchpad.propose", "local", "queued", {"proposal_id": prop["id"], "base_revision": b_rev})
    return prop


def decide_scratchpad_proposal(instance_dir: Path, proposal_id: str, decision: str, reviewer: str = "owner", force: bool = False) -> tuple:
    state = get_scratchpad_state(instance_dir)
    meta = state["meta"]
    cur_rev = int(meta.get("revision", 1))
    target = None
    for p in meta.get("proposals", []):
        if p.get("id") == proposal_id:
            target = p
            break
    if not target:
        return 404, {"ok": False, "error": f"Proposal '{proposal_id}' not found"}
    if target.get("status") != "pending":
        return 400, {"ok": False, "error": f"Proposal '{proposal_id}' already {target.get('status')}"}

    if decision == "reject":
        target["status"] = "rejected"
        target["reviewer"] = reviewer
        target["decided_at"] = int(time.time())
        save_json(instance_dir / "data/scratchpad_meta.json", meta)
        append_audit(instance_dir, reviewer, "scratchpad.reject", proposal_id, "rejected", {"proposer": target.get("proposer")})
        return 200, {"ok": True, "proposal": target, "revision": cur_rev}

    if decision == "approve":
        if int(target.get("base_revision", cur_rev)) != cur_rev and not force:
            return 409, {
                "ok": False,
                "error": f"Conflicting revision: proposal based on r{target.get('base_revision')}, current is r{cur_rev}",
                "current_revision": cur_rev,
                "proposal": target,
            }
        target["status"] = "approved"
        target["reviewer"] = reviewer
        target["decided_at"] = int(time.time())
        save_json(instance_dir / "data/scratchpad_meta.json", meta)
        st, res = update_scratchpad(
            instance_dir,
            target.get("proposed_content", ""),
            author=f"{target.get('proposer')} (approved by {reviewer})",
            expected_revision=None,
            summary=target.get("reason", "Approved proposal"),
        )
        return st, {"ok": st == 200, "proposal": target, "revision": res.get("revision"), "content": res.get("content")}

    return 400, {"ok": False, "error": "decision must be 'approve' or 'reject'"}


def fetch_ancestor_scratchpads(cfg: dict, max_hops: int = 4) -> list:
    ancestors = []
    self_port = int(cfg.get("port", os.environ.get("COMMUNE_PORT", 8787)))
    self_eps = {"self", "", f"127.0.0.1:{self_port}", f"http://127.0.0.1:{self_port}"}
    parent = str(cfg.get("parent", "self") or "self").strip()
    seen = set(self_eps)
    hops = 0
    while parent not in seen and hops < max_hops:
        seen.add(parent)
        hops += 1
        url = parent if parent.startswith("http") else f"http://{parent}"
        try:
            headers = {}
            token = os.environ.get("COMMUNE_ADMIN_TOKEN", "")
            if token and is_local_endpoint(urllib.parse.urlsplit(url)):
                headers["Authorization"] = "Bearer " + token
            req = urllib.request.Request(f"{url.rstrip('/')}/api/scratchpad?scope=local", headers=headers)
            opener = urllib.request.build_opener(NoRedirect())
            with opener.open(req, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                ancestors.append({
                    "endpoint": parent,
                    "instance": data.get("instance", parent),
                    "revision": data.get("revision", 1),
                    "content": data.get("content", ""),
                })
                parent = str(data.get("parent", "self") or "self").strip()
        except Exception as e:
            ancestors.append({"endpoint": parent, "error": str(e)})
            break
    return ancestors


# ---------------------------------------------------------------------------
# 4. Ticket Board Parser & Writer (Section 12)
# ---------------------------------------------------------------------------

TICKET_COMMENTS_HEADING = re.compile(r"(?m)^## Comments[ \t]*$")
YAML_TICKET_COMMENT = re.compile(
    r"(?m)^---[ \t]*\n"
    r"author:[ \t]*(?P<author>[^\n]*)\n"
    r"ts:[ \t]*(?P<ts>[^\n]*)\n"
    r"content:[ \t]*\|(?:2)?-[ \t]*\n"
    r"(?P<content>(?:  [^\n]*\n|\n)*)"
    r"^---[ \t]*$"
)
LEGACY_TICKET_COMMENT = re.compile(r"(?m)^###[ \t]+Comment[ \t]*\(([^)\n]*)\)[ \t]*$")


def split_ticket_comments(text):
    heading = TICKET_COMMENTS_HEADING.search(text)
    return (text[:heading.start()], text[heading.end():]) if heading else (text, "")


def format_ticket_comment(author, timestamp, content):
    body = "\n".join("  " + line if line else "" for line in content.rstrip("\n").split("\n"))
    return (
        "---\n"
        f"author: {json.dumps(author, ensure_ascii=False)}\n"
        f"ts: {json.dumps(timestamp, ensure_ascii=False)}\n"
        f"content: |2-\n{body}\n"
        "---"
    )


def append_ticket_comment(text, author, content):
    if not TICKET_COMMENTS_HEADING.search(text):
        text = text.rstrip() + "\n\n## Comments"
    timestamp = datetime.now().astimezone().isoformat(timespec="seconds")
    return text.rstrip() + "\n\n" + format_ticket_comment(author, timestamp, content) + "\n"


def ticket_comment_scalar(value):
    value = value.strip()
    if value.startswith('"'):
        try:
            decoded = json.loads(value)
            if isinstance(decoded, str):
                return decoded
        except ValueError:
            pass
    if len(value) >= 2 and value.startswith("'") and value.endswith("'"):
        return value[1:-1].replace("''", "'")
    return value


def legacy_ticket_comments(text):
    parts = LEGACY_TICKET_COMMENT.split(text)
    for index in range(1, len(parts), 2):
        author, _, timestamp = parts[index].partition("|")
        content = parts[index + 1].strip()
        # Earlier automated comments wrapped the entire message in a Markdown blockquote.
        lines = content.splitlines()
        if lines and all(line == ">" or line.startswith("> ") for line in lines):
            content = "\n".join(line[2:] for line in lines)
        yield {"author": author.strip() or "user", "ts": timestamp.strip(), "content": content}


def ticket_comment_order(comment):
    try:
        return datetime.fromisoformat(comment["ts"]).timestamp()
    except (ValueError, OverflowError, OSError):
        return float("-inf")


def parse_ticket_delivery(text):
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", text.strip(), flags=re.DOTALL)
    try:
        delivery = json.loads(fenced.group(1) if fenced else text)
    except ValueError:
        return {}
    if not isinstance(delivery, dict):
        return {}
    files = delivery.get("files")
    if not isinstance(files, list):
        return delivery
    report = delivery.get("report")
    if not isinstance(report, str) or not report.strip():
        report = next((item["report"] for item in files if isinstance(item, dict)
                       and set(item) == {"report"} and isinstance(item["report"], str)), "")
    return {**delivery, "report": report,
            "files": [item for item in files if not isinstance(item, dict) or set(item) != {"report"}]}


def previous_ticket_run_summary(content):
    heading, _, response = content.partition("\n\n")
    if not re.fullmatch(r"Agent run ticket-[a-f0-9]{32}", heading):
        return ""
    delivery = parse_ticket_delivery(response)
    if not delivery or not isinstance(delivery.get("files"), list):
        return ""
    report = delivery.get("report")
    text = "Commune recorded no confirmed file saves for this response."
    if isinstance(report, str) and report.strip():
        text += "\n\n### Agent-reported summary\n\n" + report.strip()
    names = [item["path"] for item in delivery["files"] if isinstance(item, dict)
             and isinstance(item.get("path"), str) and re.fullmatch(r"[\w./-]+", item["path"])]
    if names:
        text += "\n\n### File proposals\n\n" + "\n".join(f"- `{name}`" for name in names)
    return text


def parse_ticket_comments(text):
    comments = []
    end = 0
    for match in YAML_TICKET_COMMENT.finditer(text):
        comments.extend(legacy_ticket_comments(text[end:match.start()]))
        comments.append({
            "author": ticket_comment_scalar(match["author"]) or "user",
            "ts": ticket_comment_scalar(match["ts"]),
            "content": "\n".join(line[2:] for line in match["content"].split("\n")).rstrip("\n"),
        })
        end = match.end()
    comments.extend(legacy_ticket_comments(text[end:]))
    for comment in comments:
        summary = previous_ticket_run_summary(comment["content"])
        if summary:
            comment["display_content"] = summary
    return sorted(comments, key=ticket_comment_order)


def parse_ticket_markdown(tf: Path) -> dict:
    txt, comment_section = split_ticket_comments(read_text(tf))
    lines = txt.splitlines()
    title = tf.stem
    status_val = "COMPLETE" if ".complete" in tf.name else "OPEN"
    priority_val = "MEDIUM"
    assigned = []
    depends_on = []
    linked_sessions = []
    previous_ticket = ""

    for line in lines[:30]:
        s = line.strip()
        if s.startswith("# "):
            title = s[2:].strip()
        elif s.lower().startswith("**status:**"):
            raw_st = s.split(":", 1)[1].replace("*", "").strip().upper().replace(" ", "_")
            if ".complete" not in tf.name and raw_st:
                status_val = raw_st
        elif s.lower().startswith("**priority:**"):
            priority_val = s.split(":", 1)[1].replace("*", "").strip().upper() or "MEDIUM"
        elif s.lower().startswith("**assigned to:**") or s.lower().startswith("**nodes:**"):
            val = s.split(":", 1)[1].replace("*", "").strip()
            assigned = [x.strip() for x in val.split(",") if x.strip()]
        elif s.lower().startswith("**depends on:**") or s.lower().startswith("**related:**"):
            val = s.split(":", 1)[1].replace("*", "").strip()
            depends_on = [x.strip() for x in val.split(",") if x.strip()]
        elif s.lower().startswith("**previous ticket:**"):
            previous_ticket = s[len("**Previous ticket:**"):].strip()
        elif s.lower().startswith("**linked sessions:**"):
            val = s.split(":", 1)[1].replace("*", "").strip()
            linked_sessions = [x.strip() for x in val.split(",") if x.strip()]

    if ".complete" in tf.name:
        status_val = "COMPLETE"

    checked = len(re.findall(r"^\s*-\s*\[[xX]\]", txt, flags=re.MULTILINE))
    unchecked = len(re.findall(r"^\s*-\s*\[\s\]", txt, flags=re.MULTILINE))
    total_checks = checked + unchecked
    if status_val == "COMPLETE":
        progress = 100
    elif total_checks > 0:
        progress = int(round((checked / total_checks) * 100))
    else:
        progress = 50 if status_val == "IN_PROGRESS" else 0

    comments = parse_ticket_comments(comment_section)

    m_num = re.match(r"^(\d{4})", tf.name)
    ticket_id = f"TICKET-{m_num.group(1)}" if m_num else tf.stem.replace(".complete", "")

    return {
        "id": ticket_id,
        "filename": tf.name,
        "title": title,
        "status": status_val,
        "priority": priority_val,
        "assigned_to": assigned,
        "depends_on": depends_on,
        "linked_sessions": linked_sessions,
        "previous_ticket": previous_ticket,
        "checked_tasks": checked,
        "total_tasks": total_checks,
        "progress": progress,
        "comments_count": len(comments),
        "comments": comments,
    }


def upsert_header_field(txt: str, label: str, value: str) -> str:
    pattern = re.compile(rf"^\*\*{re.escape(label)}:\*\*.*$", flags=re.MULTILINE | re.IGNORECASE)
    replacement = f"**{label}:** {value}"
    if pattern.search(txt):
        return pattern.sub(replacement, txt, count=1)
    lines = txt.splitlines()
    insert_idx = 1 if lines and lines[0].startswith("# ") else 0
    lines.insert(insert_idx, "")
    lines.insert(insert_idx + 1, replacement)
    return "\n".join(lines) + ("\n" if txt.endswith("\n") else "")


# ---------------------------------------------------------------------------
# 5. RAG Vector Math, Deterministic/Live Embeddings & Hybrid RRF (Section 14)
# ---------------------------------------------------------------------------

EMBED_DIM = 64


def deterministic_embed(text: str, dim: int = EMBED_DIM) -> list:
    """Native deterministic L2-normalized token-hash projection embedding."""
    vec = [0.0] * dim
    tokens = re.findall(r"[a-z0-9_]+", (text or "").lower())
    if not tokens:
        return vec
    for tok in tokens:
        h = hashlib.sha256(tok.encode("utf-8")).digest()
        for j in range(4):
            idx = h[j * 2] % dim
            sign = 1.0 if (h[j * 2 + 1] & 1) == 0 else -1.0
            vec[idx] += sign * (1.0 + (h[j + 8] / 255.0))
    mag = math.sqrt(sum(x * x for x in vec))
    if mag > 0:
        vec = [round(x / mag, 6) for x in vec]
    return vec


def cosine_similarity(v1: list, v2: list) -> float:
    if not v1 or not v2 or len(v1) != len(v2):
        return 0.0
    dot = sum(a * b for a, b in zip(v1, v2))
    m1 = math.sqrt(sum(a * a for a in v1))
    m2 = math.sqrt(sum(b * b for b in v2))
    if m1 <= 0.0 or m2 <= 0.0:
        return 0.0
    return dot / (m1 * m2)


def chunk_document(text: str, chunk_size: int = 500, overlap: int = 80) -> list:
    clean = (text or "").strip()
    if not clean:
        return []
    chunk_size = max(80, int(chunk_size))
    overlap = max(0, min(int(overlap), chunk_size // 2))
    chunks = []
    start = 0
    n = len(clean)
    while start < n:
        end = min(n, start + chunk_size)
        chunks.append(clean[start:end].strip())
        if end >= n:
            break
        start = max(start + 1, end - overlap)
    return [c for c in chunks if c]


def load_rag_store(instance_dir: Path) -> dict:
    p = instance_dir / "data/rag_store.json"
    store = load_json(p, None)
    if not isinstance(store, dict):
        store = {
            "backend": "commune_json_file_store",
            "embedding_space": {"provider": "commune-local", "model": "hash-proj-64", "dimensions": EMBED_DIM, "normalized": True},
            "collections": [],
            "documents": [],
            "chunks": [],
        }
    store.setdefault("backend", "commune_json_file_store")
    store.setdefault("embedding_space", {"provider": "commune-local", "model": "hash-proj-64", "dimensions": EMBED_DIM, "normalized": True})
    store.setdefault("collections", [])
    store.setdefault("documents", [])
    store.setdefault("chunks", [])
    return store


def ingest_rag_document(instance_dir: Path, collection_name: str, title: str, content: str, chunk_size: int = 500, overlap: int = 80) -> dict:
    store = load_rag_store(instance_dir)
    col_name = (collection_name or "default").strip() or "default"
    col = next((c for c in store["collections"] if c.get("name") == col_name or c.get("id") == col_name), None)
    if not col:
        col = {"id": f"col_{re.sub(r'[^a-zA-Z0-9_-]', '_', col_name)}", "name": col_name, "created_at": int(time.time())}
        store["collections"].append(col)

    doc_title = (title or "Untitled").strip()
    existing = next((d for d in store["documents"] if d.get("collection_id") == col["id"] and d.get("title") == doc_title), None)
    result = index_rag_document(store, col["id"], doc_title, content, existing, chunk_size, overlap)
    if result["status"] != "unchanged":
        save_json(instance_dir / "data/rag_store.json", store)
    return result


def index_rag_document(store, collection_id, doc_title, content, existing=None, chunk_size=500, overlap=80):
    content_hash = sha256_hex(content)
    if existing and existing.get("content_hash") == content_hash:
        return {"ok": True, "status": "unchanged", "doc_id": existing["id"], "collection_id": collection_id, "chunks_added": 0}

    if existing:
        doc_id = existing["id"]
        existing["content"] = content
        existing["content_hash"] = content_hash
        existing["updated_at"] = int(time.time())
        store["chunks"] = [ch for ch in store["chunks"] if ch.get("doc_id") != doc_id]
        status = "reindexed"
    else:
        doc_id = f"doc_{int(time.time() * 1000)}_{len(store['documents']) + 1}"
        store["documents"].append({
            "id": doc_id,
            "collection_id": collection_id,
            "title": doc_title,
            "content": content,
            "content_hash": content_hash,
            "updated_at": int(time.time()),
        })
        status = "indexed"

    pieces = chunk_document(content, chunk_size=chunk_size, overlap=overlap)
    for idx, txt in enumerate(pieces):
        store["chunks"].append({
            "id": f"{doc_id}_ch{idx}",
            "doc_id": doc_id,
            "collection_id": collection_id,
            "title": doc_title,
            "text": txt,
            "embedding": deterministic_embed(txt, EMBED_DIM),
        })

    return {"ok": True, "status": status, "doc_id": doc_id, "collection_id": collection_id, "chunks_added": len(pieces)}


def search_rag(instance_dir: Path, query: str, top_k: int = 4, mode: str = "hybrid",
               collection_id: str = "", exclude_role_files: bool = False) -> list:
    store = load_rag_store(instance_dir)
    chunks = store.get("chunks", [])
    if collection_id:
        chunks = [c for c in chunks if c.get("collection_id") == collection_id]
    if exclude_role_files:
        prefixes = ("markdown/current/", "markdown/saved/soul/", "markdown/saved/instructions/",
                    "markdown/saved/persona/", "markdown/saved/system_prompt/")
        chunks = [c for c in chunks if not (
            c.get("collection_id") == "workspace:files" and c.get("title", "").startswith(prefixes)
        )]
    if not chunks or not (query or "").strip():
        return []

    q_vec = deterministic_embed(query, EMBED_DIM)
    q_terms = set(re.findall(r"[a-z0-9_]+", query.lower()))

    sem_scores = []
    lex_scores = []
    for ch in chunks:
        emb = ch.get("embedding")
        if not isinstance(emb, list) or len(emb) != EMBED_DIM:
            emb = deterministic_embed(ch.get("text", ""), EMBED_DIM)
        sem = cosine_similarity(q_vec, emb)
        c_terms = re.findall(r"[a-z0-9_]+", (ch.get("text", "") + " " + ch.get("title", "")).lower())
        overlap_cnt = sum(1 for t in q_terms if t in c_terms) if q_terms else 0
        lex = overlap_cnt / max(1, len(q_terms))
        sem_scores.append((sem, ch))
        lex_scores.append((lex, ch))

    sem_ranked = sorted(sem_scores, key=lambda x: x[0], reverse=True)
    lex_ranked = sorted(lex_scores, key=lambda x: x[0], reverse=True)

    rrf = {}
    meta_map = {}
    for rank, (sc, ch) in enumerate(sem_ranked, start=1):
        cid = ch["id"]
        meta_map[cid] = {"chunk": ch, "semantic_score": round(sc, 4), "lexical_score": 0.0}
        if mode in ("semantic", "hybrid"):
            rrf[cid] = rrf.get(cid, 0.0) + (1.0 / (60 + rank))
    for rank, (sc, ch) in enumerate(lex_ranked, start=1):
        cid = ch["id"]
        meta_map.setdefault(cid, {"chunk": ch, "semantic_score": 0.0, "lexical_score": 0.0})
        meta_map[cid]["lexical_score"] = round(sc, 4)
        if mode in ("lexical", "hybrid") and sc > 0:
            rrf[cid] = rrf.get(cid, 0.0) + (1.2 / (60 + rank))

    results = []
    for cid, score in sorted(rrf.items(), key=lambda x: x[1], reverse=True)[: max(1, int(top_k))]:
        m = meta_map[cid]
        ch = m["chunk"]
        if m["semantic_score"] <= 0.0 and m["lexical_score"] <= 0.0:
            continue
        results.append({
            "chunk_id": cid,
            "doc_id": ch.get("doc_id", ""),
            "collection_id": ch.get("collection_id", ""),
            "title": ch.get("title", ""),
            "text": ch.get("text", ""),
            "score": round(score, 5),
            "semantic_score": m["semantic_score"],
            "lexical_score": m["lexical_score"],
        })
    return results
