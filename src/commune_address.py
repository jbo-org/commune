"""Resolve message addresses against the authenticated child-node directory."""
import re

from commune_peer import NODE_ID


ADDRESS_LINE = re.compile(r"^((?:[a-z0-9_.-]+@)+[a-z0-9_.-]+),[^\S\n]*(?:\n|$)", re.I)


def agent_handle(name):
    return re.sub(r"[^a-z0-9_.-]+", "-", name.lower()).strip("-") or "agent"


def address_prefix(message):
    match = ADDRESS_LINE.match(message)
    if not match:
        return "", message
    return match[1].lower(), message[match.end():].strip()


def valid_route(route):
    return isinstance(route, list) and len(route) < 8 and all(
        isinstance(part, str) and NODE_ID.fullmatch(part) for part in route
    )


def resolve_address(address, directory):
    *handles, node_id = address.split("@")
    owners = [
        entry for entry in directory
        if entry.get("handle") == handles[-1] and entry["route"][-1].lower() == node_id
    ]
    if len(owners) != 1:
        raise ValueError(f"Address {address} is {'ambiguous' if owners else 'unknown or unreachable'}")
    owner = owners[0]
    if len(handles) == 1 and not owner["has_children"]:
        return [{**owner, "address": address}]

    owner_route = owner["route"]
    agents = {
        tuple(entry["route"]): entry["handle"]
        for entry in directory if entry.get("handle")
    }
    matches = []
    for route, handle in agents.items():
        if len(route) <= len(owner_route) or list(route[:len(owner_route)]) != owner_route:
            continue
        chain = [
            agents[route[:length]] for length in range(len(route), len(owner_route) - 1, -1)
            if route[:length] in agents
        ]
        if len(handles) == 1 or chain == handles:
            matches.append({"route": list(route), "address": "@".join([*chain, node_id])})
    if not matches or (len(handles) > 1 and len(matches) != 1):
        raise ValueError(f"Address {address} is {'ambiguous' if matches else 'unknown or unreachable'}")
    if len({entry["address"] for entry in matches}) != len(matches):
        raise ValueError(f"Address {address} matches agents with duplicate addresses")
    return matches

USER_LINE = re.compile(r"^user(?:@([a-zA-Z0-9_.:-]{1,128}))?,[^\S\n]*(?:\n|$)", re.I)


def user_prefix(message):
    match = USER_LINE.match(message)
    if not match:
        return None, message
    return match[1] or "", message[match.end():].strip()
