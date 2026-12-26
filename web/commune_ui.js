/* Commune Operational WebUI Extensions:
 * - Ticket Board (Kanban, Markdown editor, comment bubbles, session linking)
 * - Organizational Hierarchy (nodes, child registration, revocation, individual/collective chat addressing)
 * - Persistent Scratchpads (revision conflict detection, proposals, ancestor scratchpads)
 * - Tool Approval Broker & Audit Journal
 * - RAG Knowledge Base (ingest, hybrid RRF search, JSON & SQLite raw/embedded import/export)
 * - Full Workspace & Declarative Permission Strings Editor + Effective Preview
 */
(function () {
  function esc(s) {
    return typeof escapeHtml === "function"
      ? escapeHtml(String(s ?? ""))
      : String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function apiJson(url, opts = {}) {
    const r = await authedFetch(url, opts);
    const data = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok, data };
  }

  // -------------------------------------------------------------------------
  // 1. Chat Recipient Addressing & Missing-Agent Guard (Sections 4, 10, 11)
  // -------------------------------------------------------------------------
  window.__communeSelectedRecipients = [];
  window.__communeCollectiveChat = undefined;
  let selfNodeId = "";
  let networkMembers = [];
  let networkRequest;

  function loadNetwork() {
    if (!networkRequest) {
      networkRequest = apiJson("/api/hierarchy").then(({ ok, data }) => {
        if (!ok || !data.hierarchy) throw new Error(data.error || "Network unavailable");
        selfNodeId = data.self;
        networkMembers = Object.values(data.hierarchy.members || {});
        return data;
      }).finally(() => { networkRequest = null; });
    }
    return networkRequest;
  }

  function agentAddress(agent, nodeId) {
    const handle = String(agent || "agent").toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
    return (handle || "agent") + "@" + nodeId;
  }

  function describeRecipient(node) {
    const path = [];
    let current = node;
    while (current?.delegate && !path.includes(current.node_id)) {
      if (current.destination?.agent_name && current.destination.node_id) {
        return {
          address: agentAddress(current.destination.agent_name, current.destination.node_id),
          via: [...path, ...current.destination.via].join(" → ")
        };
      }
      path.push(current.node_id);
      const next = networkMembers.find(member => member.node_id === current.delegate);
      if (!next) return { address: "node:" + current.delegate, via: path.join(" → ") };
      current = next;
    }
    return {
      address: current?.agent_mode === "local"
        ? agentAddress(current.agent_name, current.node_id)
        : "node:" + current.node_id,
      via: path.join(" → ")
    };
  }

  function typedAddress(text) {
    return text.trimStart().match(/^((?:[a-z0-9_.-]+@)+[a-z0-9_.-]+),[^\S\n]*(?:\n|$)/i)?.[1].toLowerCase() || "";
  }

  window.communeChatEnvelope = function communeChatEnvelope(text = "") {
    const explicit = typedAddress(text);
    const me = networkMembers.find(node => node.node_id === selfNodeId);
    const selected = window.__communeSelectedRecipients;
    let to = selected.flatMap(id => {
      const node = networkMembers.find(member => member.node_id === id);
      return node ? [describeRecipient(node)] : [];
    });
    if (explicit) to = [{ address: explicit }];
    else if (text.trimStart().startsWith("/")) to = [{ address: "node:" + selfNodeId }];
    else if (!selected.length && me?.local_agent_name) {
      to = [{ address: agentAddress(me.local_agent_name, selfNodeId) }];
    }
    return { from: selfNodeId ? "you@" + selfNodeId : "", to };
  };

  window.communeAgentAddress = agentAddress;

  function renderRecipients() {
    const bar = document.getElementById("commune-chat-recipients-bar");
    const available = networkMembers.filter(node => node.connected && node.usable);
    const chosen = new Set(window.__communeSelectedRecipients);
    window.__communeSelectedRecipients = available.filter(node => chosen.has(node.node_id)).map(node => node.node_id);
    const routed = available.filter(node => window.__communeSelectedRecipients.includes(node.node_id));
    const target = routed[0];
    const me = networkMembers.find(node => node.node_id === selfNodeId);
    const routeBadge = document.getElementById("active-provider-badge");
    routeBadge.textContent = routed.length > 1 ? `${routed.length} recipients`
      : target?.agent_mode === "delegated" ? "Delegates to " + target.delegate
      : target ? target.agent_name || target.node_id : me?.local_agent_name || selfNodeId;
    const collective = window.__communeCollectiveChat ?? (me?.presentation === "collective");
    bar.replaceChildren();
    document.getElementById("chat-from-address").textContent = "you@" + selfNodeId;
    for (const node of available) {
      const label = document.createElement("label");
      label.className = "chat-recipient";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = window.__communeSelectedRecipients.includes(node.node_id);
      input.addEventListener("change", () => {
        const ids = window.__communeSelectedRecipients;
        if (input.checked && ids.length < 16) ids.push(node.node_id);
        else if (!input.checked) {
          window.__communeSelectedRecipients = ids.filter(id => id !== node.node_id);
        }
        renderRecipients();
        document.getElementById(input.id)?.focus();
      });
      input.id = "chat-recipient-" + node.node_id;
      const description = document.createElement("span");
      const address = document.createElement("code");
      const recipient = describeRecipient(node);
      address.textContent = recipient.address;
      description.append(address);
      if (recipient.via) {
        const route = document.createElement("small");
        route.textContent = "via " + recipient.via;
        description.append(route);
      }
      label.append(input, description);
      bar.append(label);
    }
    if (routed.length > 1 && me?.agent_mode === "local") {
      const label = document.createElement("label");
      label.className = "chat-recipient";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = collective;
      input.addEventListener("change", () => { window.__communeCollectiveChat = input.checked; });
      label.append(input, "Combine replies");
      bar.append(label);
    }
    if (!routed.length) {
      const fallback = document.createElement("small");
      fallback.className = "small";
      fallback.textContent = me?.local_agent_name
        ? "Default: " + agentAddress(me.local_agent_name, selfNodeId)
        : "No local agent. Enter an address or a command.";
      bar.prepend(fallback);
    }
    updateComposerAddress();
  }

  function updateComposerAddress() {
    const text = document.getElementById("chat-input").value;
    const explicit = typedAddress(text);
    const command = text.trimStart().startsWith("/");
    const preview = document.getElementById("chat-typed-address");
    preview.textContent = command ? "node:" + selfNodeId + " · Local command" : explicit;
    preview.classList.toggle("hidden", !explicit && !command);
    document.getElementById("commune-chat-recipients-bar").classList.toggle("hidden", Boolean(explicit || command));
    document.getElementById("commune-unusable-banner").classList.add("hidden");
    document.getElementById("chat-send").disabled = !selfNodeId;
  }

  document.getElementById("chat-input").addEventListener("input", updateComposerAddress);

  let latestInboxId;
  let loadingInbox = false;
  async function pollInbox() {
    if (loadingInbox || document.body.classList.contains("auth-locked") ||
        document.getElementById("view-chat").classList.contains("hidden")) return;
    loadingInbox = true;
    try {
      const result = await apiJson("/api/inbox");
      if (!result.ok || !Array.isArray(result.data.messages)) return;
      const messages = result.data.messages;
      window.receiveCommuneChatReplies?.(messages.filter(message => message.chat_id));
      const inbox = messages.filter(message => !message.chat_id).slice(-20).reverse();
      if ((inbox[0]?.id || "") === latestInboxId) return;
      latestInboxId = inbox[0]?.id || "";
      document.getElementById("chat-inbox").classList.toggle("hidden", !inbox.length);
      document.getElementById("chat-inbox-title").textContent = "Inbox (" + inbox.length + " recent)";
      const list = document.getElementById("chat-inbox-messages");
      list.replaceChildren();
      for (const message of inbox) {
        const entry = document.createElement("article");
        entry.className = "chat-inbox-message";
        const from = document.createElement("strong");
        from.textContent = "From " + message.from + " · To user";
        entry.append(from, document.createElement("br"), message.message);
        list.append(entry);
      }
    } catch (_) {
      // Leave the current inbox visible during a transient network error.
    } finally {
      loadingInbox = false;
    }
  }

  setInterval(pollInbox, 5000);

  window.refreshChatRecipientsBar = async function refreshChatRecipientsBar() {
    try {
      await loadNetwork();
      renderRecipients();
      pollInbox();
    } catch (error) {
      const banner = document.getElementById("commune-unusable-banner");
      banner.textContent = error.message;
      banner.classList.remove("hidden");
    }
  };

  // -------------------------------------------------------------------------
  // 2. Ticket Board Interface (Section 12)
  // -------------------------------------------------------------------------
  window.toggleNewTicketForm = function toggleNewTicketForm() {
    const el = document.getElementById("new-ticket-card");
    if (el) el.classList.toggle("hidden");
  };

  let ticketRefresh = 0;
  window.refreshCommuneTickets = async function refreshCommuneTickets() {
    const request = ++ticketRefresh;
    const st = document.getElementById("ticket-filter-status")?.value || "";
    const pr = document.getElementById("ticket-filter-priority")?.value || "";
    const nd = document.getElementById("ticket-filter-node")?.value || "";
    const qs = new URLSearchParams();
    if (st) qs.set("status", st);
    if (pr) qs.set("priority", pr);
    if (nd) qs.set("node", nd);

    const statusLine = document.getElementById("tickets-board-status");
    const grid = document.getElementById("tickets-kanban-grid");
    if (!grid) return;

    const res = await apiJson("/api/tickets?" + qs.toString());
    if (request !== ticketRefresh) return;
    if (!res.ok) {
      if (statusLine) statusLine.textContent = "Failed to load tickets: " + (res.data?.error || res.status);
      return;
    }
    const list = res.data.tickets || [];
    const picker = document.getElementById("ticket-picker");
    const selected = picker.value;
    picker.replaceChildren(new Option(list.length ? "Choose a ticket" : "No matching tickets", ""));
    for (const ticket of list) {
      picker.append(new Option(ticket.title || ticket.filename, ticket.filename));
    }
    picker.value = list.some(ticket => ticket.filename === selected) ? selected : "";
    if (statusLine) statusLine.textContent = "Loaded " + list.length + " Markdown ticket(s) from tickets/.";

    const groups = { OPEN: [], IN_PROGRESS: [], BLOCKED: [], COMPLETE: [] };
    for (const t of list) {
      const bucket = groups[t.status] ? t.status : "OPEN";
      groups[bucket].push(t);
    }

    const colTitles = [
      ["OPEN", "OPEN"],
      ["IN_PROGRESS", "IN PROGRESS"],
      ["BLOCKED", "BLOCKED"],
      ["COMPLETE", "COMPLETE"]
    ];

    grid.innerHTML = colTitles.map(([key, label]) => {
      const items = groups[key] || [];
      return (
        '<div class="commune-kanban-col">' +
        '<div class="row" style="justify-content:space-between;align-items:center;">' +
        '<strong>' + esc(label) + '</strong>' +
        '<span class="badge">' + items.length + '</span>' +
        '</div>' +
        (items.length === 0
          ? '<div class="small" style="opacity:0.6;">No tickets</div>'
          : items.map((t) => (
              '<div class="commune-ticket-card" onclick="openCommuneTicketDetail(\'' + esc(t.filename) + '\')">' +
              '<div class="row" style="justify-content:space-between;gap:4px;">' +
              '<span class="mono small" style="color:#38bdf8;font-weight:700;">' + esc(t.id) + '</span>' +
              '<span class="badge">' + esc(t.priority) + '</span>' +
              '</div>' +
              '<div style="font-weight:600;margin-top:4px;font-size:13px;line-height:1.35;">' + esc(t.title) + '</div>' +
              (t.assigned_to && t.assigned_to.length
                ? '<div class="small" style="margin-top:4px;">Nodes: ' + t.assigned_to.map(a => '<span class="badge">' + esc(a) + '</span>').join(" ") + '</div>'
                : '') +
              (t.depends_on && t.depends_on.length
                ? '<div class="small mono" style="margin-top:3px;opacity:0.75;">Deps: ' + esc(t.depends_on.join(", ")) + '</div>'
                : '') +
              '<div class="commune-progress-track"><div class="commune-progress-fill" style="width:' + Number(t.progress || 0) + '%;"></div></div>' +
              '<div class="row small" style="justify-content:space-between;margin-top:5px;opacity:0.8;">' +
              '<span>' + Number(t.progress || 0) + '%</span>' +
              '<span>💬 ' + Number(t.comments_count || 0) + (t.linked_sessions?.length ? ' · 🔗 ' + t.linked_sessions.length : '') + '</span>' +
              '</div>' +
              '</div>'
            )).join("")) +
        '</div>'
      );
    }).join("");
  };

  window.createCommuneTicket = async function createCommuneTicket() {
    const title = document.getElementById("new-ticket-title")?.value.trim() || "";
    const priority = document.getElementById("new-ticket-priority")?.value || "MEDIUM";
    const assigned = document.getElementById("new-ticket-nodes")?.value.trim() || selfNodeId;
    const deps = document.getElementById("new-ticket-deps")?.value.trim() || "";
    const body = document.getElementById("new-ticket-body")?.value.trim() || "";
    if (!title) return alert("Enter a ticket title.");
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create", title, priority, assigned_to: assigned, depends_on: deps, body })
    });
    if (!res.ok) return alert(res.data?.error || "Failed to create ticket");
    document.getElementById("new-ticket-title").value = "";
    document.getElementById("new-ticket-body").value = "";
    document.getElementById("new-ticket-card").classList.add("hidden");
    await window.refreshCommuneTickets();
    if (res.data.filename) window.openCommuneTicketDetail(res.data.filename);
  };

  let ticketDetailRequest = 0;
  window.selectSidebarTicket = function selectSidebarTicket(filename) {
    if (filename) return window.openCommuneTicketDetail(filename);
    ++ticketDetailRequest;
    document.getElementById("ticket-picker").value = "";
    document.getElementById("ticket-detail-card").classList.add("hidden");
  };

  window.openCommuneTicketDetail = async function openCommuneTicketDetail(filename) {
    const request = ++ticketDetailRequest;
    const box = document.getElementById("ticket-detail-card");
    if (!box) return;
    const res = await apiJson("/api/tickets?id=" + encodeURIComponent(filename));
    if (request !== ticketDetailRequest) return;
    if (!res.ok) return alert(res.data?.error || "Ticket not found");
    document.getElementById("ticket-picker").value = filename;
    const t = res.data;
    box.classList.remove("hidden");
    box.scrollIntoView({ block: "nearest" });
    box.innerHTML =
      '<div class="card-title" style="flex-wrap:wrap;gap:8px;">' +
      '<div><strong style="color:#38bdf8;" class="mono">' + esc(t.filename) + '</strong> — ' + esc(t.title) + '</div>' +
      '<div class="row" style="gap:6px;flex-wrap:wrap;">' +
      '<select id="td-status">' +
      ["OPEN", "IN_PROGRESS", "BLOCKED", "COMPLETE"].map(s => '<option value="' + s + '" ' + (t.status === s ? "selected" : "") + '>' + s + '</option>').join("") +
      '</select>' +
      '<select id="td-priority">' +
      ["CRITICAL", "HIGH", "MEDIUM", "LOW"].map(p => '<option value="' + p + '" ' + (t.priority === p ? "selected" : "") + '>' + p + '</option>').join("") +
      '</select>' +
      '<input id="td-nodes" type="text" value="' + esc((t.assigned_to || []).join(", ")) + '" placeholder="Assigned nodes" style="max-width:170px;" />' +
      '<button onclick="linkActiveChatToTicket(\'' + esc(t.filename) + '\')">Link Active Chat</button>' +
      '<button class="primary" onclick="saveTicketDetailUi(\'' + esc(t.filename) + '\')">Save Ticket</button>' +
      '<button onclick="selectSidebarTicket(\'\')">Close</button>' +
      '</div></div>' +
      (t.linked_sessions && t.linked_sessions.length
        ? '<div class="small" style="margin-bottom:6px;">Linked Chat Sessions: ' +
          t.linked_sessions.map(sid => '<button type="button" class="badge" style="cursor:pointer;" onclick="jumpToLinkedChat(\'' + esc(sid) + '\')">🔗 ' + esc(sid) + '</button>').join(" ") +
          '</div>'
        : '') +
      '<div class="commune-grid-2">' +
      '<div>' +
      '<div class="small"><strong>Complete Markdown Source</strong></div>' +
      '<textarea id="td-markdown" rows="14" class="mono">' + esc(t.content || "") + '</textarea>' +
      '</div>' +
      '<div class="stack">' +
      '<div class="small"><strong>Discussion Bubbles (' + (t.comments?.length || 0) + ')</strong></div>' +
      '<div class="stack" style="max-height:240px;overflow:auto;">' +
      ((t.comments && t.comments.length)
        ? t.comments.map(c =>
            '<div class="commune-comment-bubble">' +
            '<div class="small" style="opacity:0.8;"><strong>' + esc(c.author) + '</strong>' + (c.ts ? ' · ' + esc(c.ts) : '') + '</div>' +
            '<div style="margin-top:4px;white-space:pre-wrap;font-size:13px;">' + esc(c.content) + '</div>' +
            '</div>'
          ).join("")
        : '<div class="small" style="opacity:0.65;">No comments yet. Add a comment bubble below.</div>') +
      '</div>' +
      '<div class="row" style="gap:6px;">' +
      '<input id="td-comment-input" type="text" placeholder="Write a comment on this ticket..." style="flex:1;" onkeydown="if(event.key===\'Enter\')postTicketCommentUi(\'' + esc(t.filename) + '\');" />' +
      '<button class="primary" onclick="postTicketCommentUi(\'' + esc(t.filename) + '\')">Comment</button>' +
      '</div>' +
      '</div>' +
      '</div>';
  };

  window.saveTicketDetailUi = async function saveTicketDetailUi(filename) {
    const status = document.getElementById("td-status")?.value;
    const priority = document.getElementById("td-priority")?.value;
    const assigned_to = document.getElementById("td-nodes")?.value || "";
    const content = document.getElementById("td-markdown")?.value || "";
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update", filename, status, priority, assigned_to, content })
    });
    if (!res.ok) return alert(res.data?.error || "Failed to save ticket");
    await window.refreshCommuneTickets();
    if (res.data.filename) await window.openCommuneTicketDetail(res.data.filename);
  };

  window.postTicketCommentUi = async function postTicketCommentUi(filename) {
    const inp = document.getElementById("td-comment-input");
    const txt = inp?.value.trim() || "";
    if (!txt) return;
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "comment", filename, author: selfNodeId || "human", comment: txt })
    });
    if (!res.ok) return alert(res.data?.error || "Failed to post comment");
    await window.refreshCommuneTickets();
    await window.openCommuneTicketDetail(filename);
  };

  window.linkActiveChatToTicket = async function linkActiveChatToTicket(filename) {
    const sid = typeof getActiveSessionId === "function" ? getActiveSessionId() : "default";
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "link_session", filename, session_id: sid })
    });
    if (!res.ok) return alert(res.data?.error || "Failed to link chat");
    await window.refreshCommuneTickets();
    await window.openCommuneTicketDetail(filename);
  };

  window.jumpToLinkedChat = function jumpToLinkedChat(sid) {
    if (typeof window.switchToChatSession === "function") {
      window.switchToChatSession(sid);
    }
    if (typeof switchView === "function") {
      switchView("chat");
    }
  };

  // -------------------------------------------------------------------------
  // 3. Hierarchy, Scratchpads, Approvals & Audit Journal (Sections 9, 10, 13)
  // -------------------------------------------------------------------------
  let currentScratchpadRevision = 1;

  window.selectSidebarNode = function selectSidebarNode(id) {
    for (const card of document.querySelectorAll("#hier-members-list [data-node-id]")) {
      const selected = card.dataset.nodeId === id;
      card.classList.toggle("hidden", Boolean(id) && !selected);
      card.classList.toggle("context-selected", selected);
      if (selected) card.scrollIntoView({ block: "nearest" });
    }
  };

  window.refreshCommuneHierarchyTab = async function refreshCommuneHierarchyTab() {
    const summary = document.getElementById("hier-summary-line");
    const topology = loadNetwork().then(({ hierarchy, parent }) => {
      const me = networkMembers.find(node => node.node_id === selfNodeId);
      const children = networkMembers.filter(node => node.node_id !== selfNodeId);
      const online = children.filter(node => node.connected).length;
      summary.textContent = `${selfNodeId} · ${online} of ${children.length} children online` +
        (parent !== "self" ? ` · Parent ${parent}` : "") +
        (hierarchy.revoked.length ? ` · Revoked ${hierarchy.revoked.join(", ")}` : "");
      document.getElementById("hier-presentation-select").value = me?.presentation || "individual";
      const delegate = document.getElementById("hier-delegate-select");
      delegate.replaceChildren(new Option("Use this node’s local agent if configured", ""));
      for (const node of children) {
        delegate.append(new Option(node.node_id + (node.connected ? "" : " (offline)"), node.node_id));
      }
      if (me?.delegate && !children.some(node => node.node_id === me.delegate)) {
        delegate.append(new Option(me.delegate + " (unavailable)", me.delegate));
      }
      delegate.value = me?.delegate || "";
      const picker = document.getElementById("network-node-picker");
      const selected = picker.value;
      picker.replaceChildren(new Option("All nodes", ""));
      for (const node of [me, ...children].filter(Boolean)) {
        const label = node.node_id + (node.node_id === selfNodeId ? " (this node)" : !node.connected ? " (offline)" : "");
        picker.append(new Option(label, node.node_id));
      }
      picker.value = networkMembers.some(node => node.node_id === selected) ? selected : "";
      const list = document.getElementById("hier-members-list");
      list.innerHTML = [me, ...children].filter(Boolean).map(node => {
        const current = node.node_id === selfNodeId;
        const agent = node.agent_mode === "delegated" ? "Delegates to " + node.delegate
          : node.usable ? node.agent_name + (node.model ? " · " + node.model : "") : "No agent";
        return `<article class="network-member ${picker.value ? node.node_id === picker.value ? "context-selected" : "hidden" : ""}" data-node-id="${esc(node.node_id)}">
          <div>
            <div class="network-member-title">
              <span class="network-indicator ${node.connected ? "online" : ""}" aria-hidden="true"></span>
              <strong>${esc(node.node_id)}</strong>
              <span class="small">${current ? "This node" : node.connected ? "Online" : "Offline"}</span>
            </div>
            <p class="small">${esc(agent)}</p>
            <code class="small">${esc(node.endpoint)}</code>
            ${node.connection_error ? `<p class="small">${esc(node.connection_error)}</p>` : ""}
          </div>
          <div class="row"></div>
        </article>`;
      }).join("");
      for (const [index, node] of [me, ...children].filter(Boolean).entries()) {
        if (node.node_id === selfNodeId) continue;
        const actions = list.children[index].lastElementChild;
        const chat = document.createElement("button");
        chat.type = "button";
        chat.textContent = "Chat";
        chat.disabled = !node.connected || !node.usable;
        chat.onclick = () => {
          window.__communeSelectedRecipients = [node.node_id];
          renderRecipients();
          switchView("chat");
          document.getElementById("chat-input").focus();
        };
        const revoke = document.createElement("button");
        revoke.type = "button";
        revoke.textContent = "Revoke";
        revoke.onclick = () => window.revokeNodeUi(node.node_id);
        actions.append(chat);
        if (node.connected && /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(node.endpoint)) {
          const workspace = document.createElement("a");
          workspace.href = node.endpoint + "/";
          workspace.target = "_blank";
          workspace.rel = "noopener noreferrer";
          workspace.textContent = "Open workspace";
          actions.append(workspace);
        }
        actions.append(revoke);
      }
      renderRecipients();
    }).catch(error => { summary.textContent = error.message; });

    const [spRes, apRes, auRes] = await Promise.all([
      apiJson("/api/scratchpad?scope=all"),
      apiJson("/api/approvals"),
      apiJson("/api/audit")
    ].map(request => request.catch(() => ({ ok: false }))));
    await topology;

    if (spRes.ok && spRes.data) {
      const sp = spRes.data;
      currentScratchpadRevision = Number(sp.revision || 1);
      const badge = document.getElementById("sp-rev-badge");
      if (badge) badge.textContent = "r" + currentScratchpadRevision;
      const ed = document.getElementById("sp-editor");
      if (ed && document.activeElement !== ed) ed.value = sp.content || "";

      const propBox = document.getElementById("sp-proposals-box");
      if (propBox) {
        const props = (sp.proposals || []).filter(p => p.status === "pending");
        propBox.innerHTML = props.length
          ? '<div class="small"><strong>Pending Scratchpad Modification Requests (' + props.length + ')</strong></div>' +
            props.map(p =>
              '<div class="skill-item">' +
              '<div class="row" style="justify-content:space-between;">' +
              '<span class="small"><strong>' + esc(p.proposer) + '</strong> (base r' + Number(p.base_revision) + '): ' + esc(p.reason) + '</span>' +
              '<div class="row" style="gap:4px;">' +
              '<button class="ok" onclick="decideScratchpadProposalUi(\'' + esc(p.id) + '\',\'approve\')">Approve</button>' +
              '<button class="danger" onclick="decideScratchpadProposalUi(\'' + esc(p.id) + '\',\'reject\')">Reject</button>' +
              '</div></div>' +
              '<pre class="mono small" style="margin:4px 0 0 0;white-space:pre-wrap;max-height:80px;overflow:auto;">' + esc(p.proposed_content) + '</pre>' +
              '</div>'
            ).join("")
          : "";
      }

      const ahBox = document.getElementById("sp-ancestors-history");
      if (ahBox) {
        const ancs = sp.ancestors || [];
        const hist = sp.history || [];
        ahBox.innerHTML =
          (ancs.length
            ? ancs.map(a => '<div><strong>Ancestor ' + esc(a.instance || a.endpoint) + ' (r' + esc(a.revision || "?") + '):</strong><pre class="mono" style="white-space:pre-wrap;margin:4px 0;">' + esc(a.content || a.error || "") + '</pre></div>').join("")
            : '<div>No parent/ancestor scratchpads (this node is root).</div>') +
          '<div style="margin-top:6px;"><strong>Recent Revisions:</strong> ' +
          hist.slice(0, 8).map(h => 'r' + h.revision + ' (' + esc(h.author) + ': ' + esc(h.summary) + ')').join(" · ") +
          '</div>';
      }
    }

    if (apRes.ok && apRes.data) {
      const box = document.getElementById("broker-approvals-box");
      if (box) {
        const pending = (apRes.data.approvals || []).filter(a => a.status === "pending");
        box.innerHTML = pending.length
          ? '<div class="small"><strong>Pending Broker Approvals (' + pending.length + ')</strong></div>' +
            pending.map(a =>
              '<div class="skill-item">' +
              '<div class="row" style="justify-content:space-between;">' +
              '<span class="small mono">' + esc(a.tool) + ' (' + esc(a.requester) + ')</span>' +
              '<div class="row" style="gap:4px;">' +
              '<button class="ok" onclick="decideBrokerApprovalUi(\'' + esc(a.id) + '\',\'approve\')">Approve &amp; Execute</button>' +
              '<button class="danger" onclick="decideBrokerApprovalUi(\'' + esc(a.id) + '\',\'reject\')">Reject</button>' +
              '</div></div>' +
              '<div class="small mono" style="opacity:0.8;">args: ' + esc(JSON.stringify(a.args || {})) + '</div>' +
              '</div>'
            ).join("")
          : '<div class="small" style="opacity:0.7;">No pending tool approvals.</div>';
      }
    }

    if (auRes.ok && auRes.data) {
      const abox = document.getElementById("broker-audit-box");
      if (abox) {
        const items = auRes.data.items || [];
        abox.innerHTML = items.slice(0, 25).map(e =>
          '<div class="mono" style="padding:3px 0;border-bottom:1px solid var(--border);">' +
          '[' + new Date((e.ts || 0) * 1000).toLocaleTimeString() + '] ' +
          esc(e.actor) + ' → <strong>' + esc(e.action) + '</strong> (' + esc(e.outcome) + ')' +
          '</div>'
        ).join("") || "No audit entries yet.";
      }
    }
  };

  async function updateNetwork(path, payload, success) {
    const status = document.getElementById("hier-action-status");
    status.textContent = "Saving…";
    try {
      const res = await apiJson(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(res.data.error || "Network update failed");
      status.textContent = success;
      await window.refreshCommuneHierarchyTab();
      return true;
    } catch (error) {
      status.textContent = error.message;
      return false;
    }
  }

  window.changeInstancePresentation = async function changeInstancePresentation(mode) {
    window.__communeCollectiveChat = undefined;
    await updateNetwork("/api/hierarchy", { presentation: mode }, "Reply mode saved.");
  };

  window.saveNodeDelegateUi = async function saveNodeDelegateUi() {
    const delegate = document.getElementById("hier-delegate-select").value;
    await updateNetwork("/api/config", { config: { delegate } }, "Default route saved.");
  };

  window.registerChildNodeUi = async function registerChildNodeUi() {
    const button = document.getElementById("hier-link-button");
    if (button.disabled) return;
    const form = document.getElementById("hier-link-form");
    const node_id = document.getElementById("hier-connect-id").value.trim();
    const endpoint = document.getElementById("hier-connect-ep").value.trim();
    button.disabled = true;
    try {
      if (await updateNetwork("/connect", { node_id, endpoint }, `Linked ${node_id}.`)) form.reset();
    } finally {
      button.disabled = false;
    }
  };

  window.revokeNodeUi = async function revokeNodeUi(node_id) {
    if (!window.confirm(`Revoke access to ${node_id} from this node?`)) return;
    await updateNetwork("/revoke", { node_id }, `Revoked ${node_id}.`);
  };

  window.saveLocalScratchpadUi = async function saveLocalScratchpadUi() {
    const content = document.getElementById("sp-editor")?.value || "";
    const stEl = document.getElementById("sp-status");
    const res = await apiJson("/api/scratchpad", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update", content, expected_revision: currentScratchpadRevision, summary: "Edited in WebUI" })
    });
    if (!res.ok) {
      if (stEl) stEl.textContent = "Error (" + res.status + "): " + (res.data?.error || "Failed");
      return;
    }
    if (stEl) stEl.textContent = "Saved scratchpad revision r" + res.data.revision + ".";
    window.refreshCommuneHierarchyTab();
  };

  window.proposeScratchpadUi = async function proposeScratchpadUi(target) {
    const content = document.getElementById("sp-editor")?.value || "";
    const stEl = document.getElementById("sp-status");
    const res = await apiJson("/api/scratchpad", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "propose", target, content, base_revision: currentScratchpadRevision, reason: "Proposed via WebUI" })
    });
    if (stEl) {
      stEl.textContent = res.ok
        ? "Submitted modification proposal (" + (res.data?.proposal?.id || target) + ")."
        : "Proposal failed: " + (res.data?.error || res.status);
    }
    window.refreshCommuneHierarchyTab();
  };

  window.decideScratchpadProposalUi = async function decideScratchpadProposalUi(propId, decision) {
    const res = await apiJson("/api/scratchpad", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: decision, proposal_id: propId })
    });
    if (!res.ok) alert(res.data?.error || "Decision failed");
    window.refreshCommuneHierarchyTab();
  };

  window.execToolViaBrokerUi = async function execToolViaBrokerUi() {
    const tool = document.getElementById("broker-tool-select")?.value || "commune.status";
    const rawArgs = document.getElementById("broker-tool-args")?.value || "{}";
    const outEl = document.getElementById("broker-exec-output");
    let args = {};
    try {
      args = JSON.parse(rawArgs);
    } catch (e) {
      if (outEl) outEl.textContent = "Invalid JSON args: " + e.message;
      return;
    }
    const res = await apiJson("/api/tools/exec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool, args, actor: "webui" })
    });
    if (outEl) outEl.textContent = JSON.stringify({ http_status: res.status, ...res.data }, null, 2);
    window.refreshCommuneHierarchyTab();
  };

  window.decideBrokerApprovalUi = async function decideBrokerApprovalUi(approvalId, decision) {
    const res = await apiJson("/api/approvals/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approval_id: approvalId, decision, reviewer: "human" })
    });
    const outEl = document.getElementById("broker-exec-output");
    if (outEl) outEl.textContent = JSON.stringify({ http_status: res.status, ...res.data }, null, 2);
    window.refreshCommuneHierarchyTab();
  };

  // -------------------------------------------------------------------------
  // 4. Knowledge / RAG View & Import/Export (Section 14)
  // -------------------------------------------------------------------------
  let knowledgeCollections = [];
  let knowledgeDocuments = [];
  let documentRequest = 0;
  let knowledgeSearch = 0;
  let selectedKnowledgeDocument = "";
  const knowledgeOpenFolders = new Set();

  function renderKnowledgeDocuments() {
    const collection = document.getElementById("rag-collection-picker").value;
    const tree = document.getElementById("knowledge-tree");
    const documents = knowledgeDocuments.filter(doc => !collection || doc.collection_id === collection);
    const previousFolders = new Set([...tree.querySelectorAll("details")].map(folder => folder.dataset.collection));
    tree.replaceChildren();
    if (!documents.length) {
      tree.textContent = "No documents in this view";
      return;
    }
    const folders = new Map();
    for (const doc of documents) {
      const id = doc.collection_id || "";
      if (!folders.has(id)) {
        const folder = document.createElement("details");
        folder.dataset.collection = id;
        if (!previousFolders.has(id)) knowledgeOpenFolders.add(id);
        folder.open = knowledgeOpenFolders.has(id);
        const summary = document.createElement("summary");
        summary.textContent = knowledgeCollections.find(entry => entry.id === id)?.name || "Unfiled";
        const contents = document.createElement("div");
        folder.append(summary, contents);
        folder.addEventListener("toggle", () => {
          if (!folder.isConnected) return;
          if (folder.open) knowledgeOpenFolders.add(id);
          else knowledgeOpenFolders.delete(id);
        });
        tree.append(folder);
        folders.set(id, contents);
      }
      const file = document.createElement("button");
      file.type = "button";
      file.textContent = doc.title;
      file.dataset.document = doc.id;
      file.setAttribute("aria-current", String(selectedKnowledgeDocument === doc.id));
      file.onclick = () => window.openKnowledgeDocument(doc.id);
      folders.get(id).append(file);
    }
  }

  window.selectKnowledgeCollection = function selectKnowledgeCollection() {
    const picker = document.getElementById("rag-collection-picker");
    const collection = knowledgeCollections.find(entry => entry.id === picker.value);
    document.getElementById("rag-doc-collection").value = collection?.name ?? "default";
    renderKnowledgeDocuments();
    window.openKnowledgeDocument("");
    ++knowledgeSearch;
    document.getElementById("rag-search-results").replaceChildren();
  };

  window.openKnowledgeDocument = async function openKnowledgeDocument(id, scroll = true) {
    const request = ++documentRequest;
    selectedKnowledgeDocument = id;
    for (const file of document.querySelectorAll("#knowledge-tree [data-document]")) {
      file.setAttribute("aria-current", String(file.dataset.document === id));
    }
    const section = document.getElementById("rag-document-panel");
    section.classList.toggle("hidden", !id);
    if (!id) return;

    const title = document.getElementById("rag-document-title");
    const content = document.getElementById("rag-document-content");
    const remove = document.getElementById("rag-document-delete");
    title.textContent = knowledgeDocuments.find(doc => doc.id === id)?.title || "Document";
    content.textContent = "Loading document…";
    remove.disabled = true;
    const response = await apiJson("/api/rag?doc_id=" + encodeURIComponent(id));
    if (request !== documentRequest) return;
    if (!response.ok) {
      content.textContent = response.data?.error || "Document could not be loaded.";
      return;
    }
    content.textContent = response.data.document.content;
    remove.onclick = async () => {
      if (window.confirm("Delete " + title.textContent + " from Knowledge?")) {
        const result = await apiJson("/api/rag?doc_id=" + encodeURIComponent(id), { method: "DELETE" });
        if (result.ok) await window.refreshCommuneRag();
        else content.textContent = result.data?.error || "Document could not be deleted.";
      }
    };
    remove.classList.toggle("hidden", response.data.document.workspace_file === true);
    remove.disabled = false;
    if (scroll) section.scrollIntoView({ block: "nearest" });
  };

  let knowledgeSignature;
  let knowledgePolling = false;
  window.refreshCommuneRag = async function refreshCommuneRag(live = false) {
    const res = await apiJson("/api/rag");
    const status = document.getElementById("rag-store-status");
    if (!res.ok) {
      status.textContent = res.data?.error || "Knowledge could not be loaded.";
      return;
    }
    const signature = JSON.stringify([res.data.collections, res.data.documents, res.data.chunks_count]);
    if (live && signature === knowledgeSignature) return;
    knowledgeSignature = signature;
    knowledgeCollections = res.data.collections || [];
    knowledgeDocuments = res.data.documents || [];
    const picker = document.getElementById("rag-collection-picker");
    const collection = picker.value;
    const selected = selectedKnowledgeDocument;
    picker.replaceChildren(new Option("All collections", ""));
    for (const entry of knowledgeCollections) picker.append(new Option(entry.name, entry.id));
    picker.value = knowledgeCollections.some(entry => entry.id === collection) ? collection : "";
    renderKnowledgeDocuments();
    if (selected) {
      const documentId = knowledgeDocuments.some(doc => doc.id === selected &&
        (!picker.value || doc.collection_id === picker.value)) ? selected : "";
      window.openKnowledgeDocument(documentId, false);
    }
    status.textContent = knowledgeCollections.length + " collections · " + knowledgeDocuments.length
      + " documents · " + (res.data.chunks_count || 0) + " indexed chunks · Live";
    if (live && document.getElementById("rag-search-results").childNodes.length) window.searchCommuneRagUi();
  };

  setInterval(async () => {
    if (knowledgePolling || document.hidden || document.body.classList.contains("auth-locked") ||
        document.getElementById("view-rag").classList.contains("hidden")) return;
    knowledgePolling = true;
    try {
      await window.refreshCommuneRag(true);
    } catch (_) {
      // Keep the last results available while the connection recovers.
    } finally {
      knowledgePolling = false;
    }
  }, 3500);

  window.ingestCommuneRagUi = async function ingestCommuneRagUi() {
    const collection = document.getElementById("rag-doc-collection")?.value.trim() || "default";
    const title = document.getElementById("rag-doc-title")?.value.trim() || "Untitled";
    const chunk_size = Number(document.getElementById("rag-chunk-size")?.value || 500);
    const content = document.getElementById("rag-doc-content")?.value || "";
    const stEl = document.getElementById("rag-ingest-status");
    const res = await apiJson("/api/rag/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ collection, title, chunk_size, content })
    });
    if (stEl) {
      stEl.textContent = res.ok
        ? "Status: " + res.data.status + " (" + res.data.chunks_added + " chunks)."
        : "Error: " + (res.data?.error || res.status);
    }
    if (res.ok) {
      document.getElementById("rag-doc-content").value = "";
      window.refreshCommuneRag();
    }
  };

  window.searchCommuneRagUi = async function searchCommuneRagUi() {
    const query = document.getElementById("rag-search-query")?.value.trim() || "";
    const mode = document.getElementById("rag-search-mode")?.value || "hybrid";
    const outEl = document.getElementById("rag-search-results");
    if (!query || !outEl) return;
    const request = ++knowledgeSearch;
    const collection_id = document.getElementById("rag-collection-picker").value;
    const res = await apiJson("/api/rag/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, mode, collection_id, top_k: 5 })
    });
    if (request !== knowledgeSearch) return;
    const hits = res.data?.results || [];
    outEl.innerHTML = hits.length
      ? hits.map(h =>
          '<div class="skill-item">' +
          '<div class="row" style="justify-content:space-between;">' +
          '<strong>' + esc(h.title) + '</strong>' +
          '<span class="mono small">rrf=' + h.score + ' · cos=' + h.semantic_score + ' · lex=' + h.lexical_score + '</span>' +
          '</div>' +
          '<div class="small" style="margin-top:4px;white-space:pre-wrap;">' + esc(h.text) + '</div>' +
          '</div>'
        ).join("")
      : '<div class="small">No matching chunks found.</div>';
  };

  window.exportCommuneRagUi = async function exportCommuneRagUi() {
    const fmt = document.getElementById("rag-io-format")?.value || "json";
    const mode = document.getElementById("rag-io-mode")?.value || "embedded";
    const stEl = document.getElementById("rag-store-status");
    const res = await apiJson("/api/rag/export?format=" + encodeURIComponent(fmt) + "&mode=" + encodeURIComponent(mode));
    if (!res.ok) return alert(res.data?.error || "Export failed");
    if (fmt === "sqlite") {
      if (stEl) stEl.textContent = "Exported SQLite database (" + mode + ") to " + res.data.path + " (" + res.data.chunks_count + " chunks).";
      return;
    }
    const blob = new Blob([JSON.stringify(res.data.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "commune-rag-" + mode + ".json";
    a.click();
    URL.revokeObjectURL(url);
    if (stEl) stEl.textContent = "Downloaded commune-rag-" + mode + ".json.";
  };

  window.importCommuneRagSqliteUi = async function importCommuneRagSqliteUi() {
    const mode = document.getElementById("rag-io-mode")?.value || "embedded";
    const stEl = document.getElementById("rag-store-status");
    const res = await apiJson("/api/rag/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format: "sqlite", mode })
    });
    if (!res.ok) return alert(res.data?.error || "SQLite import failed");
    await window.refreshCommuneRag();
    if (stEl) stEl.textContent = "Imported rag.sqlite (" + mode + "): " + JSON.stringify(res.data.counts);
  };

  window.importCommuneRagJsonFile = function importCommuneRagJsonFile(ev) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const mode = document.getElementById("rag-io-mode")?.value || "embedded";
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const payloadData = parsed.data && parsed.data.chunks ? parsed.data : parsed;
        const res = await apiJson("/api/rag/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ format: "json", mode, data: payloadData })
        });
        if (!res.ok) return alert(res.data?.error || "Import failed");
        window.refreshCommuneRag();
      } catch (e) {
        alert("Invalid RAG JSON: " + e.message);
      }
    };
    reader.readAsText(file);
  };

  // -------------------------------------------------------------------------
  // 5. Agent Workspace Config & Declarative Permission Preview (Section 8)
  // -------------------------------------------------------------------------
  async function libraryRequest(path, data) {
    const options = data ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    } : {};
    const result = await apiJson(path, options);
    if (!result.ok) throw new Error(result.data.error || "Request failed");
    return result.data;
  }

  async function libraryAction(statusId, action) {
    const status = document.getElementById(statusId);
    try {
      status.textContent = "";
      await action(status);
    } catch (error) {
      status.textContent = error.message;
    }
  }

  window.loadAgentSetups = async function loadAgentSetups(selectedId) {
    await libraryAction("agent-setup-status", async () => {
      const { setups, active_id } = await libraryRequest("/api/agent-setups");
      const picker = document.getElementById("agent-setup-picker");
      const activation = document.getElementById("agent-setup-activate");
      const selected = selectedId || picker.value || active_id || "";
      const active = setups.find(setup => setup.id === active_id);
      document.getElementById("agent-active-setup").textContent = active
        ? "Active setup: " + active.name
        : "Current workspace settings";
      picker.replaceChildren(new Option(setups.length ? "Choose a saved setup" : "No saved setups yet", ""));
      for (const setup of setups) {
        const description = [setup.agent_name, setup.model].filter(Boolean).join(" · ");
        picker.append(new Option(setup.name + (description ? " — " + description : ""), setup.id));
      }
      picker.value = setups.some(setup => setup.id === selected) ? selected : "";
      picker.onchange = () => { activation.disabled = !picker.value || picker.value === active_id; };
      picker.onchange();
    });
  };

  window.saveAgentSetup = async function saveAgentSetup() {
    await libraryAction("agent-setup-status", async status => {
      const name = document.getElementById("agent-setup-name");
      const setup = await libraryRequest("/api/agent-setups", { action: "save", name: name.value });
      name.value = "";
      await window.loadAgentSetups(setup.id);
      status.textContent = "Saved " + setup.name + " with the current agent settings and role documents.";
    });
  };

  window.activateAgentSetup = async function activateAgentSetup() {
    await libraryAction("agent-setup-status", async status => {
      const id = document.getElementById("agent-setup-picker").value;
      if (!id) return;
      const setup = await libraryRequest("/api/agent-setups", { action: "activate", id });
      await window.loadCommuneWorkspaceConfig();
      await window.loadAgentSetups(id);
      await fetchAndHydrateSettings();
      window.refreshChatRecipientsBar();
      status.textContent = "Activated " + setup.name + ".";
    });
  };

  let markdownLibrary;
  let markdownSelection;
  const markdownOpenFolders = new Set(["markdown", "markdown/current", "markdown/saved", "shared"]);
  let selectedFileFolder = "markdown";
  let createFolder = false;
  let fileRefreshActive = false;
  let fileEditing = false;

  const fileEditor = document.getElementById("markdown-content");
  const fileHighlight = document.getElementById("files-syntax");
  const fileLineNumbers = document.getElementById("files-line-numbers");
  const languagesByExtension = {
    md: "markdown", markdown: "markdown", rst: "text", txt: "text", csv: "text",
    js: "javascript", ts: "javascript", json: "javascript", py: "python", sh: "bash",
    lua: "lua", go: "go", c: "c", h: "c", yaml: "bash", yml: "bash", toml: "bash",
    jbo: "jbo", html: "html", css: "css"
  };

  function updateFileSaveVisibility() {
    const save = document.getElementById("markdown-save-current");
    const file = markdownSelection;
    const writable = file && (file.current || (file.plain && !file.readonly));
    save.classList.toggle("hidden", !writable || fileEditor.value === file.content);
  }

  function scrollFileEditor() {
    fileHighlight.scrollTop = fileEditor.scrollTop;
    fileHighlight.scrollLeft = fileEditor.scrollLeft;
    fileLineNumbers.scrollTop = fileEditor.scrollTop;
  }

  function renderFileEditor() {
    const text = fileEditor.value;
    const ext = markdownSelection?.path?.split(".").at(-1).toLowerCase() || "md";
    const language = languagesByExtension[ext] || "text";
    const lines = text.split("\n");
    if (language === "markdown") {
      fileHighlight.innerHTML = lines.map(line => {
        if (/^\s*#{1,6}\s/.test(line)) return '<span class="ss-tok-kw">' + esc(line) + '</span>';
        if (/^\s*>/.test(line)) return '<span class="ss-tok-cmt">' + esc(line) + '</span>';
        return line.split(/(`[^`]+`)/).map(part => part.startsWith("`") && part.endsWith("`")
          ? '<span class="ss-tok-str">' + esc(part) + '</span>' : esc(part)).join("");
      }).join("\n") + "\n";
    } else if (language === "html") {
      fileHighlight.innerHTML = text.split(/(<[^>]*>)/g).map(part => part.startsWith("<") && part.endsWith(">")
        ? '<span class="ss-tok-kw">' + esc(part) + '</span>' : esc(part)).join("") + "\n";
    } else {
      fileHighlight.innerHTML = (language === "text" ? esc(text) : highlightCodeSource(text, language)) + "\n";
    }
    const editorStyle = getComputedStyle(fileEditor);
    const lineHeight = parseFloat(editorStyle.lineHeight) || 19.5;
    const measureCanvas = renderFileEditor.canvas || (renderFileEditor.canvas = document.createElement("canvas"));
    const measureContext = measureCanvas.getContext("2d");
    measureContext.font = editorStyle.font;
    const availableWidth = Math.max(1, fileEditor.clientWidth -
      (parseFloat(editorStyle.paddingLeft) || 0) - (parseFloat(editorStyle.paddingRight) || 0));
    fileLineNumbers.replaceChildren(...lines.map((line, index) => {
      const span = document.createElement("span");
      span.textContent = String(index + 1);
      const expanded = line.replace(/\t/g, "    ");
      const visualRows = Math.max(1, Math.ceil(measureContext.measureText(expanded).width / availableWidth));
      span.style.height = (visualRows * lineHeight) + "px";
      return span;
    }));
    document.getElementById("files-editor-language").textContent = ext.toUpperCase() + " · " + lines.length +
      (lines.length === 1 ? " line" : " lines");
    scrollFileEditor();
  }

  fileEditor.addEventListener("input", renderFileEditor);
  fileEditor.addEventListener("input", updateFileSaveVisibility);
  fileEditor.addEventListener("scroll", scrollFileEditor);
  fileEditor.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      window.saveCurrentMarkdown();
    }
  });

  function markdownFolder(parent, label, id) {
    const folder = document.createElement("details");
    folder.open = markdownOpenFolders.has(id);
    const summary = document.createElement("summary");
    summary.textContent = label;
    summary.classList.toggle("folder-selected", selectedFileFolder === id);
    summary.onclick = () => {
      selectedFileFolder = id;
      for (const other of document.querySelectorAll("#markdown-tree summary.folder-selected")) other.classList.remove("folder-selected");
      summary.classList.add("folder-selected");
    };
    const entries = document.createElement("div");
    folder.append(summary, entries);
    folder.addEventListener("toggle", () => {
      if (!folder.isConnected) return;
      if (folder.open) markdownOpenFolders.add(id);
      else markdownOpenFolders.delete(id);
    });
    parent.append(folder);
    return entries;
  }

  let fileOpenRequest = 0;

  function markdownFile(parent, label, file) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = file.path;
    button.dataset.path = file.path;
    button.setAttribute("aria-current", String(markdownSelection?.path === file.path));
    button.onclick = async () => {
      const request = ++fileOpenRequest;
      if (file.plain) {
        try {
          const fetched = await readWorkspaceFile(file.path);
          if (request !== fileOpenRequest) return;
          file = { ...file, content: fetched.content, revision: fetched.revision };
        } catch (error) {
          if (request === fileOpenRequest) document.getElementById("markdown-status").textContent = error.message;
          return;
        }
      }
      if (openMarkdownFile(file)) document.getElementById("markdown-content").focus();
    };
    parent.append(button);
  }

  function renderMarkdownTree() {
    const tree = document.getElementById("markdown-tree");
    tree.replaceChildren();
    const children = new Map();
    for (const entry of [...markdownLibrary.entries, ...(markdownLibrary.shared?.entries || [])]) {
      const parent = entry.path.split("/").slice(0, -1).join("/");
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(entry);
    }
    const labels = new Map([
      ["markdown", "Local · " + markdownLibrary.workspace],
      ["shared", "Shared · " + (markdownLibrary.shared?.owner || markdownLibrary.workspace)],
      ["markdown/current", "Current"], ["markdown/saved", "Saved versions"]
    ]);
    for (const [kind, label] of Object.entries(markdownLibrary.types)) {
      labels.set("markdown/saved/" + kind, label);
    }
    const known = new Map();
    for (const [kind, path] of Object.entries(markdownLibrary.current_paths)) {
      known.set(path, { kind, path, current: true });
    }
    for (const version of markdownLibrary.versions) {
      known.set(version.path, version);
      labels.set(version.path.slice(0, version.path.lastIndexOf("/")), version.name);
    }

    function renderFolder(parent, path) {
      const entries = children.get(path) || [];
      entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path, undefined, { numeric: true }));
      for (const entry of entries) {
        const label = labels.get(entry.path) || entry.path.split("/").at(-1);
        if (entry.folder) {
          renderFolder(markdownFolder(parent, label, entry.path), entry.path);
        } else {
          markdownFile(parent, label, known.get(entry.path) || {
            kind: "other", path: entry.path, plain: true,
            readonly: entry.path.startsWith("markdown/saved/")
          });
        }
      }
    }
    renderFolder(tree, "");
    if (markdownLibrary.shared?.error) {
      const offline = document.createElement("p");
      offline.className = "small";
      offline.textContent = markdownLibrary.shared.error;
      tree.append(offline);
    }
  }

  function readWorkspaceFile(path) {
    const query = new URLSearchParams({ path });
    if (path.startsWith("shared/")) query.set("scope", "shared");
    return libraryRequest("/api/files?" + query);
  }

  function openMarkdownFile(file, checkDraft = true) {
    const editor = document.getElementById("markdown-content");
    if (checkDraft && markdownSelection && editor.value !== markdownSelection.content &&
        !window.confirm("Discard the unsaved edits in this Markdown editor?")) return false;
    const currentText = file.current ? markdownLibrary.current[file.kind] : file.content;
    if (file.path) selectedFileFolder = file.path.slice(0, file.path.lastIndexOf("/"));
    markdownSelection = { ...file, content: currentText ?? "" };
    document.getElementById("markdown-content").value = markdownSelection.content;
    document.getElementById("markdown-name").value = file.name || "";
    document.getElementById("markdown-kind").value = file.kind;
    document.getElementById("markdown-kind-row").classList.toggle("hidden", !file.draft);
    document.getElementById("markdown-workspace-path").textContent =
      (file.path?.startsWith("shared/") ? "Shared · " + markdownLibrary.shared.owner : "Local · " + markdownLibrary.workspace)
      + " / " + (file.path || "New Markdown draft");
    updateFileSaveVisibility();
    document.getElementById("markdown-apply").classList.toggle("hidden", !file.id || file.kind === "other");
    document.getElementById("markdown-status").textContent = "";
    renderMarkdownTree();
    renderFileEditor();
    return true;
  }

  window.loadMarkdownLibrary = async function loadMarkdownLibrary(selectedId) {
    await libraryAction("markdown-status", async () => {
      markdownLibrary = await libraryRequest("/api/files");
      document.getElementById("files-index-status").textContent =
        markdownLibrary.indexed_files + " files indexed in Knowledge · Live";
      const kinds = document.getElementById("markdown-kind");
      const kind = kinds.value || "other";
      kinds.replaceChildren(...Object.entries(markdownLibrary.types).map(([id, label]) => new Option(label, id)));
      kinds.value = kind;
      const selected = markdownLibrary.versions.find(version => version.id === selectedId);
      if (selected) {
        const parts = selected.path.split("/");
        for (let i = 1; i < parts.length; i++) markdownOpenFolders.add(parts.slice(0, i).join("/"));
        openMarkdownFile(selected, false);
      } else if (!markdownSelection) {
        openMarkdownFile({
          kind: "soul", current: true, path: markdownLibrary.current_paths.soul
        }, false);
      } else {
        const editor = document.getElementById("markdown-content");
        if (markdownSelection.current && editor.value === markdownSelection.content) {
          openMarkdownFile(markdownSelection, false);
        } else renderMarkdownTree();
      }
    });
  };

  window.openFileCreate = function openFileCreate(folder) {
    if (!markdownLibrary) return;
    createFolder = folder;
    const dialog = document.getElementById("files-create-dialog");
    document.getElementById("files-create-title").textContent = folder ? "New folder" : "New file";
    const picker = document.getElementById("files-create-parent");
    const folders = [...markdownLibrary.entries, ...(markdownLibrary.shared?.entries || [])]
      .filter(entry => entry.folder && !entry.path.startsWith("markdown/saved"));
    picker.replaceChildren(...folders.map(entry => new Option(entry.path, entry.path)));
    picker.value = folders.some(entry => entry.path === selectedFileFolder) ? selectedFileFolder : "markdown";
    const name = document.getElementById("files-create-name");
    name.value = "";
    name.placeholder = folder ? "Project notes" : "notes.md";
    document.getElementById("files-create-status").textContent = "";
    dialog.showModal();
    name.focus();
  };

  window.createWorkspaceEntry = async function createWorkspaceEntry() {
    await libraryAction("files-create-status", async () => {
      const parent = document.getElementById("files-create-parent").value;
      const name = document.getElementById("files-create-name").value.trim();
      if (!name || /[\\/]/.test(name)) throw new Error("Enter a file or folder name without slashes.");
      const path = parent + "/" + name;
      const shared = parent === "shared" || parent.startsWith("shared/");
      const result = await libraryRequest("/api/files", {
        action: createFolder ? "create_folder" : "create_file", path,
        scope: shared ? "shared" : "local"
      });
      const parts = result.path.split("/");
      for (let i = 1; i < parts.length; i++) markdownOpenFolders.add(parts.slice(0, i).join("/"));
      if (createFolder) markdownOpenFolders.add(result.path);
      document.getElementById("files-create-dialog").close();
      await window.loadMarkdownLibrary();
      if (createFolder) {
        selectedFileFolder = result.path;
        renderMarkdownTree();
      } else {
        const file = await readWorkspaceFile(result.path);
        openMarkdownFile({ ...file, plain: true, kind: "other" });
      }
    });
  };

  window.saveCurrentMarkdown = async function saveCurrentMarkdown() {
    await libraryAction("markdown-status", async status => {
      const file = markdownSelection;
      if (!file || (!file.current && (!file.plain || file.readonly))) return;
      const content = fileEditor.value;
      const name = document.getElementById("markdown-name").value.trim() ||
        (file.path || "Document").split("/").at(-1).replace(/\.[^.]+$/, "");
      const kind = file.current ? file.kind : (document.getElementById("markdown-kind").value || "other");
      const { version } = await libraryRequest("/api/files", { action: "save", kind, name, content });
      const payload = file.current ? { action: "write_current", kind: file.kind }
        : file.path.startsWith("shared/") ? { action: "write", scope: "shared", path: file.path, revision: file.revision }
        : { action: "write_file", path: file.path };
      fileEditing = true;
      try {
        const result = await libraryRequest("/api/files", { ...payload, content });
        if (markdownSelection === file) {
          markdownSelection.content = content;
          markdownSelection.revision = result.revision;
        }
        await window.loadMarkdownLibrary(version.id);
        if (file.current) await fetchAndHydrateSettings();
        status.textContent = "Saved " + version.path + " and updated " + (file.path || "the file") + " and Knowledge.";
      } finally {
        fileEditing = false;
      }
    });
  };

  setInterval(async () => {
    if (!markdownLibrary || fileRefreshActive || fileEditing || document.hidden ||
        document.getElementById("view-files").classList.contains("hidden") ||
        document.body.classList.contains("auth-locked")) return;
    fileRefreshActive = true;
    try {
      const current = await libraryRequest("/api/files?live=1");
      const changed = JSON.stringify(current.entries) !== JSON.stringify(markdownLibrary.entries) ||
        JSON.stringify(current.shared) !== JSON.stringify(markdownLibrary.shared);
      if (changed && !fileEditing) {
        const edited = markdownSelection && fileEditor.value !== markdownSelection.content;
        await window.loadMarkdownLibrary();
        const file = markdownSelection;
        if (!edited && file?.plain && fileEditor.value === file.content) {
          const fetched = await readWorkspaceFile(file.path);
          if (markdownSelection === file && fileEditor.value === file.content &&
              (fetched.content !== file.content || fetched.revision !== file.revision)) {
            openMarkdownFile({ ...file, ...fetched }, false);
          }
        }
      }
      document.getElementById("files-index-status").textContent =
        current.indexed_files + (current.shared?.error ? " files indexed · Shared unavailable" : " files indexed in Knowledge · Live");
    } catch (_) {
      document.getElementById("files-index-status").textContent = "Live index temporarily unavailable";
    } finally {
      fileRefreshActive = false;
    }
  }, 3500);

  window.saveMarkdownVersion = async function saveMarkdownVersion() {
    await libraryAction("markdown-status", async status => {
      if (!markdownSelection) return;
      const { version } = await libraryRequest("/api/files", {
        action: "save",
        kind: document.getElementById("markdown-kind").value,
        name: document.getElementById("markdown-name").value,
        content: document.getElementById("markdown-content").value
      });
      await window.loadMarkdownLibrary(version.id);
      status.textContent = "Saved " + version.path + ".";
    });
  };

  window.applyMarkdownVersion = async function applyMarkdownVersion() {
    await libraryAction("markdown-status", async status => {
      const selected = markdownSelection;
      if (!selected?.id) return;
      if (document.getElementById("markdown-content").value !== selected.content) {
        throw new Error("Save your edits as a new version before applying them.");
      }
      const { version } = await libraryRequest("/api/files", { action: "apply", id: selected.id });
      await window.loadMarkdownLibrary(version.id);
      await fetchAndHydrateSettings();
      status.textContent = "Applied " + version.name + " v" + version.version + " to " +
        markdownLibrary.current_paths[version.kind] + ".";
    });
  };

  const permissionDialog = document.getElementById("permission-editor");
  const permissionTree = document.getElementById("permission-tree");
  const permissionJson = document.getElementById("permission-json");
  const permissionStatus = document.getElementById("permission-status");
  const permissionPreview = document.getElementById("permission-preview");
  let permissionGroups = [];
  let pendingPermissionJson = false;
  let permissionSession;
  let workspacePermissionRules = [];

  function parsePermissionGroups(rules) {
    const groups = new Map();
    for (const rule of rules) {
      const text = rule.trim();
      const deny = text.startsWith("!");
      const body = deny ? text.slice(1).trimStart() : text;
      const colon = body.indexOf(":");
      const capability = (colon === -1 ? body : body.slice(0, colon)).trim();
      if (!groups.has(capability)) groups.set(capability, []);
      groups.get(capability).push({ deny, target: colon === -1 ? "" : body.slice(colon + 1).trim() });
    }
    return [...groups].map(([capability, rules]) => ({ capability, rules }));
  }

  function permissionRulesFromTree() {
    return permissionGroups.flatMap(group => group.rules.map(rule => {
      const capability = group.capability.trim();
      const target = rule.target.trim();
      const bareWildcard = !target && (capability === "*" || capability === "**");
      return (rule.deny ? "!" : "") + capability + (bareWildcard ? "" : ":" + target);
    }));
  }

  function permissionChanged() {
    if (!pendingPermissionJson) permissionJson.value = JSON.stringify(permissionRulesFromTree(), null, 2);
    permissionPreview.replaceChildren();
    permissionStatus.textContent = "";
  }

  function permissionControl(label, input) {
    const wrapper = document.createElement("label");
    wrapper.append(label, input);
    return wrapper;
  }

  function permissionButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = action;
    return button;
  }

  function redrawPermissionTree() {
    const openCapabilities = new Set([...permissionTree.querySelectorAll("details[open]")].map(item => item.dataset.capability));
    permissionTree.replaceChildren();
    if (!permissionGroups.length) {
      const empty = document.createElement("p");
      empty.className = "small";
      empty.textContent = "No rules. By default, access is denied.";
      permissionTree.append(empty);
    }
    for (const group of permissionGroups) {
      const branch = document.createElement("details");
      branch.dataset.capability = group.capability;
      branch.open = openCapabilities.has(group.capability) || !group.capability || !openCapabilities.size;
      const name = document.createElement("summary");
      name.textContent = group.capability || "New capability";
      const contents = document.createElement("div");
      contents.className = "permission-branches";
      const capability = document.createElement("input");
      capability.value = group.capability;
      capability.placeholder = "fs.read";
      capability.oninput = () => {
        group.capability = capability.value;
        branch.dataset.capability = group.capability;
        name.textContent = group.capability || "New capability";
        permissionChanged();
      };
      contents.append(permissionControl("Capability name", capability));
      for (const [index, rule] of group.rules.entries()) {
        const row = document.createElement("div");
        row.className = "permission-rule";
        const target = document.createElement("input");
        target.value = rule.target;
        target.placeholder = "Path or *";
        target.oninput = () => {
          rule.target = target.value;
          permissionChanged();
        };
        const effect = document.createElement("select");
        effect.append(new Option("Allow", "allow"), new Option("Deny", "deny"));
        effect.value = rule.deny ? "deny" : "allow";
        effect.onchange = () => {
          rule.deny = effect.value === "deny";
          permissionChanged();
        };
        const remove = permissionButton("Remove", () => {
          group.rules.splice(index, 1);
          if (!group.rules.length) permissionGroups = permissionGroups.filter(item => item !== group);
          redrawPermissionTree();
          permissionChanged();
        });
        remove.setAttribute("aria-label", "Remove rule " + (index + 1) + " from " + (group.capability || "new capability"));
        row.append(permissionControl("Target", target), permissionControl("Access", effect), remove);
        contents.append(row);
      }
      const actions = document.createElement("div");
      actions.className = "permission-rule-actions";
      actions.append(
        permissionButton("Add target", () => {
          group.rules.push({ deny: false, target: "*" });
          redrawPermissionTree();
          permissionChanged();
        }),
        permissionButton("Remove capability", () => {
          permissionGroups = permissionGroups.filter(item => item !== group);
          redrawPermissionTree();
          permissionChanged();
        })
      );
      contents.append(actions);
      branch.append(name, contents);
      permissionTree.append(branch);
    }
  }

  function applyJsonToPermissionTree(rules) {
    permissionGroups = parsePermissionGroups(rules);
    pendingPermissionJson = false;
    permissionTree.inert = false;
    document.getElementById("permission-add").disabled = false;
    permissionTree.replaceChildren();
    redrawPermissionTree();
    permissionChanged();
  }

  async function checkedPermissionRules(preview = false) {
    const rules = pendingPermissionJson ? JSON.parse(permissionJson.value) : permissionRulesFromTree();
    const result = await apiJson(preview ? "/api/permissions/preview" : "/api/permissions/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissions: rules })
    });
    if (!result.ok || !result.data.valid) {
      throw new Error(result.data.errors?.join(" ") || result.data.error || "Permission rules could not be validated.");
    }
    return { rules, results: result.data.results || [] };
  }

  async function permissionAction(action) {
    permissionStatus.textContent = "";
    try {
      await action();
    } catch (error) {
      permissionStatus.textContent = error.message;
    }
  }

  window.openPermissionEditor = function openPermissionEditor(rules, onApply, applyLabel = "Apply to draft") {
    permissionSession = { onApply };
    document.getElementById("permission-apply").textContent = applyLabel;
    document.getElementById("permission-json-panel").open = false;
    applyJsonToPermissionTree(Array.isArray(rules) ? rules.filter(rule => typeof rule === "string") : []);
    permissionDialog.showModal();
  };

  document.getElementById("permission-close").onclick = () => permissionDialog.close();
  document.getElementById("permission-add").onclick = () => {
    permissionGroups.push({ capability: "", rules: [{ deny: false, target: "*" }] });
    redrawPermissionTree();
    permissionChanged();
    permissionTree.lastElementChild?.querySelector("input")?.focus();
  };
  permissionJson.oninput = () => {
    pendingPermissionJson = true;
    permissionTree.inert = true;
    document.getElementById("permission-add").disabled = true;
    permissionPreview.replaceChildren();
    permissionStatus.textContent = "Load or discard the pasted text before editing the tree.";
  };
  document.getElementById("permission-json-load").onclick = () => permissionAction(async () => {
    const { rules } = await checkedPermissionRules();
    applyJsonToPermissionTree(rules);
    permissionStatus.textContent = "Loaded into the tree.";
  });
  document.getElementById("permission-json-reset").onclick = () => applyJsonToPermissionTree(permissionRulesFromTree());
  document.getElementById("permission-json-copy").onclick = () => permissionAction(async () => {
    await navigator.clipboard.writeText(permissionJson.value);
    permissionStatus.textContent = "Copied permission JSON.";
  });
  document.getElementById("permission-check").onclick = () => permissionAction(async () => {
    const { results } = await checkedPermissionRules(true);
    permissionPreview.replaceChildren(...results.map(result => {
      const row = document.createElement("div");
      row.className = "mono";
      row.textContent = (result.allowed ? "Allow" : "Deny") + " · " + result.capability + ":" + result.target;
      return row;
    }));
  });
  document.getElementById("permission-apply").onclick = event => permissionAction(async () => {
    const button = event.currentTarget;
    const session = permissionSession;
    button.disabled = true;
    try {
      const { rules } = await checkedPermissionRules();
      if (!permissionDialog.open || permissionSession !== session) return;
      await session.onApply(rules);
      if (permissionSession === session) permissionDialog.close();
    } finally {
      button.disabled = false;
    }
  });

  function setAgentPermissionDraft(rules) {
    workspacePermissionRules = Array.isArray(rules) ? rules : [];
    document.getElementById("cw-permission-summary").textContent = workspacePermissionRules.length +
      (workspacePermissionRules.length === 1 ? " rule" : " rules");
  }

  window.editAgentPermissions = () => window.openPermissionEditor(workspacePermissionRules, setAgentPermissionDraft);
  window.editLivePermissions = async function editLivePermissions() {
    await libraryAction("tools-status", async status => {
      const { permissions } = await libraryRequest("/api/permissions");
      window.openPermissionEditor(permissions, async rules => {
        await libraryRequest("/api/permissions", { permissions: rules });
        status.textContent = "Saved permissions for this node’s agent.";
      }, "Save permissions");
    });
  };

  function populateAgentEditor(agent) {
    const { permissions = [], ...settings } = agent;
    setAgentPermissionDraft(permissions);
    const values = {
      "cw-agent-name": agent.name ?? "",
      "cw-agent-source": agent.source ?? "",
      "cw-agent-provider": agent.provider ?? "deepinfra",
      "cw-agent-model": agent.model ?? "",
      "cw-agent-endpoint": agent.endpoint ?? "",
      "cw-approval-req": (agent.approval_required || []).join(", "),
      "cw-raw-json": JSON.stringify(settings, null, 2)
    };
    for (const [id, value] of Object.entries(values)) document.getElementById(id).value = value;
  }

  window.loadCommuneWorkspaceConfig = async function loadCommuneWorkspaceConfig() {
    const res = await apiJson("/api/config");
    if (!res.ok || !res.data) return;
    const cfg = res.data.config || {};
    const ag = cfg.agent || {};
    window.__communeInitialServerCfgJson = JSON.stringify(cfg);

    populateAgentEditor(ag);

    const unsup = document.getElementById("cw-unsupported-note");
    if (unsup && Array.isArray(res.data.unsupported_fields)) {
      unsup.textContent = "Unsupported fields notice: " + res.data.unsupported_fields.join(" | ");
    }
  };

  window.saveCommuneWorkspaceConfig = async function saveCommuneWorkspaceConfig() {
    const stEl = document.getElementById("cw-save-status");
    // Optimistic concurrency check against server state
    const check = await apiJson("/api/config");
    if (check.ok && check.data?.config && window.__communeInitialServerCfgJson) {
      if (JSON.stringify(check.data.config) !== window.__communeInitialServerCfgJson) {
        await window.loadCommuneWorkspaceConfig();
        if (stEl) stEl.textContent = "Invalidated: server commune.json changed externally. Reloaded latest server state — review and save again.";
        return;
      }
    }

    let agent;
    try {
      agent = JSON.parse(document.getElementById("cw-raw-json").value || "{}");
      if (!agent || typeof agent !== "object" || Array.isArray(agent)) throw new Error("Use a JSON object.");
    } catch (e) {
      if (stEl) stEl.textContent = "Invalid agent JSON: " + e.message;
      return;
    }
    Object.assign(agent, {
      name: document.getElementById("cw-agent-name")?.value.trim() || "commune-agent",
      source: document.getElementById("cw-agent-source")?.value.trim() ?? "",
      provider: document.getElementById("cw-agent-provider")?.value.trim() || "deepinfra",
      model: document.getElementById("cw-agent-model")?.value.trim() || "",
      endpoint: document.getElementById("cw-agent-endpoint")?.value.trim() || "",
      permissions: workspacePermissionRules,
      approval_required: (document.getElementById("cw-approval-req")?.value || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
    });

    const res = await apiJson("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        replace_agent: true,
        config: { agent }
      })
    });
    if (!res.ok) {
      if (stEl) stEl.textContent = "Save failed: " + (res.data?.error || res.status) + " " + ((res.data?.details || []).join("; "));
      return;
    }
    await window.loadCommuneWorkspaceConfig();
    if (typeof fetchAndHydrateSettings === "function") await fetchAndHydrateSettings();
    await window.loadAgentSetups();
    window.refreshChatRecipientsBar();
    if (stEl) stEl.textContent = "Saved the current agent.";
  };

  window.exportCommuneWorkspaceJson = function exportCommuneWorkspaceJson() {
    let agent;
    try {
      agent = JSON.parse(document.getElementById("cw-raw-json").value || "{}");
    } catch (error) {
      document.getElementById("cw-save-status").textContent = "Invalid agent JSON: " + error.message;
      return;
    }
    const blob = new Blob([JSON.stringify({ ...agent, permissions: workspacePermissionRules }, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "agent.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  window.importCommuneWorkspaceJson = function importCommuneWorkspaceJson(ev) {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const obj = JSON.parse(String(r.result || "{}"));
        const agent = obj?.agent ?? obj;
        if (!agent || typeof agent !== "object" || Array.isArray(agent)) throw new Error("Use an agent JSON object.");
        populateAgentEditor(agent);
        document.getElementById("cw-save-status").textContent = "Imported into the editor. Click Save agent to apply.";
      } catch (e) {
        alert("Invalid JSON file: " + e.message);
      }
    };
    r.readAsText(f);
  };

})();
