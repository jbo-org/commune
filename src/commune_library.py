"""Workspace-local agent setups and named Markdown revisions."""
import hashlib
import json
import os
import re
import tempfile
import time
import uuid
from pathlib import Path
from urllib.parse import quote, unquote

from commune_core import index_rag_document, load_json, load_rag_store, read_text, validate_permission_rules


ROLE_FILES = {"soul": "SOUL.md", "instructions": "INSTRUCTIONS.md", "persona": "PERSONA.md"}
CURRENT_FILES = {**ROLE_FILES, "system_prompt": "SYSTEM_PROMPT.md"}
MARKDOWN_TYPES = {**CURRENT_FILES, "other": "Other Markdown"}
FILE_COLLECTION_ID = "workspace:files"
FILE_COLLECTION_NAME = "Workspace files"
SHARED_COLLECTION_ID = "workspace:shared"
SHARED_COLLECTION_NAME = "Shared files"
TEXT_SUFFIXES = {
    ".md", ".markdown", ".txt", ".rst", ".csv", ".json", ".toml", ".yaml", ".yml",
    ".py", ".js", ".ts", ".css", ".html", ".sh", ".lua", ".go", ".c", ".h", ".jbo",
}


def write_atomically(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        staged = stream.name
        try:
            stream.write(content)
            stream.close()
            os.replace(staged, path)
        finally:
            if os.path.exists(staged):
                os.unlink(staged)


def write_json(path, value):
    write_atomically(path, json.dumps(value, indent=2))


def current_folder(workspace, cfg):
    folder = workspace / "markdown/current"
    folder.mkdir(parents=True, exist_ok=True)
    for kind, filename in CURRENT_FILES.items():
        target = folder / filename
        if target.exists():
            continue
        legacy = workspace / filename
        if kind in ROLE_FILES and legacy.is_file():
            os.replace(legacy, target)
        else:
            prompt = (cfg.get("agent") or {}).get("system_prompt", "") if kind == "system_prompt" else ""
            write_atomically(target, str(prompt or ""))
    return folder


def current_documents(workspace, cfg):
    folder = current_folder(workspace, cfg)
    return {kind: read_text(folder / filename) for kind, filename in CURRENT_FILES.items()}


def write_current_document(workspace, cfg, kind, content):
    write_atomically(current_folder(workspace, cfg) / CURRENT_FILES[kind], content)


def config_with_current_prompt(cfg, prompt):
    return {**cfg, "agent": {**(cfg.get("agent") or {}), "system_prompt": prompt}}


def current_setup(workspace, cfg, documents=None):
    documents = dict(documents) if documents is not None else current_documents(workspace, cfg)
    prompt = documents.pop("system_prompt")
    return {"agent": config_with_current_prompt(cfg, prompt)["agent"], "documents": documents}


def agent_setups(workspace, cfg, method, body, documents=None):
    path = workspace / "data/agent-setups.json"
    setups = load_json(path, [])
    current = current_setup(workspace, cfg, documents)
    for entry in setups:
        entry["setup"]["agent"].setdefault("system_prompt", "")
    if method == "GET":
        return 200, {
            "ok": True,
            "active_id": next((entry["id"] for entry in reversed(setups) if entry["setup"] == current), None),
            "setups": [
                {"id": entry["id"], "name": entry["name"], "agent_name": entry["setup"]["agent"].get("name", ""),
                 "model": entry["setup"]["agent"].get("model", ""), "saved_at": entry["saved_at"]}
                for entry in setups
            ],
        }

    if method == "POST" and body.get("action") == "save":
        name = body.get("name")
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 100:
            return 400, {"ok": False, "error": "Enter a setup name of up to 100 characters"}
        name = name.strip()
        if any(entry["name"].casefold() == name.casefold() for entry in setups):
            return 409, {"ok": False, "error": "That setup name is already in use. Choose a new name."}
        entry = {"id": uuid.uuid4().hex, "name": name, "setup": current, "saved_at": int(time.time())}
        write_json(path, [*setups, entry])
        return 200, {"ok": True, "id": entry["id"], "name": name}

    if method == "POST" and body.get("action") == "activate":
        entry = next((entry for entry in setups if entry["id"] == body.get("id")), None)
        if entry is None:
            return 404, {"ok": False, "error": "Agent setup not found"}
        setup = entry["setup"]
        agent = setup["agent"].copy()
        if "permissions" in agent:
            valid, errors = validate_permission_rules(agent["permissions"])
            if not valid:
                return 400, {"ok": False, "error": "The setup contains invalid permissions", "details": errors}
        # Keep node settings, including its address and linked delegate, in the workspace.
        prompt = agent.pop("system_prompt", "")
        for kind in ROLE_FILES:
            write_current_document(workspace, cfg, kind, setup["documents"][kind])
        write_current_document(workspace, cfg, "system_prompt", prompt)
        write_json(workspace / "commune.json", {**cfg, "agent": agent})
        return 200, {"ok": True, "id": entry["id"], "name": entry["name"]}

    return 400, {"ok": False, "error": "Choose save or activate"}


def revision_path(workspace, kind, name, version):
    folder = "doc-" + quote(name, safe=" -_")
    if len(folder) > 240:
        folder = folder[:210] + "-" + hashlib.sha256(name.encode()).hexdigest()[:16]
    return workspace / "markdown/saved" / kind / folder / f"v{version}.md"


def save_revision(workspace, entry):
    path = revision_path(workspace, entry["kind"], entry["name"], entry["version"])
    metadata = {key: value for key, value in entry.items() if key != "content"}
    write_json(path.with_suffix(".json"), metadata)
    write_atomically(path, entry["content"])
    return {**entry, "path": path.relative_to(workspace).as_posix()}


def migrate_markdown_versions(workspace):
    legacy = workspace / "data/markdown-library.json"
    if legacy.is_file():
        for entry in load_json(legacy, []):
            if entry.get("kind") not in MARKDOWN_TYPES:
                continue
            path = revision_path(workspace, entry["kind"], entry["name"], entry["version"])
            if not path.is_file():
                save_revision(workspace, entry)
        # Keep the original data in case an external tool still needs it.
        os.replace(legacy, legacy.with_suffix(".migrated.json"))


def markdown_versions(workspace):
    migrate_markdown_versions(workspace)
    root = workspace / "markdown/saved"
    versions = []
    for kind in MARKDOWN_TYPES:
        for path in sorted((root / kind).glob("doc-*/v*.md")):
            match = re.fullmatch(r"v([1-9][0-9]*)", path.stem)
            if not match or not path.is_file():
                continue
            relative = path.relative_to(workspace).as_posix()
            metadata = load_json(path.with_suffix(".json"), {})
            versions.append({
                "id": metadata.get("id") or relative,
                "kind": kind,
                "name": metadata.get("name") or unquote(path.parent.name.removeprefix("doc-")),
                "version": int(match[1]),
                "saved_at": metadata.get("saved_at") or int(path.stat().st_mtime),
                "content": read_text(path),
                "path": relative,
            })
    return versions


def workspace_entries(workspace, area="markdown"):
    root = workspace / area
    if root.is_symlink() or not root.is_dir():
        return []
    entries = []
    for folder, dirs, files in os.walk(root):
        folder = Path(folder)
        dirs[:] = sorted(name for name in dirs if not name.startswith(".") and not (folder / name).is_symlink())
        entries.append({"path": folder.relative_to(workspace).as_posix(), "folder": True})
        for name in sorted(files):
            path = folder / name
            if (not name.startswith(".") and path.suffix.lower() in TEXT_SUFFIXES
                    and not path.is_symlink() and path.is_file()):
                relative = path.relative_to(workspace).as_posix()
                if relative.startswith("markdown/saved/") and re.fullmatch(r"v[0-9]+\.json", name):
                    continue
                stat = path.stat()
                entries.append({"path": relative, "folder": False, "stamp": f"{stat.st_mtime_ns}:{stat.st_size}"})
    return entries


def workspace_path(workspace, area, relative):
    if not isinstance(relative, str) or "\\" in relative or any(ord(c) < 32 for c in relative):
        raise ValueError("Enter a workspace path")
    parts = relative.split("/")
    if len(parts) < 2 or parts[0] != area or any(not part or part.startswith(".") for part in parts):
        raise ValueError("Choose a location inside the workspace folder")
    path = workspace
    for part in parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("Symbolic links are outside this file view")
    return path


def create_workspace_entry(workspace, area, body):
    path = workspace_path(workspace, area, body.get("path"))
    if not path.parent.is_dir():
        return 404, {"ok": False, "error": "Choose an existing parent folder"}
    try:
        if body["action"] == "create_folder":
            path.mkdir()
        else:
            if path.suffix.lower() not in TEXT_SUFFIXES:
                return 400, {"ok": False, "error": "Use a supported text extension, such as .md, .txt, or .py"}
            with path.open("x", encoding="utf-8"):
                pass
    except FileExistsError:
        return 409, {"ok": False, "error": "A file or folder with that name already exists"}
    return 200, {"ok": True, "path": body["path"]}


AGENT_DEFINITION_PATH = re.compile(r"shared/agents/([a-zA-Z0-9_.-]{1,64})\.json")


def agent_definition(content, node_id):
    try:
        value = json.loads(content)
    except (TypeError, ValueError):
        return None
    if not isinstance(value, dict) or set(value) != {"node_id", "documents"} or value["node_id"] != node_id:
        return None
    docs = value["documents"]
    if (not isinstance(docs, dict) or set(docs) != set(CURRENT_FILES)
            or any(not isinstance(text, str) or len(text) > 32000 for text in docs.values())):
        return None
    return docs


def shared_workspace(workspace, owner, body):
    root = workspace / "shared"
    if root.is_symlink():
        return 400, {"ok": False, "error": "Shared folder cannot be a symbolic link"}
    root.mkdir(exist_ok=True)
    action = body.get("action")
    definitions = root / "agents"
    if definitions.is_symlink():
        return 400, {"ok": False, "error": "Shared agent folder cannot be a symbolic link"}
    definitions.mkdir(exist_ok=True)
    relative = body.get("path")
    definition = AGENT_DEFINITION_PATH.fullmatch(relative) if isinstance(relative, str) else None
    reserved = isinstance(relative, str) and relative.startswith("shared/agents/")
    if reserved and not definition:
        return 400, {"ok": False, "error": "Use a node-named JSON file inside shared/agents"}
    if definition and action in ("create_file", "create_folder"):
        return 400, {"ok": False, "error": "Agent definitions are published by their node"}
    if definition and action in ("seed_agent", "write"):
        content = body.get("content")
        if agent_definition(content, definition[1]) is None:
            return 400, {"ok": False, "error": "Agent definitions contain only node_id and the four role documents"}
    if action == "seed_agent":
        if not definition:
            return 400, {"ok": False, "error": "Expected an agent definition path"}
        try:
            path = workspace_path(workspace, "shared", relative)
            with tempfile.TemporaryDirectory(dir=definitions) as staging:
                staged = Path(staging) / "agent.json"
                write_atomically(staged, content)
                os.link(staged, path)
        except FileExistsError:
            pass
        except ValueError as exc:
            return 400, {"ok": False, "error": str(exc)}
        action = "read"
    if action == "list":
        entries = workspace_entries(workspace, "shared")
        for entry in entries:
            if not entry["folder"]:
                try:
                    text = (workspace / entry["path"]).read_text(encoding="utf-8")
                    entry["revision"] = hashlib.sha256(text.encode()).hexdigest()
                except (OSError, UnicodeError):
                    entry["unreadable"] = True
        return 200, {"ok": True, "owner": owner, "entries": entries}
    try:
        if action in ("create_file", "create_folder"):
            return create_workspace_entry(workspace, "shared", body)
        path = workspace_path(workspace, "shared", body.get("path"))
    except ValueError as exc:
        return 400, {"ok": False, "error": str(exc)}
    if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
        return 404, {"ok": False, "error": "Shared file not found"}
    try:
        content = path.read_text(encoding="utf-8")
    except UnicodeError:
        return 400, {"ok": False, "error": "Shared file must be UTF-8 text"}
    revision = hashlib.sha256(content.encode()).hexdigest()
    if action == "read":
        return 200, {"ok": True, "path": body["path"], "content": content, "revision": revision}
    if action == "write" and isinstance(body.get("content"), str):
        if body.get("revision") != revision:
            return 409, {"ok": False, "error": "This shared file changed. Reopen it before saving."}
        content = body["content"]
        write_atomically(path, content)
        return 200, {"ok": True, "path": body["path"], "revision": hashlib.sha256(content.encode()).hexdigest()}
    return 400, {"ok": False, "error": "Choose a shared file operation"}


def update_file_collection(store, contents, collection_id, collection_name):
    indexed = {doc["title"]: doc for doc in store["documents"] if doc.get("collection_id") == collection_id}
    changed = False
    seen = set()
    for path, content in contents:
        if content is None:
            seen.add(path)
        elif content.strip():
            seen.add(path)
            result = index_rag_document(store, collection_id, path, content, indexed.get(path))
            changed = result["status"] != "unchanged" or changed
    removed = {doc["id"] for path, doc in indexed.items() if path not in seen}
    if removed:
        store["documents"] = [doc for doc in store["documents"] if doc["id"] not in removed]
        store["chunks"] = [chunk for chunk in store["chunks"] if chunk["doc_id"] not in removed]
        changed = True
    collection = next((entry for entry in store["collections"] if entry["id"] == collection_id), None)
    if not collection and any(doc.get("collection_id") == collection_id for doc in store["documents"]):
        store["collections"].append({"id": collection_id, "name": collection_name})
        changed = True
    elif collection and not any(doc.get("collection_id") == collection_id for doc in store["documents"]):
        store["collections"].remove(collection)
        changed = True
    return changed


def sync_workspace_rag(workspace, cfg, shared_entries=None, fetch_shared=None):
    current_folder(workspace, cfg)
    migrate_markdown_versions(workspace)
    store = load_rag_store(workspace)

    def local_contents():
        for entry in workspace_entries(workspace):
            if entry["folder"]:
                continue
            path = entry["path"]
            try:
                yield path, (workspace / path).read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                continue

    changed = update_file_collection(store, local_contents(), FILE_COLLECTION_ID, FILE_COLLECTION_NAME)
    if shared_entries is not None:
        indexed = {doc["title"]: doc.get("content_hash") for doc in store["documents"]
                   if doc.get("collection_id") == SHARED_COLLECTION_ID}

        def shared_contents():
            for entry in shared_entries:
                if entry["folder"] or entry["path"].startswith("shared/agents/"):
                    continue
                path = entry["path"]
                if not entry.get("revision") or indexed.get(path) == entry["revision"]:
                    yield path, None
                else:
                    yield path, fetch_shared(path)

        if update_file_collection(store, shared_contents(), SHARED_COLLECTION_ID, SHARED_COLLECTION_NAME):
            changed = True

    if changed:
        write_json(workspace / "data/rag_store.json", store)
    return store


def markdown_library(workspace, cfg, method, body, query):
    versions = markdown_versions(workspace)

    if method == "GET":
        requested = query.get("path", [""])[0]
        if requested:
            if not any(entry["path"] == requested and not entry["folder"] for entry in workspace_entries(workspace)):
                return 404, {"ok": False, "error": "Workspace file not found"}
            try:
                content = (workspace / requested).read_text(encoding="utf-8")
            except UnicodeError:
                return 400, {"ok": False, "error": "This file is not UTF-8 text"}
            return 200, {"ok": True, "content": content, "path": requested}
        current = current_documents(workspace, cfg)
        (workspace / "markdown/saved").mkdir(parents=True, exist_ok=True)
        return 200, {
            "ok": True,
            "entries": workspace_entries(workspace),
            "types": MARKDOWN_TYPES,
            "workspace": cfg.get("id", workspace.name),
            "current": current,
            "current_paths": {kind: "markdown/current/" + filename for kind, filename in CURRENT_FILES.items()},
            "versions": versions,
        }

    if method == "POST" and body.get("action") in ("create_file", "create_folder"):
        path = body.get("path")
        if isinstance(path, str) and (path == "markdown/saved" or path.startswith("markdown/saved/")):
            return 400, {"ok": False, "error": "Saved versions are managed from the file editor"}
        try:
            return create_workspace_entry(workspace, "markdown", body)
        except ValueError as exc:
            return 400, {"ok": False, "error": str(exc)}

    if method == "POST" and body.get("action") == "write_file":
        path, content = body.get("path"), body.get("content")
        if not isinstance(path, str) or not isinstance(content, str):
            return 400, {"ok": False, "error": "Choose an existing workspace file and enter text"}
        if path.startswith("markdown/saved/") or path in {"markdown/current/" + name for name in CURRENT_FILES.values()}:
            return 400, {"ok": False, "error": "Use the role file or saved version controls for this file"}
        if not any(entry["path"] == path and not entry["folder"] for entry in workspace_entries(workspace)):
            return 404, {"ok": False, "error": "Workspace file not found"}
        write_atomically(workspace / path, content)
        return 200, {"ok": True}

    if method == "POST" and body.get("action") == "write_current":
        kind, content = body.get("kind"), body.get("content")
        if not isinstance(kind, str) or kind not in CURRENT_FILES or not isinstance(content, str):
            return 400, {"ok": False, "error": "Choose a current Markdown file and enter text"}
        write_current_document(workspace, cfg, kind, content)
        return 200, {"ok": True}

    if method == "POST" and body.get("action") == "save":
        name, kind, content = body.get("name"), body.get("kind"), body.get("content")
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 100:
            return 400, {"ok": False, "error": "Enter a Markdown name of up to 100 characters"}
        if not isinstance(kind, str) or kind not in MARKDOWN_TYPES or not isinstance(content, str):
            return 400, {"ok": False, "error": "Choose a Markdown type and enter text"}
        name = name.strip()
        previous = [
            item for item in versions if item["kind"] == kind and item["name"].casefold() == name.casefold()
        ]
        entry = {
            "id": uuid.uuid4().hex, "kind": kind, "name": previous[0]["name"] if previous else name,
            "version": max((item["version"] for item in previous), default=0) + 1,
            "content": content, "saved_at": int(time.time()),
        }
        return 200, {"ok": True, "version": save_revision(workspace, entry)}

    if method == "POST" and body.get("action") == "apply":
        entry = next((entry for entry in versions if entry["id"] == body.get("id")), None)
        if entry is None:
            return 404, {"ok": False, "error": "Markdown version not found"}
        kind = entry["kind"]
        if kind not in CURRENT_FILES:
            return 400, {"ok": False, "error": "Choose a role document or system prompt to apply"}
        write_current_document(workspace, cfg, kind, entry["content"])
        return 200, {"ok": True, "version": entry}

    return 400, {"ok": False, "error": "Choose save, apply, write_file, or write_current"}
