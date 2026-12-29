"""Transport for explicitly linked Commune nodes."""
import json
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor


NODE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\Z")


def normalize_endpoint(value):
    if not isinstance(value, str) or any(c.isspace() or ord(c) < 32 for c in value):
        raise ValueError("Enter a loopback HTTP or HTTPS node origin.")
    url = urllib.parse.urlsplit(value)
    if (
        not url.hostname or url.username is not None or url.path not in ("", "/")
        or url.query or url.fragment or url.port == 0
        or (url.scheme != "https" and not is_local_endpoint(url))
    ):
        raise ValueError("Use an HTTPS origin or HTTP on 127.0.0.1.")
    return f"{url.scheme}://{url.netloc.lower()}"


def is_local_endpoint(url):
    return url.scheme == "http" and url.hostname == "127.0.0.1"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_node(endpoint, admin_token, peer_token, body=None, timeout=2, trace=(), directory=False):
    endpoint = normalize_endpoint(endpoint)
    local = is_local_endpoint(urllib.parse.urlsplit(endpoint))
    token = admin_token if local else peer_token
    if not local and not token:
        raise ValueError("Set COMMUNE_PEER_TOKEN on both nodes to link over HTTPS.")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    params = {}
    if trace:
        params["via"] = ",".join(trace)
    if directory:
        params["directory"] = "1"
    query = "?" + urllib.parse.urlencode(params) if params else ""
    req = urllib.request.Request(
        endpoint + ("/api/node" if local else "/api/peer") + query,
        headers=headers,
        data=None if body is None else json.dumps(body).encode(),
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(req, timeout=timeout) as response:
        data = json.loads(response.read(2_000_000))
    if not isinstance(data, dict) or data.get("ok") is not True:
        raise ValueError("Unexpected response from Commune node.")
    return data


def refresh_members(members, fetch, self_id):
    self_ep = (members.get(self_id) or {}).get("endpoint", "")

    def refresh(item):
        nid, raw = item
        member = {**(raw if isinstance(raw, dict) else {}), "node_id": nid}
        endpoint = member.get("endpoint", "")
        if not endpoint:
            return {**member, "connected": False, "connection_error": "Missing node endpoint."}
        if self_ep and endpoint == self_ep:
            return {**member, "connected": False, "connection_error": "Endpoint conflicts with this node."}
        try:
            info = fetch(endpoint)
            if info.get("node_id") != nid:
                raise ValueError("Endpoint belongs to a different node.")
        except (OSError, ValueError, KeyError) as exc:
            return {**member, "connected": False, "connection_error": str(exc)}
        return {
            **member,
            **{key: info[key] for key in ("agent_name", "model", "usable", "agent_mode",
                                          "delegate", "presentation", "destination") if key in info},
            "node_id": nid,
            "connected": True,
        }

    linked = [(nid, member) for nid, member in list(members.items()) if nid != self_id]
    with ThreadPoolExecutor(max_workers=8) as pool:
        for member in pool.map(refresh, linked):
            members[member["node_id"]] = member
