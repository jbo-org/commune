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
  let ticketsOfflineUntil = 0;
  let latestTicketQuestions = "";
  async function pollInbox() {
    if (loadingInbox || Date.now() < ticketsOfflineUntil || document.body.classList.contains("auth-locked")) return;
    loadingInbox = true;
    try {
      const result = await apiJson("/api/inbox");
      if (!result.ok || !Array.isArray(result.data.messages)) return;
      const questions = result.data.ticket_questions || [];
      const questionKey = questions.map(question => question.id).join(",");
      const questionsChanged = questionKey !== latestTicketQuestions;
      if (questionsChanged) {
        latestTicketQuestions = questionKey;
        const panel = document.getElementById("ticket-questions");
        const tab = document.getElementById("tab-tickets");
        tab.textContent = questions.length ? "Tickets (" + questions.length + " awaiting you)" : "Tickets";
        panel.classList.toggle("hidden", !questions.length);
        panel.replaceChildren();
        if (questions.length) {
          const title = document.createElement("strong");
          title.textContent = "Agent questions awaiting your answer";
          panel.append(title);
        }
        for (const question of questions) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = question.title + " · " + question.question;
          button.addEventListener("click", () => window.openCommuneTicketDetail(question.filename));
          panel.append(button);
        }
      }
      const messages = result.data.messages;
      window.receiveCommuneChatReplies?.(messages.filter(message => message.chat_id));
      const inbox = messages.filter(message => !message.chat_id).slice(-20).reverse();
      if (!questionsChanged && (inbox[0]?.id || "") === latestInboxId) return;
      latestInboxId = inbox[0]?.id || "";
      const inboxPanel = document.getElementById("chat-inbox");
      inboxPanel.classList.toggle("hidden", !inbox.length && !questions.length);
      if (questionsChanged && questions.length) inboxPanel.open = true;
      document.getElementById("chat-inbox-title").textContent = questions.length
        ? "Inbox (" + questions.length + " awaiting your answer)"
        : "Inbox (" + inbox.length + " recent)";
      const list = document.getElementById("chat-inbox-messages");
      list.replaceChildren();
      for (const question of questions) {
        const entry = document.createElement("article");
        entry.className = "chat-inbox-message";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Answer " + question.title;
        button.addEventListener("click", () => {
          switchView("tickets");
          window.openCommuneTicketDetail(question.filename);
        });
        entry.append(button, document.createElement("br"), question.question);
        list.append(entry);
      }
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
  let ticketBoardSnapshot = "";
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
      ticketBoardSnapshot = "";
      if (statusLine) statusLine.textContent = "Failed to load tickets: " + (res.data?.error || res.status);
      return;
    }
    const list = res.data.tickets || [];
    const snapshot = JSON.stringify(list.map(({ comments, ...ticket }) => ticket));
    if (snapshot === ticketBoardSnapshot) return;
    ticketBoardSnapshot = snapshot;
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
              '<div class="commune-ticket-card" data-ticket-file="' + esc(t.filename) + '" role="button" tabindex="0">' +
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
              (t.job ? '<div class="small" style="margin-top:4px;">' + esc(ticketJobLabel(t.job)) +
                (t.job.steps?.some(step => step.status === "running")
                  ? '<br>' + esc(t.job.steps.find(step => step.status === "running").title) : '') + '</div>' : '') +
              '<div class="commune-progress-track"><div class="commune-progress-fill" style="width:' + Number(t.progress || 0) + '%;"></div></div>' +
              '<div class="row small" style="justify-content:space-between;margin-top:5px;opacity:0.8;">' +
              '<span>' + Number(t.progress || 0) + '%' +
              (Number.isInteger(t.job?.progress) && t.status !== "COMPLETE" ? ' of estimated work' : '') + '</span>' +
              '<span>💬 ' + Number(t.comments_count || 0) + (t.linked_sessions?.length ? ' · 🔗 ' + t.linked_sessions.length : '') + '</span>' +
              '</div>' +
              '</div>'
            )).join("")) +
        '</div>'
      );
    }).join("");
    highlightSelectedTicket();
  };

  function highlightSelectedTicket() {
    const filename = activeTicket?.data.filename;
    const key = name => name?.replace(/\.complete\.md$/, ".md");
    for (const card of ticketGrid?.querySelectorAll("[data-ticket-file]") || []) {
      if (filename && key(card.dataset.ticketFile) === key(filename)) {
        card.setAttribute("aria-current", "true");
      } else {
        card.removeAttribute("aria-current");
      }
    }
  }

  const ticketGrid = document.getElementById("tickets-kanban-grid");
  function selectTicketCard(event) {
    const card = event.target.closest("[data-ticket-file]");
    if (!card || (event.type === "keydown" && event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    window.openCommuneTicketDetail(card.dataset.ticketFile);
  }
  ticketGrid?.addEventListener("click", selectTicketCard);
  ticketGrid?.addEventListener("keydown", selectTicketCard);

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
  let activeTicket = null;
  let refreshingTickets = false;

  function ticketJobLabel(job) {
    const labels = {
      queued: "Queued", planning: "Planning", planned: "Plan ready", running: "Working",
      waiting: "Waiting for your answer", paused: "Paused", blocked: "Work remains", finished: "Run finished", failed: "Run failed"
    };
    const steps = job.steps || [];
    const reported = steps.filter(step => step.status === "completed").length;
    return (labels[job.phase] || "") + (steps.length ? " · " + reported + "/" + steps.length + " steps completed" : "");
  }

  function ticketJobIsActive(job) {
    return ["queued", "planning", "running"].includes(job?.phase);
  }

  function updateTicketRunControl(job) {
    const button = document.getElementById("td-run");
    const spinner = document.getElementById("td-run-spinner");
    const working = ticketJobIsActive(job) || button?.dataset.submitting === "true";
    button?.classList.toggle("hidden", working);
    const waiting = job?.phase === "waiting";
    spinner?.classList.toggle("hidden", !working && !waiting);
    spinner?.classList.toggle("is-waiting", waiting);
    if (spinner) {
      spinner.textContent = waiting ? "!" : "";
      spinner.setAttribute("aria-label", waiting ? "Agent waiting for feedback" : "Agent working");
      spinner.title = waiting ? "Agent waiting for feedback" : "Agent working";
    }
    const review = document.getElementById("td-review");
    if (review) review.disabled = working;
    const remove = document.getElementById("td-delete");
    if (remove) remove.disabled = working || remove.dataset.submitting === "true";
  }

  function renderTicketJob(job, ticket = activeTicket?.data) {
    const panel = document.getElementById("td-job");
    updateTicketRunControl(job);
    const snapshot = JSON.stringify(job || {});
    if (!panel || snapshot === panel.dataset.snapshot) return;
    panel.dataset.snapshot = snapshot;
    panel.classList.toggle("hidden", !job?.phase);
    const steps = job?.steps || [];
    const labels = { pending: "Pending", running: "Working", waiting: "Awaiting input", completed: "Complete", unverified: "Not verified", failed: "Failed" };
    const stepStatus = step => Object.hasOwn(labels, step.status) ? step.status : "pending";
    const weighted = Number.isInteger(job?.progress);
    const active = ticketJobIsActive(job);
    const canApprove = Boolean(steps.length && !active && ticket && ["OPEN", "IN_PROGRESS"].includes(ticket.status));
    panel.innerHTML = job?.phase
      ? '<div class="commune-plan-heading"><strong>' + esc(ticketJobLabel(job)) + '</strong>' +
        (weighted ? '<span>' + job.progress + '% of estimated work</span>' : '') + '</div>' +
        (weighted ? '<div class="commune-plan-track" role="progressbar" aria-label="Estimated plan progress" ' +
          'aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + job.progress + '">' +
          steps.map((step, index) => '<span class="commune-plan-segment is-' + stepStatus(step) +
            '" style="flex-grow:' + Number(step.estimate_percent) + '" title="Step ' + (index + 1) + ' · ' +
            step.estimate_percent + '% · ' + labels[stepStatus(step)] + '"></span>').join("") +
          '</div>' : '') +
        (job.error ? '<p>' + esc(job.error) + '</p>' : '') +
        (steps.length ? '<ol class="commune-plan-steps">' + steps.map((step, index) => {
          const status = stepStatus(step);
          const current = status === "running" || status === "waiting";
          const marker = canApprove
            ? '<input type="checkbox" class="commune-step-check" data-step-index="' + index + '" aria-label="Approve step ' + (index + 1) + '"' + (status === "completed" ? ' checked' : '') + '>'
            : '<span class="commune-plan-marker" aria-hidden="true">' + (status === "completed" ? '✓' : index + 1) + '</span>';
          return '<li class="is-' + status + '"' + (current ? ' aria-current="step"' : '') + '>' +
            marker +
            '<div class="commune-plan-step"><div class="commune-plan-heading"><strong>' + esc(step.title) + '</strong>' +
            '<span class="commune-plan-status">' + labels[status] +
            (Number.isInteger(step.estimate_percent) ? ' · ' + step.estimate_percent + '% estimate' : '') + '</span></div>' +
            (step.report ? '<div class="md commune-ticket-markdown">' + renderMarkdown(step.report) + '</div>' : '') +
            (step.evidence ? '<div class="small">Evidence · ' + esc(step.evidence) + '</div>' : '') +
            '</div></li>';
        }).join("") + '</ol>' : '') +
        (canApprove
          ? '<div class="commune-step-approve-bar">' +
            '<div class="row" style="gap:6px;">' +
            '<button type="button" id="td-steps-all">Check all</button>' +
            '<button type="button" id="td-steps-none">Clear</button>' +
            '</div>' +
            '<button type="button" id="td-approve-steps" class="primary">Approve &amp; Resume</button>' +
            '</div>'
          : '')
      : "";
    if (canApprove) {
      const checks = () => Array.from(panel.querySelectorAll(".commune-step-check"));
      panel.querySelector("#td-steps-all")?.addEventListener("click", () => checks().forEach(c => { c.checked = true; }));
      panel.querySelector("#td-steps-none")?.addEventListener("click", () => checks().forEach(c => { c.checked = false; }));
      panel.querySelector("#td-approve-steps")?.addEventListener("click", async (event) => {
        const btn = event.currentTarget;
        const filename = ticket?.filename || activeTicket?.data?.filename;
        if (!filename) return;
        const approved_indices = checks().filter(c => c.checked).map(c => Number(c.dataset.stepIndex));
        btn.disabled = true;
        btn.textContent = "Approving…";
        try {
          const res = await apiJson("/api/tickets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "approve_steps", filename, approved_indices })
          });
          if (!res.ok) return alert(res.data?.error || "Could not approve steps");
          await pollTickets();
          await pollInbox();
        } catch {
          alert("Connection lost. Refresh the ticket to check status.");
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = "Approve & Resume";
          }
        }
      });
    }
  }

  let shownTicketConfirmation = "";
  function renderTicketConfirmation(ticket) {
    const slot = document.getElementById("td-confirmation");
    const question = ticket.pending_question;
    if (!slot) return;
    if (question?.kind !== "confirm") {
      slot.replaceChildren();
      delete slot.dataset.question;
      return;
    }
    if (slot.dataset.question === question.id) {
      slot.querySelector("button").disabled = ticketJobIsActive(ticket.job);
      return;
    }
    slot.dataset.question = question.id;
    const rawExplanation = String(question.question || "").trim();
    const activeStep = ticket.job?.steps?.find(s => s.status !== "completed");
    const fallbackExplanation = activeStep
      ? "About to continue with: **" + activeStep.title + "**"
      : "About to continue with the current ticket plan.";
    const explanationMd = (!rawExplanation || rawExplanation === "Continue?")
      ? fallbackExplanation
      : rawExplanation;
    slot.innerHTML =
      '<button type="button" class="hidden">Review continue request</button>' +
      '<dialog class="commune-continue-dialog" aria-labelledby="td-continue-title">' +
      '<form><h2 id="td-continue-title">Continue?</h2>' +
      '<div class="md commune-ticket-markdown">' + renderMarkdown(explanationMd) + '</div>' +
      '<div id="td-continue-custom" class="commune-continue-custom hidden">' +
      '<label for="td-continue-note" class="small">What should the agent do instead?</label>' +
      '<textarea id="td-continue-note" rows="3" maxlength="4000" placeholder="Tell the agent what to change or do instead..."></textarea>' +
      '<div class="row" style="justify-content:flex-end;gap:8px;">' +
      '<button type="button" id="td-continue-custom-cancel">Cancel</button>' +
      '<button type="submit" class="primary" value="custom_send">Send</button></div></div>' +
      '<div id="td-continue-actions" class="row commune-continue-actions">' +
      '<button type="submit" class="primary" value="yes">Yes, continue</button>' +
      '<button type="button" id="td-continue-other">No, say something else</button>' +
      '<button type="submit" class="commune-continue-no" value="stop">No, stop what you\'re doing</button>' +
      '</div></form></dialog>';
    const reopen = slot.querySelector("button");
    const dialog = slot.querySelector("dialog");
    const form = dialog.querySelector("form");
    const customBox = dialog.querySelector("#td-continue-custom");
    const customNote = dialog.querySelector("#td-continue-note");
    const actionsRow = dialog.querySelector("#td-continue-actions");
    dialog.querySelector("#td-continue-other").addEventListener("click", () => {
      customBox.classList.remove("hidden");
      actionsRow.classList.add("hidden");
      customNote.focus();
    });
    dialog.querySelector("#td-continue-custom-cancel").addEventListener("click", () => {
      customBox.classList.add("hidden");
      actionsRow.classList.remove("hidden");
    });
    reopen.disabled = ticketJobIsActive(ticket.job);
    reopen.addEventListener("click", () => dialog.showModal());
    dialog.addEventListener("close", () => reopen.classList.remove("hidden"));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const mode = event.submitter?.value || "yes";
      let payload;
      if (mode === "yes") {
        payload = { action: "start", filename: ticket.filename, question_id: question.id, answer: "Yes. Continue with the plan." };
      } else if (mode === "custom_send") {
        const note = customNote.value.trim();
        if (!note) { customNote.focus(); return; }
        payload = { action: "start", filename: ticket.filename, question_id: question.id, answer: note };
      } else {
        payload = { action: "decline_continue", filename: ticket.filename, question_id: question.id };
      }
      const buttons = Array.from(form.querySelectorAll("button"));
      buttons.forEach(button => { button.disabled = true; });
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!res.ok) return alert(res.data?.error || "Could not answer the continue request.");
        dialog.close();
        reopen.disabled = ticketJobIsActive(res.data.job);
        await pollTickets();
        await pollInbox();
      } catch {
        alert("Connection lost. Check the ticket before answering again.");
      } finally {
        buttons.forEach(button => { button.disabled = false; });
      }
    });
    if (shownTicketConfirmation !== question.id && !ticketJobIsActive(ticket.job)) {
      shownTicketConfirmation = question.id;
      dialog.showModal();
    } else {
      reopen.classList.remove("hidden");
    }
  }

  function renderTicketDiscussion(comments = []) {
    const thread = document.getElementById("td-discussion");
    const snapshot = JSON.stringify(comments);
    if (!thread || snapshot === thread.dataset.snapshot) return;
    thread.dataset.snapshot = snapshot;
    document.getElementById("td-discussion-title").textContent = "Discussion (" + comments.length + ")";
    const ordered = comments.slice().reverse();
    thread.innerHTML = ordered.length ? ordered.map(comment =>
      '<article class="commune-comment-bubble"><div class="commune-comment-meta"><strong>' + esc(comment.author) + '</strong>' +
      (comment.ts ? '<time>' + esc(comment.ts.replace("T", " ")) + '</time>' : '') +
      '</div><div class="md commune-ticket-markdown">' + renderMarkdown(comment.display_content || comment.content) +
      '</div></article>'
    ).join("") : '<div class="small">No comments yet.</div>';
    thread.scrollTop = 0;
  }

  function setTicketAddress(filename) {
    const url = new URL(location.href);
    if (filename) url.searchParams.set("ticket", filename);
    else url.searchParams.delete("ticket");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  function showTicketActionError(request, message) {
    if (request !== ticketDetailRequest) return;
    document.getElementById("td-action-error").textContent = message;
  }

  window.selectSidebarTicket = function selectSidebarTicket(filename) {
    if (filename) return window.openCommuneTicketDetail(filename);
    ++ticketDetailRequest;
    activeTicket = null;
    setTicketAddress(null);
    highlightSelectedTicket();
    document.getElementById("ticket-picker").value = "";
    document.getElementById("ticket-detail-card").classList.add("hidden");
    document.getElementById("ticket-detail-modal")?.classList.add("hidden");
    document.body.classList.remove("ticket-modal-open");
  };

  document.getElementById("ticket-detail-modal")?.addEventListener("click", (event) => {
    if (event.target.id === "ticket-detail-modal") window.selectSidebarTicket("");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const modal = document.getElementById("ticket-detail-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (modal.querySelector(".commune-continue-dialog[open]")) return;
    window.selectSidebarTicket("");
  });

  function fetchTicket(filename) {
    return apiJson("/api/tickets?follow_rename=1&id=" + encodeURIComponent(filename));
  }

  async function refreshOpenTicket() {
    const current = activeTicket;
    if (!current || current.request !== ticketDetailRequest) return;
    const res = await fetchTicket(current.data.filename);
    if (activeTicket !== current || current.request !== ticketDetailRequest) return;
    if (!res.ok) {
      if (res.status === 404) document.getElementById("td-live-status").textContent = "This ticket was removed.";
      return;
    }
    const ticket = res.data;
    renderTicketJob(ticket.job);
    renderTicketDiscussion(ticket.comments);
    const changed = JSON.stringify(ticket) !== JSON.stringify(current.data);
    const status = document.getElementById("td-live-status");
    if (changed && current.hasDraft()) {
      renderTicketConfirmation(ticket);
      status.textContent = ticket.content !== current.data.content ? "Ticket updated. Your draft is still open." : "";
    } else if (changed) {
      renderTicketDetail(ticket, current.request, true);
    } else {
      status.textContent = "";
    }
  }

  async function pollTickets() {
    if (refreshingTickets || Date.now() < ticketsOfflineUntil || document.hidden || document.body.classList.contains("auth-locked") ||
        document.getElementById("view-tickets").classList.contains("hidden")) return;
    refreshingTickets = true;
    try {
      await Promise.all([window.refreshCommuneTickets(), refreshOpenTicket()]);
    } catch {
      ticketsOfflineUntil = Date.now() + 10000;
      ticketBoardSnapshot = "";
      document.getElementById("tickets-board-status").textContent = "Commune is offline. Retrying in 10 seconds.";
    } finally {
      refreshingTickets = false;
    }
  }

  setInterval(pollTickets, 2000);
  document.addEventListener("visibilitychange", pollTickets);

  window.openCommuneTicketDetail = async function openCommuneTicketDetail(filename) {
    const request = ++ticketDetailRequest;
    const previous = activeTicket;
    try {
      const res = await fetchTicket(filename);
      if (request !== ticketDetailRequest) return;
      if (!res.ok) throw new Error(res.data?.error || "Ticket not found");
      renderTicketDetail(res.data, request);
    } catch (error) {
      if (request !== ticketDetailRequest) return;
      if (previous) previous.request = request;
      document.getElementById("ticket-picker").value = previous?.data.filename || "";
      const status = document.getElementById("td-live-status") || document.getElementById("tickets-board-status");
      status.textContent = error.message;
    }
  };

  function renderTicketDetail(t, request, live = false) {
    const box = document.getElementById("ticket-detail-card");
    const sourceOpen = live ? box.querySelector("#td-source")?.open : !t.objective;
    document.getElementById("ticket-picker").value = t.filename;
    box.classList.remove("hidden");
    document.getElementById("ticket-detail-modal")?.classList.remove("hidden");
    document.body.classList.add("ticket-modal-open");
    const previousThread = live ? document.getElementById("td-discussion") : null;
    const previousScroll = previousThread?.scrollTop || 0;
    const followDiscussion = previousThread && previousThread.scrollHeight > previousThread.clientHeight &&
      previousThread.scrollHeight - previousThread.clientHeight - previousScroll < 24;
    const busy = ticketJobIsActive(t.job);
    box.innerHTML =
      '<button id="td-close-x" class="commune-ticket-close-x" type="button" aria-label="Close ticket" title="Close (Esc)" onclick="selectSidebarTicket(\'\')">✕</button>' +
      '<div class="card-title" style="flex-wrap:wrap;gap:8px;">' +
      '<div class="commune-ticket-title">' + esc(t.title) + '</div>' +
      '<div id="td-confirmation"></div>' +
      (t.pending_question && t.pending_question.kind !== "confirm"
        ? '<form id="td-answer-form" class="stack commune-ticket-answer">' +
          '<label for="td-answer"><strong>Question from ' + esc(t.pending_question.agent) +
          '</strong></label><div class="md commune-ticket-markdown">' + renderMarkdown(t.pending_question.question) + '</div>' +
          '<textarea id="td-answer" rows="3" maxlength="4000" required placeholder="Your answer"></textarea>' +
          '<div><button class="primary" type="submit"' + (busy ? ' disabled' : '') + ' aria-keyshortcuts="Control+Enter Meta+Enter">Answer and Resume</button> ' +
          '<span class="small">Ctrl+Enter</span></div></form>'
        : '') +
      '<div class="row" style="gap:6px;flex-wrap:wrap;">' +
      '<select id="td-status">' +
      ["OPEN", "IN_PROGRESS", "BLOCKED", "COMPLETE"].map(s => '<option value="' + s + '" ' + (t.status === s ? "selected" : "") + '>' + s + '</option>').join("") +
      '</select>' +
      '<select id="td-priority">' +
      ["CRITICAL", "HIGH", "MEDIUM", "LOW"].map(p => '<option value="' + p + '" ' + (t.priority === p ? "selected" : "") + '>' + p + '</option>').join("") +
      '</select>' +
      '<input id="td-nodes" type="text" value="' + esc((t.assigned_to || []).join(", ")) + '" placeholder="Assigned nodes" style="max-width:170px;" />' +
      (!t.pending_question && ["OPEN", "IN_PROGRESS"].includes(t.status)
        ? '<button id="td-run" type="button">Run with Agent</button>' +
          (["blocked", "finished"].includes(t.job?.phase) && t.job.steps?.length && t.job.steps.every(step => step.status === "completed")
            ? '<button id="td-review" type="button">Review completion</button>' : '') +
          '<button id="td-plan" type="button" aria-controls="td-plan-form" aria-expanded="false"' +
          (busy ? ' disabled' : '') + '>' + (t.job?.steps?.length ? "Revise plan" : "Plan first") + '</button>'
        : '') +
      '<span id="td-run-spinner" class="commune-ticket-spinner hidden" role="status" aria-label="Agent working" title="Agent working"></span>' +
      '<button id="td-make-next" type="button" aria-controls="td-next-form" aria-expanded="false">Make next ticket</button>' +
      '<button onclick="linkActiveChatToTicket(\'' + esc(t.filename) + '\')">Link Active Chat</button>' +
      '<button class="primary" onclick="saveTicketDetailUi(\'' + esc(t.filename) + '\')">Save Ticket</button>' +
      '<button id="td-delete" type="button">Delete ticket</button>' +
      '<button onclick="selectSidebarTicket(\'\')">Close</button>' +
      '</div></div>' +
      '<div id="td-live-status" class="small" role="status"></div>' +
      '<div id="td-action-error" class="small commune-ticket-action-error" role="alert"></div>' +
      '<div id="td-job" class="card hidden" aria-live="polite"></div>' +
      '<form id="td-plan-form" class="stack hidden">' +
      '<label for="td-plan-feedback">Planning feedback</label><textarea id="td-plan-feedback" rows="3" maxlength="4000"></textarea>' +
      '<div><button type="submit" class="primary">Prepare plan</button></div></form>' +
      '<form id="td-next-form" class="stack hidden">' +
      '<div class="small">After ' + esc(t.series?.at(-1)?.title || t.title) + '</div>' +
      '<label for="td-next-title">Next ticket title</label><input id="td-next-title" type="text" required>' +
      '<label for="td-next-objective">Objective</label><textarea id="td-next-objective" rows="3" required></textarea>' +
      '<div><button class="primary" type="submit">Create next ticket</button></div></form>' +
      (t.series?.length > 1 ? '<div id="td-series" class="row" style="flex-wrap:wrap;"><strong>Series</strong></div>' : '') +
      (t.linked_sessions && t.linked_sessions.length
        ? '<div class="small" style="margin-bottom:6px;">Linked Chat Sessions: ' +
          t.linked_sessions.map(sid => '<button type="button" class="badge" style="cursor:pointer;" onclick="jumpToLinkedChat(\'' + esc(sid) + '\')">🔗 ' + esc(sid) + '</button>').join(" ") +
          '</div>'
        : '') +
      '<div class="stack">' +
      (t.objective ? '<div class="small"><strong>Objective</strong></div>' +
        '<div class="md commune-ticket-markdown">' + renderMarkdown(t.objective) + '</div>' : '') +
      '<details id="td-source"' + (sourceOpen ? ' open' : '') + '><summary>Markdown source</summary>' +
      '<textarea id="td-markdown" rows="14" class="mono">' + esc(t.content || "") + '</textarea>' +
      '</details></div>' +
      '<div class="stack commune-discussion-section">' +
      '<div class="small"><strong id="td-discussion-title"></strong></div>' +
      '<div class="row" style="gap:6px;">' +
      '<input id="td-comment-input" type="text" placeholder="Write a comment on this ticket..." style="flex:1;" onkeydown="if(event.key===\'Enter\')postTicketCommentUi(\'' + esc(t.filename) + '\');" />' +
      '<button class="primary" onclick="postTicketCommentUi(\'' + esc(t.filename) + '\')">Comment</button>' +
      '</div>' +
      '<div id="td-discussion" class="commune-comment-thread" role="region" aria-labelledby="td-discussion-title" tabindex="0" aria-live="polite"></div>' +
      '</div>';
    renderTicketDiscussion(t.comments);
    if (!live) box.scrollTop = 0;
    renderTicketJob(t.job, t);
    renderTicketConfirmation(t);
    const seriesList = document.getElementById("td-series");
    if (seriesList) {
      t.series.forEach((member, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = (index + 1) + ". " + member.title;
        if (member.filename === t.filename) {
          button.disabled = true;
          button.setAttribute("aria-current", "step");
        }
        button.addEventListener("click", () => window.openCommuneTicketDetail(member.filename));
        seriesList.append(button);
      });
    }
    document.getElementById("td-delete").addEventListener("click", async (event) => {
      if (!window.confirm('Delete "' + t.title + '" from the board? Its Markdown will be kept in the ticket trash.')) return;
      const button = event.currentTarget;
      button.dataset.submitting = "true";
      button.disabled = true;
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete", filename: t.filename })
        });
        if (!res.ok) return alert(res.data?.error || "Could not delete the ticket");
        if (request === ticketDetailRequest) window.selectSidebarTicket("");
        await window.refreshCommuneTickets();
        await pollInbox();
      } catch {
        alert("Could not delete the ticket. Check the connection and try again.");
      } finally {
        delete button.dataset.submitting;
        if (button.isConnected) {
          const snapshot = document.getElementById("td-job").dataset.snapshot;
          updateTicketRunControl(snapshot ? JSON.parse(snapshot) : t.job);
        }
      }
    });
    const nextForm = document.getElementById("td-next-form");
    const nextButton = document.getElementById("td-make-next");
    nextButton.addEventListener("click", () => {
      if (!t.series_tail) {
        alert("This ticket series has conflicting links.");
        return;
      }
      const hidden = nextForm.classList.toggle("hidden");
      nextButton.setAttribute("aria-expanded", String(!hidden));
      if (!hidden) document.getElementById("td-next-title").focus();
    });
    nextForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (hasEdits()) {
        alert("Save your ticket edits before creating the next ticket.");
        return;
      }
      const submit = nextForm.querySelector("button");
      submit.disabled = true;
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "make_next", source: t.filename, previous_ticket: t.series_tail,
            title: document.getElementById("td-next-title").value.trim(),
            body: document.getElementById("td-next-objective").value.trim()
          })
        });
        if (!res.ok) {
          alert(res.data?.error || "Could not create the next ticket.");
          return;
        }
        await window.refreshCommuneTickets();
        if (request === ticketDetailRequest && !hasEdits()) {
          await window.openCommuneTicketDetail(res.data.filename);
        }
      } catch {
        alert("Connection lost. Refresh the ticket to check whether the next ticket was created.");
      } finally {
        submit.disabled = false;
      }
    });
    const ticketInputs = ["td-markdown", "td-status", "td-priority", "td-nodes"]
      .map(id => document.getElementById(id));
    const savedValues = ticketInputs.map(input => input.value);
    const hasEdits = () => ticketInputs.some((input, index) => input.value !== savedValues[index]);
    const hasDraft = () => hasEdits() || [
      "td-comment-input", "td-answer", "td-next-title", "td-next-objective", "td-plan-feedback"
    ].some(id => document.getElementById(id)?.value) ||
      Boolean(box.querySelector(".commune-continue-dialog[open]")) ||
      (box.contains(document.activeElement) && document.activeElement.matches("input, textarea, select"));
    activeTicket = { data: t, hasDraft, request };
    if (location.hash === "#tickets") setTicketAddress(t.filename);
    highlightSelectedTicket();
    const planForm = document.getElementById("td-plan-form");
    const planButton = document.getElementById("td-plan");
    planButton?.addEventListener("click", () => {
      const hidden = planForm.classList.toggle("hidden");
      planButton.setAttribute("aria-expanded", String(!hidden));
      if (!hidden) document.getElementById("td-plan-feedback").focus();
    });
    planForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (hasEdits()) return alert("Save your ticket edits before planning.");
      const submit = planForm.querySelector("button");
      submit.disabled = true;
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "plan", filename: t.filename, instruction: document.getElementById("td-plan-feedback").value.trim()
          })
        });
        if (!res.ok) return alert(res.data?.error || "Could not prepare the plan.");
        if (request === ticketDetailRequest) {
          document.getElementById("td-plan-feedback").value = "";
          await window.openCommuneTicketDetail(t.filename);
        }
      } catch {
        alert("Connection lost. Check the ticket for planning progress.");
      } finally {
        submit.disabled = false;
      }
    });
    const answerForm = document.getElementById("td-answer-form");
    answerForm?.querySelector("textarea").addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
      event.preventDefault();
      const submit = answerForm.querySelector("button");
      if (!event.repeat && !submit.disabled) answerForm.requestSubmit(submit);
    });
    answerForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const answer = form.querySelector("textarea").value.trim();
      if (!answer) return;
      if (hasEdits()) {
        alert("Save your ticket edits before answering.");
        return;
      }
      const button = form.querySelector("button");
      button.disabled = true;
      button.textContent = "Resuming agent…";
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "start", filename: t.filename, question_id: t.pending_question.id, answer
          })
        });
        if (!res.ok) {
          alert((res.data?.answer_saved ? "Answer saved. " : "") + (res.data?.error || "Could not resume ticket"));
          if (!res.data?.answer_saved && res.status !== 409) return;
        }
        await pollInbox();
        await window.refreshCommuneTickets();
        if (request === ticketDetailRequest && !hasEdits()) await window.openCommuneTicketDetail(t.filename);
      } catch {
        alert("Connection lost. Refresh the ticket to check whether the answer was saved.");
      } finally {
        button.disabled = false;
        button.textContent = "Answer and Resume";
      }
    });
    const runButton = document.getElementById("td-run");
    const reviewButton = document.getElementById("td-review");
    const queueRun = async (action) => {
      const button = runButton;
      if (hasEdits()) {
        alert("Save your ticket edits before running it.");
        return;
      }
      showTicketActionError(request, "");
      button.dataset.submitting = "true";
      updateTicketRunControl();
      try {
        const res = await apiJson("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, filename: t.filename })
        });
        if (!res.ok) {
          showTicketActionError(request, res.data?.error || "Ticket run failed");
          return;
        }
        if (button.isConnected) renderTicketJob(res.data.job);
        await pollInbox();
        await window.refreshCommuneTickets();
        if (request === ticketDetailRequest && !hasEdits()) {
          await window.openCommuneTicketDetail(t.filename);
        }
      } catch {
        showTicketActionError(request, "Connection lost during the ticket run. Refresh to check for a result.");
      } finally {
        delete button.dataset.submitting;
        if (button.isConnected) {
          const snapshot = document.getElementById("td-job").dataset.snapshot;
          updateTicketRunControl(snapshot ? JSON.parse(snapshot) : t.job);
        }
      }
    };
    runButton?.addEventListener("click", () => queueRun("start"));
    reviewButton?.addEventListener("click", () => queueRun("review"));
  }

  window.saveTicketDetailUi = async function saveTicketDetailUi(filename) {
    const current = activeTicket;
    const status = document.getElementById("td-status")?.value;
    const priority = document.getElementById("td-priority")?.value;
    const assigned_to = document.getElementById("td-nodes")?.value || "";
    const content = document.getElementById("td-markdown")?.value || "";
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update", filename, status, priority, assigned_to, content,
        expected_content: current?.data.content
      })
    });
    if (!res.ok) return showTicketActionError(current?.request, res.data?.error || "Failed to save ticket");
    await window.refreshCommuneTickets();
    if (res.data.filename && current?.request === ticketDetailRequest) {
      await window.openCommuneTicketDetail(res.data.filename);
    }
  };

  window.postTicketCommentUi = async function postTicketCommentUi(filename) {
    const request = ticketDetailRequest;
    const inp = document.getElementById("td-comment-input");
    const txt = inp?.value.trim() || "";
    if (!txt) return;
    const res = await apiJson("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "comment", filename, author: selfNodeId || "human", comment: txt })
    });
    if (!res.ok) {
      if (res.data?.comment_saved && inp.isConnected && inp.value.trim() === txt) inp.value = "";
      const error = res.data?.error || "Failed to post comment";
      showTicketActionError(request, error);
      if (res.data?.comment_saved) {
        await pollTickets();
        showTicketActionError(request, error);
      }
      return;
    }
    showTicketActionError(request, "");
    if (inp.isConnected && inp.value.trim() === txt) inp.value = "";
    if (res.data.resumed) document.getElementById("td-live-status").textContent = "Agent resuming from your comment.";
    else if (res.data.waiting_for_feedback) {
      document.getElementById("td-live-status").textContent = "Comment posted; the agent is still waiting for a clear answer.";
    } else if (res.data.declined) {
      document.getElementById("td-live-status").textContent = "The agent paused the plan.";
    }
    await pollTickets();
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
  const markdownOpenFolders = new Set(["markdown", "markdown/current", "markdown/saved", "shared", "shared/agents"]);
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

  function readFilesJsonPref(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v === "1";
    } catch (_) {
      return fallback;
    }
  }
  const filesJsonPrefs = {
    autoformat: readFilesJsonPref("commune.files.jsonAutoFormat", true),
    autocheck: readFilesJsonPref("commune.files.jsonAutoCheck", true),
  };
  document.addEventListener("DOMContentLoaded", () => {
    const af = document.getElementById("files-json-autoformat");
    const ac = document.getElementById("files-json-autocheck");
    if (af) af.checked = filesJsonPrefs.autoformat;
    if (ac) ac.checked = filesJsonPrefs.autocheck;
  });
  window.toggleFilesJsonOption = function toggleFilesJsonOption(kind, enabled) {
    if (kind === "autoformat") {
      filesJsonPrefs.autoformat = Boolean(enabled);
      try { localStorage.setItem("commune.files.jsonAutoFormat", enabled ? "1" : "0"); } catch (_) {}
      if (enabled) {
        const wasClean = Boolean(markdownSelection && fileEditor.value === markdownSelection.content);
        if (maybeAutoFormatJson() && wasClean && markdownSelection) {
          markdownSelection.content = fileEditor.value;
        }
        updateFileSaveVisibility();
      }
    } else if (kind === "autocheck") {
      filesJsonPrefs.autocheck = Boolean(enabled);
      try { localStorage.setItem("commune.files.jsonAutoCheck", enabled ? "1" : "0"); } catch (_) {}
    }
    renderFileEditor();
  };

  function detectFileType(filePath, text) {
    const name = String(filePath || "");
    const dot = name.lastIndexOf(".");
    const ext = dot >= 0 && dot > name.lastIndexOf("/") ? name.slice(dot + 1).toLowerCase() : "";
    if (ext && languagesByExtension[ext]) {
      return {
        label: ext.toUpperCase(),
        language: languagesByExtension[ext],
        isJson: ext === "json",
        auto: false,
      };
    }
    const trimmed = String(text || "").trim();
    if (trimmed) {
      if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
        try {
          JSON.parse(trimmed);
          return { label: "JSON", language: "javascript", isJson: true, auto: true };
        } catch (_) {
          if (trimmed.startsWith("{\"") || trimmed.startsWith("[{")) {
            return { label: "JSON", language: "javascript", isJson: true, auto: true };
          }
        }
      }
      if (/^#!\s*\S*(bash|sh)\b/.test(trimmed)) return { label: "BASH", language: "bash", isJson: false, auto: true };
      if (/^#!\s*\S*python\b/.test(trimmed)) return { label: "PYTHON", language: "python", isJson: false, auto: true };
      if (/^<!DOCTYPE html|^<html\b|^<[a-z]+[\s>]/i.test(trimmed)) return { label: "HTML", language: "html", isJson: false, auto: true };
      if (/^(import|export|const|let|function)\s+/m.test(trimmed)) return { label: "JS", language: "javascript", isJson: false, auto: true };
      if (/^#{1,6}\s+\S/m.test(trimmed)) return { label: "MD", language: "markdown", isJson: false, auto: true };
      if (/^[a-zA-Z0-9_-]+:\s+\S/m.test(trimmed)) return { label: "YAML", language: "text", isJson: false, auto: true };
    }
    return { label: ext ? ext.toUpperCase() : "TEXT", language: "text", isJson: false, auto: !ext };
  }

  function maybeAutoFormatJson() {
    if (!filesJsonPrefs.autoformat) return false;
    const detected = detectFileType(markdownSelection?.path, fileEditor.value);
    if (!detected.isJson) return false;
    const raw = fileEditor.value.trim();
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw);
      const formatted = JSON.stringify(parsed, null, 2);
      if (formatted !== fileEditor.value) {
        fileEditor.value = formatted;
        return true;
      }
    } catch (_) {
      // Leave invalid JSON untouched so user can fix it.
    }
    return false;
  }

  function renderFileEditor() {
    const text = fileEditor.value;
    const preview = document.getElementById("files-json-preview");
    const json = parseJsonPreview(text);
    preview.classList.toggle("hidden", !json);
    preview.querySelector("div").innerHTML = json ? renderJsonPreview(json) : "";
    const detected = detectFileType(markdownSelection?.path, text);
    const language = detected.language;
    const jsonToolbar = document.getElementById("files-json-toolbar");
    const jsonErrEl = document.getElementById("files-json-error");
    if (jsonToolbar) jsonToolbar.classList.toggle("hidden", !detected.isJson);
    if (jsonErrEl && detected.isJson) {
      if (!filesJsonPrefs.autocheck) {
        jsonErrEl.textContent = "";
        jsonErrEl.className = "files-json-status";
      } else if (!text.trim()) {
        jsonErrEl.textContent = "Empty JSON";
        jsonErrEl.className = "files-json-status";
      } else {
        try {
          JSON.parse(text);
          jsonErrEl.textContent = "✓ Valid JSON";
          jsonErrEl.className = "files-json-status is-ok";
        } catch (err) {
          jsonErrEl.textContent = "✕ " + err.message;
          jsonErrEl.className = "files-json-status is-err";
        }
      }
    }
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
    document.getElementById("files-editor-language").textContent =
      detected.label + (detected.auto ? " (auto-detected)" : "") + " · " + lines.length +
      (lines.length === 1 ? " line" : " lines");
    scrollFileEditor();
  }

  fileEditor.addEventListener("input", renderFileEditor);
  fileEditor.addEventListener("input", updateFileSaveVisibility);
  fileEditor.addEventListener("blur", () => {
    if (maybeAutoFormatJson()) renderFileEditor();
  });
  fileEditor.addEventListener("scroll", scrollFileEditor);
  fileEditor.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      window.saveCurrentMarkdown();
    }
  });

  let filesCtxTargetFolder = "content";
  function hideFilesContextMenu() {
    const menu = document.getElementById("files-context-menu");
    if (menu) menu.classList.add("hidden");
  }
  document.addEventListener("click", (ev) => {
    const menu = document.getElementById("files-context-menu");
    if (menu && !menu.classList.contains("hidden") && !menu.contains(ev.target)) hideFilesContextMenu();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") hideFilesContextMenu();
  });
  document.addEventListener("DOMContentLoaded", () => {
    const menu = document.getElementById("files-context-menu");
    if (!menu) return;
    menu.querySelectorAll("[data-files-ctx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const isFolder = btn.getAttribute("data-files-ctx") === "folder";
        selectedFileFolder = filesCtxTargetFolder || "content";
        hideFilesContextMenu();
        window.openFileCreate(isFolder);
      });
    });
  });

  function markdownFolder(parent, label, id) {
    const folder = document.createElement("details");
    folder.open = markdownOpenFolders.has(id) || id === "content";
    const summary = document.createElement("summary");
    summary.textContent = label;
    summary.classList.toggle("folder-selected", selectedFileFolder === id);
    summary.onclick = () => {
      selectedFileFolder = id;
      for (const other of document.querySelectorAll("#markdown-tree summary.folder-selected")) other.classList.remove("folder-selected");
      summary.classList.add("folder-selected");
    };
    summary.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      selectedFileFolder = id;
      filesCtxTargetFolder = id;
      for (const other of document.querySelectorAll("#markdown-tree summary.folder-selected")) other.classList.remove("folder-selected");
      summary.classList.add("folder-selected");
      const menu = document.getElementById("files-context-menu");
      if (!menu) return;
      menu.style.left = Math.min(ev.clientX, window.innerWidth - 180) + "px";
      menu.style.top = Math.min(ev.clientY, window.innerHeight - 100) + "px";
      menu.classList.remove("hidden");
    });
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
    const ver = file.revision ? "v" + file.revision : "";
    const verText = file.git_rev ? file.git_rev : ver;
    const nameSpan = document.createElement("span");
    nameSpan.textContent = label;
    button.append(nameSpan);
    if (verText) {
      const badge = document.createElement("span");
      badge.className = "file-ver-badge";
      badge.textContent = verText;
      button.append(badge);
    }
    button.title = file.path + (verText ? " — " + verText : "");
    button.dataset.path = file.path;
    button.setAttribute("aria-current", String(markdownSelection?.path === file.path));
    button.onclick = async () => {
      const request = ++fileOpenRequest;
      if (file.plain || (file.current && markdownLibrary.current?.[file.kind] == null)) {
        try {
          const fetched = await readWorkspaceFile(file.path);
          if (request !== fileOpenRequest) return;
          file = { ...file, content: fetched.content, revision: fetched.revision, git_rev: fetched.git_rev };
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
          const meta = known.get(entry.path);
          markdownFile(parent, label, meta ? {
            ...meta,
            revision: entry.revision || meta.revision || 1,
            git_rev: entry.git_rev || meta.git_rev || "",
          } : {
            kind: "other", path: entry.path, plain: true, revision: entry.revision || 1,
            git_rev: entry.git_rev || "",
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
        !window.confirm("Discard the unsaved edits in this file editor?")) return false;
    const currentText = file.current
      ? (markdownLibrary.current?.[file.kind] ?? file.content ?? "")
      : (file.content ?? "");
    if (file.path) selectedFileFolder = file.path.slice(0, file.path.lastIndexOf("/"));
    markdownSelection = { ...file, content: currentText ?? "" };
    document.getElementById("markdown-content").value = markdownSelection.content;
    document.getElementById("markdown-name").value = file.name || "";
    document.getElementById("markdown-kind").value = file.kind;
    document.getElementById("markdown-kind-row").classList.toggle("hidden", !file.draft);
    const verLabel = file.git_rev ? file.git_rev : (file.revision ? "v" + file.revision : "");
    const verSuffix = verLabel ? " · " + verLabel : "";
    const wsName = markdownLibrary.workspace || "local";
    document.getElementById("markdown-workspace-path").textContent =
      (file.path?.startsWith("shared/") ? "Shared · " + (markdownLibrary.shared?.owner || wsName) : "Local · " + wsName)
      + " / " + (file.path || "New Markdown draft") + verSuffix;
    const formEl = document.getElementById("markdown-form");
    const emptyEl = document.getElementById("files-empty-state");
    if (formEl) formEl.classList.remove("hidden");
    if (emptyEl) emptyEl.classList.add("hidden");
    if (maybeAutoFormatJson()) {
      markdownSelection.content = fileEditor.value;
    }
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
        const formEl = document.getElementById("markdown-form");
        const emptyEl = document.getElementById("files-empty-state");
        if (formEl) formEl.classList.add("hidden");
        if (emptyEl) emptyEl.classList.remove("hidden");
        document.getElementById("markdown-workspace-path").textContent = "";
        renderMarkdownTree();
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
    const rawFolders = [...(markdownLibrary.entries || []), ...(markdownLibrary.shared?.entries || [])]
      .filter(entry => entry && entry.folder && typeof entry.path === "string" && !entry.path.startsWith("markdown/saved"));
    if (!rawFolders.some(entry => entry.path === "content")) {
      rawFolders.unshift({ name: "content", path: "content", folder: true });
    }
    const folders = rawFolders;
    picker.replaceChildren(...folders.map(entry => new Option(entry.path, entry.path)));
    picker.value = folders.some(entry => entry.path === selectedFileFolder) ? selectedFileFolder : "content";
    const name = document.getElementById("files-create-name");
    name.value = "";
    name.placeholder = folder ? "Project notes" : "notes.md";
    document.getElementById("files-create-status").textContent = "";
    dialog.showModal();
    name.focus();
  };

  window.createWorkspaceEntry = async function createWorkspaceEntry() {
    await libraryAction("files-create-status", async () => {
      const parent = (document.getElementById("files-create-parent").value || "content").replace(/^\/+|\/+$/g, "") || "content";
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
      maybeAutoFormatJson();
      const content = fileEditor.value;
      const payload = file.current ? { action: "write_current", kind: file.kind }
        : file.path.startsWith("shared/") ? { action: "write", scope: "shared", path: file.path, revision: file.revision }
        : { action: "write_file", path: file.path };
      fileEditing = true;
      try {
        const result = await libraryRequest("/api/files", { ...payload, content });
        const nextRev = result.revision || ((file.revision || 0) + 1);
        const nextHash = result.git_rev || file.git_rev || "";
        if (markdownSelection === file) {
          markdownSelection.content = content;
          markdownSelection.revision = nextRev;
          markdownSelection.git_rev = nextHash;
          const wsName = markdownLibrary.workspace || "local";
          const vLabel = nextHash ? nextHash : ("v" + nextRev);
          document.getElementById("markdown-workspace-path").textContent =
            (file.path?.startsWith("shared/") ? "Shared · " + (markdownLibrary.shared?.owner || wsName) : "Local · " + wsName)
            + " / " + (file.path || "New Markdown draft") + " · " + vLabel;
        }
        await window.loadMarkdownLibrary();
        if (file.current) await fetchAndHydrateSettings();
        const brInfo = result.branch
          ? " · branch " + result.branch + " (" + (result.merge_status || "saved") + (result.ticket_id ? ", ticket " + result.ticket_id : "") + ")"
          : "";
        status.textContent = "Saved " + (file.path || "file") + " (v" + nextRev + ")" + brInfo + ".";
      } finally {
        fileEditing = false;
      }
    });
  };

  window.reloadMarkdownLibrary = async function reloadMarkdownLibrary() {
    await window.loadMarkdownLibrary();
    const sel = markdownSelection;
    if (sel && sel.plain && sel.path && fileEditor.value === sel.content) {
      try {
        const fetched = await readWorkspaceFile(sel.path);
        openMarkdownFile({ ...sel, content: fetched.content, revision: fetched.revision }, false);
      } catch (_) {}
    }
  };

  setInterval(async () => {
    if (!markdownLibrary || fileRefreshActive || fileEditing || document.hidden ||
        document.getElementById("view-files").classList.contains("hidden") ||
        document.body.classList.contains("auth-locked")) return;
    fileRefreshActive = true;
    try {
      const current = await libraryRequest("/api/files?live=1");
      if (current && current.ok) {
        const prevSig = JSON.stringify((markdownLibrary.entries || []).map(e => [e.path, e.revision]));
        const nextSig = JSON.stringify((current.entries || []).map(e => [e.path, e.revision]));
        if (prevSig !== nextSig) {
          markdownLibrary = current;
          renderMarkdownTree();
        }
        const sel = markdownSelection;
        if (sel && sel.plain && sel.path && fileEditor.value === sel.content) {
          const fetched = await readWorkspaceFile(sel.path);
          if (fetched && typeof fetched.content === "string" &&
              (fetched.content !== sel.content || fetched.revision !== sel.revision)) {
            openMarkdownFile({ ...sel, content: fetched.content, revision: fetched.revision }, false);
          }
        }
      }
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
    const tokInput = document.getElementById("cw-agent-token");
    if (tokInput) tokInput.value = "";
    const cred = res.data.credential_status || {};
    const credEl = document.getElementById("cw-credential-status");
    const clearBtn = document.getElementById("cw-clear-token-btn");
    const dbgChk = document.getElementById("settings-debug-screens");
    if (dbgChk) dbgChk.checked = Boolean(cfg.debug?.debugScreens);
    if (credEl) {
      credEl.textContent = cred.configured
        ? "Provider token active on host (" + (cred.source || "configured") + "). Secret is never sent to the browser."
        : "No provider token found on host. Paste a token above and click Save agent (stored 0600 in data/provider.key).";
    }
    if (tokInput) {
      tokInput.placeholder = cred.configured
        ? "Active on host (" + (cred.source || "configured") + ") — paste to override"
        : "Paste provider API token (stored host-only)";
    }
    if (clearBtn) {
      clearBtn.classList.toggle("hidden", !cred.has_workspace_override);
    }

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

    const newToken = (document.getElementById("cw-agent-token")?.value || "").trim();
    const payload = {
      replace_agent: true,
      config: { agent }
    };
    if (newToken) payload.provider_token = newToken;

    const res = await apiJson("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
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

  window.saveDebugScreensToggle = async function saveDebugScreensToggle(enabled) {
    const stEl = document.getElementById("settings-debug-screens-status");
    const res = await apiJson("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: { debug: { debugScreens: Boolean(enabled) } } })
    });
    if (stEl) {
      stEl.textContent = res.ok
        ? (enabled ? "Debug screens enabled: automatic Knowledge import paused." : "Debug screens disabled: content/ changes auto-import into Knowledge.")
        : "Failed to save setting: " + (res.data?.error || res.status);
    }
  };

  window.clearWorkspaceProviderToken = async function clearWorkspaceProviderToken() {
    const stEl = document.getElementById("cw-save-status");
    const res = await apiJson("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear_provider_token: true })
    });
    if (!res.ok) {
      if (stEl) stEl.textContent = "Failed to clear token override: " + (res.data?.error || res.status);
      return;
    }
    await window.loadCommuneWorkspaceConfig();
    if (stEl) stEl.textContent = "Cleared workspace token override; using default host credential.";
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

  // -------------------------------------------------------------------------
  // 8. JSON-Composed Wiki (Visual Inline Editor, Markdown & Safe HTML Renderer)
  // -------------------------------------------------------------------------
  const wikiState = {
    pages: [],
    tags: [],
    currentSlug: null,
    currentRecord: null,
    mode: "html",
    editorExpectedRevision: null,
    editorIsNew: false,
    draft: null,
  };

  function wikiDefaultTemplate() {
    const existing = new Set((wikiState.pages || []).map((p) => p.slug));
    let slug = "getting-started";
    if (existing.has(slug)) {
      let n = 2;
      while (existing.has("new-page-" + n)) n++;
      slug = n === 2 && !existing.has("new-page") ? "new-page" : "new-page-" + n;
    }
    return {
      slug,
      title: "Welcome to {{app.name}}",
      summary: "Version {{app.version}} — JSON-composed page with variables",
      tags: ["guide"],
      data: {
        app: {
          name: "Commune Wiki",
          version: "0.0.8",
        },
        author: "local-user",
        block_count: 6,
        safe_html: true,
      },
      blocks: [
        { type: "heading", level: 2, text: "How {{app.name}} works" },
        { type: "paragraph", text: "Every page is stored strictly as JSON and rendered deterministically as Markdown and safe HTML by {{author}}." },
        { type: "list", ordered: false, items: ["Structured blocks ({{block_count}} in this template)", "Safe HTML escaping: {{safe_html}}", "Wiki cross-links like [[getting-started]]"] },
        { type: "callout", tone: "info", title: "Tip for {{app.name}}", text: "Reference values from the \"data\" object using \\{{key\\}} or \\{{nested.key\\}}." },
        { type: "divider" },
        { type: "table", headers: ["Format", "Purpose"], rows: [["JSON", "Source of truth for {{app.name}}"], ["Markdown", "Portable text view"], ["HTML", "Safe web display"]] },
        { type: "code", language: "json", code: JSON.stringify({ app: "{{app.name}}", version: "{{app.version}}" }, null, 2) },
      ],
    };
  }

  function cloneWikiDraft(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function syncJsonTextareaFromDraft() {
    const editor = document.getElementById("wiki-json-editor");
    if (editor && wikiState.draft) {
      editor.value = JSON.stringify(wikiState.draft, null, 2);
    }
    const slugInput = document.getElementById("wiki-edit-slug");
    if (slugInput && wikiState.draft && document.activeElement !== slugInput) {
      slugInput.value = wikiState.draft.slug || "";
    }
  }

  function setWikiStatus(msg, isError) {
    const el = document.getElementById("wiki-status");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("wiki-error", Boolean(isError));
  }

  function renderWikiTagOptions() {
    const select = document.getElementById("wiki-tag-filter");
    if (!select) return;
    const prev = select.value;
    select.innerHTML =
      '<option value="">All tags</option>' +
      wikiState.tags.map((t) => '<option value="' + esc(t) + '">' + esc(t) + "</option>").join("");
    if (wikiState.tags.includes(prev)) select.value = prev;
  }

  function renderWikiSidebarList() {
    const listEl = document.getElementById("wiki-page-list");
    if (!listEl) return;
    if (!wikiState.pages.length) {
      listEl.innerHTML = '<p class="small" style="padding:4px 2px;">No matching wiki pages.</p>';
      return;
    }
    listEl.innerHTML = wikiState.pages
      .map((p) => {
        const active = p.slug === wikiState.currentSlug;
        const meta = p.slug + " · r" + (p.revision || 1) + (p.tags && p.tags.length ? " · " + p.tags.join(", ") : "");
        return (
          '<button type="button" class="wiki-page-item" data-wiki-open="' + esc(p.slug) + '"' +
          (active ? ' aria-current="true"' : "") + ">" +
          '<span class="wiki-page-item-title">' + esc(p.title) + "</span>" +
          '<span class="wiki-page-item-meta">' + esc(meta) + "</span>" +
          "</button>"
        );
      })
      .join("");
    listEl.querySelectorAll("[data-wiki-open]").forEach((btn) => {
      btn.addEventListener("click", () => openWikiPage(btn.getAttribute("data-wiki-open")));
    });
  }

  function bindWikiLinks(container) {
    if (!container) return;
    container.querySelectorAll("a[data-wiki-slug]").forEach((link) => {
      link.addEventListener("click", (ev) => {
        ev.preventDefault();
        const target = link.getAttribute("data-wiki-slug");
        if (target) openWikiPage(target);
      });
    });
  }

  function expandWikiVars(text, data) {
    const src = String(text ?? "");
    if (!src.includes("{{") && !src.includes("}}")) return src;
    let out = "";
    let i = 0;
    while (i < src.length) {
      if (src[i] === "\\" && i + 2 < src.length) {
        if (src[i + 1] === "\\" && i + 3 < src.length && (src.slice(i + 2, i + 4) === "{{" || src.slice(i + 2, i + 4) === "}}")) {
          out += "\\";
          i += 2;
          continue;
        }
        if (src.slice(i + 1, i + 3) === "{{" || src.slice(i + 1, i + 3) === "}}") {
          out += src.slice(i + 1, i + 3);
          i += 3;
          continue;
        }
      }
      if (data && typeof data === "object" && src[i] === "{" && src[i + 1] === "{") {
        const close = src.indexOf("}}", i + 2);
        if (close > i + 2 && !src.slice(i + 2, close).includes("{")) {
          const key = src.slice(i + 2, close).trim();
          const res = resolveWikiVar(key, data);
          if (res.status === "valid") {
            out += res.value;
            i = close + 2;
            continue;
          }
        }
      }
      out += src[i];
      i++;
    }
    return out;
  }

  const wikiReactiveStore = window.WikiReactive ? window.WikiReactive.createStore() : null;
  const wikiPageDataCache = new Map();

  function syncPageIntoReactiveStore(pageObj) {
    if (!wikiReactiveStore || !pageObj || !pageObj.slug) return;
    wikiPageDataCache.set(pageObj.slug, pageObj);
    wikiReactiveStore.setPage(pageObj.slug, pageObj);
  }

  async function hydrateSiblingWikiPages(slugs) {
    if (!wikiReactiveStore || !Array.isArray(slugs)) return;
    let updated = false;
    for (const s of slugs) {
      if (!s || wikiPageDataCache.has(s)) continue;
      try {
        const res = await apiJson("/api/wiki/page/" + encodeURIComponent(s) + "?format=json");
        if (res.ok && res.data && res.data.page) {
          syncPageIntoReactiveStore(res.data.page);
          updated = true;
        }
      } catch (_) {}
    }
    if (updated && wikiState.currentRecord) {
      renderWikiActivePage();
    }
  }

  function applyReactiveToWikiHtml(container, page) {
    if (!wikiReactiveStore || !container || !page || !page.slug) return;
    syncPageIntoReactiveStore(page);
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    const targets = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.includes("{{")) {
        targets.push(node);
      }
    }
    for (const tn of targets) {
      const res = wikiReactiveStore.expandTemplate(page.slug, tn.nodeValue, { track: true });
      if (res.html !== tn.nodeValue) {
        const span = document.createElement("span");
        span.innerHTML = res.html;
        tn.replaceWith(...span.childNodes);
      }
    }
  }

  function renderWikiActivePage() {
    const emptyEl = document.getElementById("wiki-empty-state");
    const htmlPane = document.getElementById("wiki-pane-html");
    const mdPane = document.getElementById("wiki-pane-markdown");
    const jsonPane = document.getElementById("wiki-pane-json");
    const headingEl = document.getElementById("wiki-heading");
    const metaEl = document.getElementById("wiki-meta-line");
    const editBtn = document.getElementById("wiki-edit-btn");
    const deleteBtn = document.getElementById("wiki-delete-btn");

    for (const mode of ["html", "markdown", "json"]) {
      const tab = document.getElementById("wiki-mode-" + mode);
      if (tab) {
        tab.classList.toggle("active", wikiState.mode === mode);
        tab.setAttribute("aria-selected", wikiState.mode === mode ? "true" : "false");
      }
    }

    const rec = wikiState.currentRecord;
    if (!rec || !rec.page) {
      if (headingEl) headingEl.textContent = "Wiki";
      if (metaEl) metaEl.textContent = "JSON-composed pages rendered as Markdown and safe HTML.";
      if (emptyEl) emptyEl.classList.remove("hidden");
      if (htmlPane) htmlPane.classList.add("hidden");
      if (mdPane) mdPane.classList.add("hidden");
      if (jsonPane) jsonPane.classList.add("hidden");
      if (editBtn) editBtn.classList.add("hidden");
      if (deleteBtn) deleteBtn.classList.add("hidden");
      return;
    }

    if (headingEl) {
      if (wikiReactiveStore && rec.page.slug) {
        syncPageIntoReactiveStore(rec.page);
        headingEl.textContent = wikiReactiveStore.expandTemplate(rec.page.slug, rec.page.title || "", { track: true }).text;
      } else {
        headingEl.textContent = expandWikiVars(rec.page.title, rec.page.data);
      }
    }
    if (metaEl) {
      const updated = rec.page.updated_at ? new Date(rec.page.updated_at * 1000).toLocaleString() : "";
      metaEl.textContent =
        "slug: " + rec.page.slug +
        " · rev " + (rec.page.revision || 1) +
        " · " + (rec.page.blocks || []).length + " blocks" +
        (updated ? " · updated " + updated : "");
    }
    if (emptyEl) emptyEl.classList.add("hidden");
    if (editBtn) editBtn.classList.remove("hidden");
    if (deleteBtn) deleteBtn.classList.remove("hidden");

    if (htmlPane) {
      htmlPane.innerHTML = rec.html || "";
      applyReactiveToWikiHtml(htmlPane, rec.page);
      bindWikiLinks(htmlPane);
      htmlPane.classList.toggle("hidden", wikiState.mode !== "html");
    }
    const mdPre = document.getElementById("wiki-markdown-source");
    if (mdPre) mdPre.textContent = rec.markdown || "";
    if (mdPane) mdPane.classList.toggle("hidden", wikiState.mode !== "markdown");

    const jsonPre = document.getElementById("wiki-json-source");
    if (jsonPre) jsonPre.textContent = JSON.stringify(rec.page, null, 2);
    if (jsonPane) jsonPane.classList.toggle("hidden", wikiState.mode !== "json");
  }

  function flattenWikiDataKeys(data, prefix = "", out = []) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    for (const [k, v] of Object.entries(data)) {
      const path = prefix ? prefix + "." + k : k;
      if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        flattenWikiDataKeys(v, path, out);
      } else {
        out.push({ key: path, value: v });
      }
    }
    return out;
  }

  function resolveWikiVar(key, data) {
    const clean = String(key || "").trim();
    if (!clean) return { status: "invalid", reason: "empty variable name" };
    if (wikiReactiveStore && wikiState.draft && wikiState.draft.slug) {
      wikiReactiveStore.setPage(wikiState.draft.slug, {
        slug: wikiState.draft.slug,
        namespaces: wikiState.draft.namespaces,
        data: data || {},
      });
      const r = wikiReactiveStore.evaluate(wikiState.draft.slug, clean);
      if (r.ok) {
        const val = r.value === null || r.value === undefined ? ""
          : typeof r.value === "object" ? JSON.stringify(r.value)
          : String(r.value);
        return { status: "valid", value: val };
      }
      return { status: "invalid", reason: r.error || "invalid reference" };
    }
    if (!data || typeof data !== "object") return { status: "invalid", reason: "no data object" };
    const parts = clean.split(".");
    let cur = data;
    for (const part of parts) {
      if (!part) return { status: "invalid", reason: "invalid path" };
      if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, part)) {
        cur = cur[part];
      } else {
        return { status: "invalid", reason: "unknown key" };
      }
    }
    if (cur === null || cur === undefined) return { status: "valid", value: "" };
    if (typeof cur === "object") return { status: "valid", value: JSON.stringify(cur) };
    return { status: "valid", value: String(cur) };
  }

  function formatWikiVarValue(val) {
    const s = String(val ?? "");
    return s.length > 42 ? s.slice(0, 39) + "…" : s;
  }

  function collectWikiStringsFromDraft(d) {
    if (!d || typeof d !== "object") return [];
    const out = [d.title || "", d.summary || ""];
    for (const b of Array.isArray(d.blocks) ? d.blocks : []) {
      if (!b || typeof b !== "object") continue;
      if (b.text) out.push(b.text);
      if (b.title) out.push(b.title);
      if (b.code) out.push(b.code);
      if (Array.isArray(b.items)) out.push(...b.items);
      if (Array.isArray(b.headers)) out.push(...b.headers);
      if (Array.isArray(b.rows)) {
        for (const r of b.rows) if (Array.isArray(r)) out.push(...r);
      }
      if (Array.isArray(b.columns)) {
        for (const c of b.columns) {
          if (typeof c === "string") out.push(c);
          else if (c && c.text) out.push(c.text);
        }
      }
    }
    return out;
  }

  function renderWikiVarDiagnostics() {
    const bar = document.getElementById("wiki-var-diagnostics");
    if (!bar || !wikiState.draft) return;
    const data = wikiState.draft.data || {};
    const found = new Map();
    let partials = 0;
    let escaped = 0;
    let invalidStrayClose = 0;
    for (const str of collectWikiStringsFromDraft(wikiState.draft)) {
      const s = String(str ?? "");
      let i = 0;
      while (i < s.length) {
        if (s[i] === "\\" && i + 2 < s.length) {
          if (s[i + 1] === "\\" && i + 3 < s.length && (s.slice(i + 2, i + 4) === "{{" || s.slice(i + 2, i + 4) === "}}")) {
            i += 2;
            continue;
          }
          if (s.slice(i + 1, i + 3) === "{{" || s.slice(i + 1, i + 3) === "}}") {
            escaped++;
            i += 3;
            continue;
          }
        }
        if (s[i] === "{" && s[i + 1] === "{") {
          const close = s.indexOf("}}", i + 2);
          if (close >= i + 2 && !s.slice(i + 2, close).includes("{")) {
            const key = s.slice(i + 2, close).trim();
            if (!found.has(key)) found.set(key, resolveWikiVar(key, data));
            i = close + 2;
            continue;
          }
          partials++;
          i += 2;
          continue;
        }
        if (s[i] === "}" && s[i + 1] === "}") {
          invalidStrayClose++;
          i += 2;
          continue;
        }
        i++;
      }
    }
    if (!found.size && !partials && !escaped && !invalidStrayClose) {
      bar.innerHTML = "";
      return;
    }
    let validCount = 0;
    let invalidCount = 0;
    const chips = [];
    for (const [key, res] of found.entries()) {
      if (res.status === "valid") {
        validCount++;
        chips.push(
          '<span class="wiki-var-chip wiki-var-valid" title="Resolved value">' +
          esc("{{" + key + "}}") +
          '<span class="wiki-var-val">→ ' + esc(formatWikiVarValue(res.value)) + "</span></span>"
        );
      } else {
        invalidCount++;
        chips.push(
          '<span class="wiki-var-chip wiki-var-invalid" title="' + esc(res.reason) + '">' +
          esc("{{" + key + "}}") +
          '<span class="wiki-var-err">✕ ' + esc(res.reason) + "</span></span>"
        );
      }
    }
    if (invalidStrayClose > 0) {
      invalidCount += invalidStrayClose;
      chips.push(
        '<span class="wiki-var-chip wiki-var-invalid" title="Unescaped closing control braces must be escaped as \\}}">' +
        invalidStrayClose + " unescaped }}</span>"
      );
    }
    if (partials > 0) {
      chips.push(
        '<span class="wiki-var-chip wiki-var-partial">' +
        partials + " unclosed {{…</span>"
      );
    }
    if (escaped > 0) {
      chips.push(
        '<span class="wiki-var-chip wiki-var-escaped" title="Escaped literal braces (\\{{ / \\}})">' +
        escaped + " escaped</span>"
      );
    }
    const summary =
      '<span class="small" style="color:var(--muted);margin-right:4px;">Vars: ' +
      validCount + " valid" +
      (invalidCount ? ' · <strong style="color:#fca5a5;">' + invalidCount + " error" + (invalidCount === 1 ? "" : "s") + "</strong>" : "") +
      (escaped ? " · " + escaped + " escaped" : "") +
      "</span>";
    bar.innerHTML = summary + chips.join("");
  }

  function renderHighlightedWikiText(el, rawText) {
    const text = rawText == null ? "" : String(rawText);
    const data = wikiState.draft?.data || {};
    if (!text.includes("{{") && !text.includes("}}")) {
      el.textContent = text;
      return;
    }
    const frag = document.createDocumentFragment();
    let buf = "";
    const flush = () => {
      if (buf) {
        frag.appendChild(document.createTextNode(buf));
        buf = "";
      }
    };
    let i = 0;
    while (i < text.length) {
      if (text[i] === "\\" && i + 2 < text.length) {
        if (text[i + 1] === "\\" && i + 3 < text.length && (text.slice(i + 2, i + 4) === "{{" || text.slice(i + 2, i + 4) === "}}")) {
          buf += "\\\\";
          i += 2;
          continue;
        }
        if (text.slice(i + 1, i + 3) === "{{" || text.slice(i + 1, i + 3) === "}}") {
          flush();
          const escChip = document.createElement("span");
          escChip.className = "wiki-var-chip wiki-var-escaped";
          escChip.title = "Escaped literal " + text.slice(i + 1, i + 3);
          escChip.textContent = text.slice(i, i + 3);
          frag.appendChild(escChip);
          i += 3;
          continue;
        }
      }
      if (text[i] === "{" && text[i + 1] === "{") {
        const close = text.indexOf("}}", i + 2);
        if (close >= i + 2 && !text.slice(i + 2, close).includes("{")) {
          flush();
          const key = text.slice(i + 2, close).trim();
          const res = resolveWikiVar(key, data);
          const chip = document.createElement("span");
          chip.className = "wiki-var-chip " + (res.status === "valid" ? "wiki-var-valid" : "wiki-var-invalid");
          chip.title = res.status === "valid" ? "= " + res.value : "Error: " + res.reason;
          chip.textContent = "{{" + key + "}}";
          const badge = document.createElement("span");
          badge.className = res.status === "valid" ? "wiki-var-val" : "wiki-var-err";
          badge.textContent = res.status === "valid" ? "→ " + formatWikiVarValue(res.value) : "✕ " + res.reason;
          chip.appendChild(badge);
          frag.appendChild(chip);
          i = close + 2;
          continue;
        }
        flush();
        const partial = document.createElement("span");
        partial.className = "wiki-var-chip wiki-var-partial";
        partial.textContent = text.slice(i);
        frag.appendChild(partial);
        break;
      }
      if (text[i] === "}" && text[i + 1] === "}") {
        flush();
        const errChip = document.createElement("span");
        errChip.className = "wiki-var-chip wiki-var-invalid";
        errChip.title = "Unescaped closing control braces — escape as \\}}";
        errChip.textContent = "}}";
        const badge = document.createElement("span");
        badge.className = "wiki-var-err";
        badge.textContent = "✕ escape as \\}}";
        errChip.appendChild(badge);
        frag.appendChild(errChip);
        i += 2;
        continue;
      }
      buf += text[i];
      i++;
    }
    flush();
    el.innerHTML = "";
    el.appendChild(frag);
  }

  // Autocomplete controller for partial {{var tokens inside editable fields
  const wikiAcState = {
    el: null,
    onChange: null,
    items: [],
    activeIndex: 0,
    query: "",
    openOffset: -1,
    cursorOffset: -1,
  };

  function getAcPopup() {
    return document.getElementById("wiki-var-autocomplete");
  }

  function hideWikiAutocomplete() {
    const popup = getAcPopup();
    if (popup) popup.classList.add("hidden");
    wikiAcState.el = null;
    wikiAcState.items = [];
    wikiAcState.activeIndex = 0;
  }

  function getCaretOffsetInEl(el) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return -1;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.endContainer)) return -1;
    const pre = range.cloneRange();
    pre.selectNodeContents(el);
    pre.setEnd(range.endContainer, range.endOffset);
    return pre.toString().length;
  }

  function setCaretOffsetInEl(el, offset) {
    const sel = window.getSelection();
    if (!sel) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let remaining = Math.max(0, offset);
    let node;
    while ((node = walker.nextNode())) {
      const len = node.textContent.length;
      if (remaining <= len) {
        const r = document.createRange();
        r.setStart(node, remaining);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return;
      }
      remaining -= len;
    }
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function acceptWikiAutocomplete(index) {
    const el = wikiAcState.el;
    const item = wikiAcState.items[index];
    if (!el || !item) return;
    const raw = el.innerText.replace(/\r\n/g, "\n");
    const before = raw.slice(0, wikiAcState.openOffset);
    let after = raw.slice(wikiAcState.cursorOffset);
    // Avoid duplicating closing braces if already present
    if (after.startsWith("}}")) after = after.slice(2);
    const insertion = "{{" + item.key + "}}";
    const next = before + insertion + after;
    el.textContent = next;
    setCaretOffsetInEl(el, before.length + insertion.length);
    if (typeof wikiAcState.onChange === "function") wikiAcState.onChange(next);
    syncJsonTextareaFromDraft();
    renderWikiVarDiagnostics();
    hideWikiAutocomplete();
  }

  function renderWikiAutocompletePopup(anchorEl) {
    const popup = getAcPopup();
    if (!popup || !wikiAcState.items.length) {
      hideWikiAutocomplete();
      return;
    }
    popup.innerHTML = "";
    wikiAcState.items.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wiki-var-ac-item" + (idx === wikiAcState.activeIndex ? " active" : "");
      btn.setAttribute("role", "option");
      const kSpan = document.createElement("span");
      kSpan.textContent = item.key;
      const vSpan = document.createElement("span");
      vSpan.className = "wiki-var-ac-val";
      vSpan.textContent = formatWikiVarValue(item.value);
      btn.appendChild(kSpan);
      btn.appendChild(vSpan);
      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        acceptWikiAutocomplete(idx);
      });
      popup.appendChild(btn);
    });
    const rect = anchorEl.getBoundingClientRect();
    popup.style.left = Math.min(rect.left, window.innerWidth - 280) + "px";
    popup.style.top = Math.min(rect.bottom + 4, window.innerHeight - 230) + "px";
    popup.classList.remove("hidden");
  }

  function updateWikiAutocomplete(el, onChange) {
    const cursor = getCaretOffsetInEl(el);
    if (cursor < 2) {
      hideWikiAutocomplete();
      return;
    }
    const raw = el.innerText.replace(/\r\n/g, "\n");
    const prefix = raw.slice(0, cursor);
    const openIdx = prefix.lastIndexOf("{{");
    if (openIdx < 0 || prefix.slice(openIdx + 2).includes("}}")) {
      hideWikiAutocomplete();
      return;
    }
    // Count preceding backslashes: odd count means \{{ is escaped (do not autocomplete)
    let bsCount = 0;
    for (let bi = openIdx - 1; bi >= 0 && prefix[bi] === "\\"; bi--) bsCount++;
    if (bsCount % 2 === 1) {
      hideWikiAutocomplete();
      return;
    }
    const query = prefix.slice(openIdx + 2).trim().toLowerCase();
    const allKeys = flattenWikiDataKeys(wikiState.draft?.data || {});
    const matches = allKeys.filter((k) => !query || k.key.toLowerCase().includes(query)).slice(0, 12);
    if (!matches.length) {
      hideWikiAutocomplete();
      return;
    }
    wikiAcState.el = el;
    wikiAcState.onChange = onChange;
    wikiAcState.items = matches;
    wikiAcState.activeIndex = 0;
    wikiAcState.query = query;
    wikiAcState.openOffset = openIdx;
    wikiAcState.cursorOffset = cursor;
    renderWikiAutocompletePopup(el);
  }

  let wikiDoneBtnEl = null;
  let wikiActiveEditEl = null;

  function ensureWikiDoneBtn() {
    if (wikiDoneBtnEl) return wikiDoneBtnEl;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "wiki-edit-done-btn";
    btn.className = "wiki-edit-done-btn hidden";
    btn.textContent = "Done";
    btn.title = "Finish editing this value";
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = wikiActiveEditEl;
      hideWikiDoneBtn();
      if (target) target.blur();
    });
    document.body.appendChild(btn);
    wikiDoneBtnEl = btn;
    return btn;
  }

  function positionWikiDoneBtn(el) {
    const btn = ensureWikiDoneBtn();
    if (!el || !el.isConnected) {
      btn.classList.add("hidden");
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      btn.classList.add("hidden");
      return;
    }
    btn.classList.remove("hidden");
    const bw = btn.offsetWidth || 48;
    const left = Math.max(8, Math.min(window.innerWidth - bw - 8, r.right - bw));
    const top = r.top >= 30 ? (r.top - 24) : (r.bottom + 4);
    btn.style.left = left + "px";
    btn.style.top = Math.max(6, Math.min(window.innerHeight - 28, top)) + "px";
  }

  function showWikiDoneBtn(el) {
    wikiActiveEditEl = el;
    positionWikiDoneBtn(el);
  }

  function hideWikiDoneBtn() {
    wikiActiveEditEl = null;
    if (wikiDoneBtnEl) wikiDoneBtnEl.classList.add("hidden");
  }

  function positionWikiAddBar() {
    const bar = document.querySelector(".wiki-edit-add-bar");
    const modal = document.getElementById("wiki-editor-modal");
    if (!bar) return;
    if (!modal || modal.classList.contains("hidden")) {
      bar.classList.remove("is-floating");
      bar.style.left = "";
      bar.style.top = "";
      return;
    }
    const target = document.querySelector("#wiki-visual-editor .wiki-column.is-active") ||
      document.querySelector("#wiki-visual-editor .wiki-row-wrap.is-active");
    if (!target || !target.isConnected) {
      bar.classList.remove("is-floating");
      bar.style.left = "";
      bar.style.top = "";
      return;
    }
    const r = target.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      bar.classList.remove("is-floating");
      return;
    }
    bar.classList.add("is-floating");
    const bw = bar.offsetWidth || 520;
    const bh = bar.offsetHeight || 40;
    const left = Math.max(12, Math.min(window.innerWidth - bw - 12, r.left));
    const above = r.top - bh - 10;
    const top = above >= 12 ? above : Math.min(window.innerHeight - bh - 12, r.bottom + 10);
    bar.style.left = left + "px";
    bar.style.top = Math.max(12, top) + "px";
  }

  window.addEventListener("scroll", () => {
    if (wikiActiveEditEl) positionWikiDoneBtn(wikiActiveEditEl);
    positionWikiAddBar();
  }, true);
  window.addEventListener("resize", () => {
    if (wikiActiveEditEl) positionWikiDoneBtn(wikiActiveEditEl);
    positionWikiAddBar();
  });

  function makeEditableEl(tag, text, className, onChange) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.contentEditable = "true";
    el.spellcheck = true;
    let rawValue = text == null ? "" : String(text);
    renderHighlightedWikiText(el, rawValue);
    el.addEventListener("focus", () => {
      el.textContent = rawValue;
      showWikiDoneBtn(el);
      updateWikiAutocomplete(el, (v) => {
        rawValue = v;
        onChange(v);
      });
    });
    el.addEventListener("input", () => {
      rawValue = el.innerText.replace(/\r\n/g, "\n");
      onChange(rawValue);
      syncJsonTextareaFromDraft();
      renderWikiVarDiagnostics();
      positionWikiDoneBtn(el);
      updateWikiAutocomplete(el, (v) => {
        rawValue = v;
        onChange(v);
      });
    });
    el.addEventListener("keyup", (ev) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
        updateWikiAutocomplete(el, (v) => {
          rawValue = v;
          onChange(v);
        });
      }
    });
    el.addEventListener("keydown", (ev) => {
      const popup = getAcPopup();
      const acOpen = popup && !popup.classList.contains("hidden") && wikiAcState.el === el;
      if (!acOpen) return;
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        wikiAcState.activeIndex = (wikiAcState.activeIndex + 1) % wikiAcState.items.length;
        renderWikiAutocompletePopup(el);
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        wikiAcState.activeIndex = (wikiAcState.activeIndex - 1 + wikiAcState.items.length) % wikiAcState.items.length;
        renderWikiAutocompletePopup(el);
      } else if (ev.key === "Enter" || ev.key === "Tab") {
        ev.preventDefault();
        acceptWikiAutocomplete(wikiAcState.activeIndex);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        hideWikiAutocomplete();
      }
    });
    el.addEventListener("blur", () => {
      setTimeout(() => {
        if (wikiAcState.el === el) hideWikiAutocomplete();
        if (wikiActiveEditEl === el) hideWikiDoneBtn();
      }, 120);
      renderHighlightedWikiText(el, rawValue);
    });
    return el;
  }

  function buildBlockTools(idx, block) {
    const tools = document.createElement("div");
    tools.className = "wiki-edit-block-tools";
    tools.contentEditable = "false";

    if (block.type === "heading") {
      const sel = document.createElement("select");
      sel.title = "Heading level";
      for (let lvl = 1; lvl <= 6; lvl++) {
        const opt = document.createElement("option");
        opt.value = String(lvl);
        opt.textContent = "H" + lvl;
        if ((block.level || 2) === lvl) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        block.level = Number(sel.value) || 2;
        syncJsonTextareaFromDraft();
        renderWikiVisualEditor();
      });
      tools.appendChild(sel);
    }

    if (block.type === "list") {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.textContent = block.ordered ? "1." : "•";
      toggle.title = "Toggle ordered/unordered list";
      toggle.addEventListener("click", () => {
        block.ordered = !block.ordered;
        syncJsonTextareaFromDraft();
        renderWikiVisualEditor();
      });
      tools.appendChild(toggle);
    }

    if (block.type === "callout") {
      const sel = document.createElement("select");
      sel.title = "Callout tone";
      for (const tone of ["info", "tip", "warning", "danger"]) {
        const opt = document.createElement("option");
        opt.value = tone;
        opt.textContent = tone;
        if ((block.tone || "info") === tone) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        block.tone = sel.value;
        syncJsonTextareaFromDraft();
        renderWikiVisualEditor();
      });
      tools.appendChild(sel);
    }

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.textContent = "↑";
    upBtn.title = "Move up";
    upBtn.disabled = idx === 0;
    upBtn.addEventListener("click", () => {
      if (idx <= 0) return;
      const arr = wikiState.draft.blocks;
      const tmp = arr[idx - 1];
      arr[idx - 1] = arr[idx];
      arr[idx] = tmp;
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
    });
    tools.appendChild(upBtn);

    const dnBtn = document.createElement("button");
    dnBtn.type = "button";
    dnBtn.textContent = "↓";
    dnBtn.title = "Move down";
    dnBtn.disabled = idx >= wikiState.draft.blocks.length - 1;
    dnBtn.addEventListener("click", () => {
      const arr = wikiState.draft.blocks;
      if (idx >= arr.length - 1) return;
      const tmp = arr[idx + 1];
      arr[idx + 1] = arr[idx];
      arr[idx] = tmp;
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
    });
    tools.appendChild(dnBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "×";
    delBtn.title = "Delete block";
    delBtn.addEventListener("click", () => {
      wikiState.draft.blocks.splice(idx, 1);
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
      renderWikiVarDiagnostics();
    });
    tools.appendChild(delBtn);

    return tools;
  }

  function legacyBlockToText(b) {
    if (!b || typeof b !== "object") return "";
    if (b.type === "heading") return b.text || "";
    if (b.type === "paragraph" || b.type === "quote") return b.text || "";
    if (b.type === "callout") return (b.title ? b.title + ": " : "") + (b.text || "");
    if (b.type === "list") return Array.isArray(b.items) ? b.items.map(x => "- " + x).join("\n") : "";
    if (b.type === "code") return b.code || "";
    if (b.type === "link") return (b.label || b.url || "");
    if (b.type === "table") return Array.isArray(b.headers) ? b.headers.join(" | ") : "";
    if (b.type === "divider") return "---";
    return b.text || "";
  }

  function normalizeWikiBlocksToRows(blocks) {
    if (!Array.isArray(blocks) || blocks.length === 0) return [];
    let changed = false;
    const out = blocks.map(b => {
      if (b && b.type === "columns") return b;
      changed = true;
      return { type: "columns", columns: [{ text: legacyBlockToText(b) }] };
    });
    return changed ? out : blocks;
  }

  function renderWikiVisualEditor() {
    const root = document.getElementById("wiki-visual-editor");
    if (!root || !wikiState.draft) return;
    const d = wikiState.draft;
    if (!Array.isArray(d.tags)) d.tags = [];
    if (!Array.isArray(d.blocks)) d.blocks = [];
    const normalized = normalizeWikiBlocksToRows(d.blocks);
    if (normalized !== d.blocks) {
      d.blocks = normalized;
      syncJsonTextareaFromDraft();
    }
    root.innerHTML = "";

    // Header (looks like .wiki-article-header)
    const header = document.createElement("header");
    header.className = "wiki-article-header";
    const h1 = makeEditableEl("h1", d.title || "", "", (v) => { d.title = v.replace(/\n/g, " "); });
    h1.setAttribute("aria-label", "Page title");
    h1.setAttribute("data-placeholder", "Page title…");
    header.appendChild(h1);

    const summary = makeEditableEl("p", d.summary || "", "wiki-summary", (v) => { d.summary = v; });
    summary.setAttribute("aria-label", "Page summary");
    summary.setAttribute("data-placeholder", "Subtitle / summary…");
    header.appendChild(summary);

    const tagsWrap = document.createElement("div");
    tagsWrap.className = "wiki-tags";
    const tagEls = [];
    d.tags.forEach((tag, tIdx) => {
      const pill = document.createElement("span");
      pill.className = "wiki-tag-edit";
      const txt = makeEditableEl("span", tag, "", (v) => { d.tags[tIdx] = v.replace(/\n/g, "").trim(); });
      txt.setAttribute("data-placeholder", "tag");
      txt.setAttribute("aria-label", "Tag");
      txt.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && !ev.defaultPrevented) {
          ev.preventDefault();
          d.tags[tIdx] = (txt.innerText || "").replace(/[\r\n]+/g, "").trim();
          syncJsonTextareaFromDraft();
          txt.blur();
        }
      });
      txt.addEventListener("focus", () => {
        requestAnimationFrame(() => {
          const sel = window.getSelection();
          if (!sel) return;
          const r = document.createRange();
          r.selectNodeContents(txt);
          sel.removeAllRanges();
          sel.addRange(r);
        });
      });
      tagEls.push(txt);
      pill.appendChild(txt);
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "×";
      rm.title = "Remove tag";
      rm.addEventListener("click", () => {
        d.tags.splice(tIdx, 1);
        syncJsonTextareaFromDraft();
        renderWikiVisualEditor();
      });
      pill.appendChild(rm);
      tagsWrap.appendChild(pill);
    });
    const addTagBtn = document.createElement("button");
    addTagBtn.type = "button";
    addTagBtn.className = "wiki-inline-btn";
    addTagBtn.textContent = "+ tag";
    addTagBtn.addEventListener("click", () => {
      d.tags.push("");
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
      const inputs = root.querySelectorAll(".wiki-tag-edit [contenteditable='true']");
      const last = inputs[inputs.length - 1];
      if (last) last.focus();
    });
    tagsWrap.appendChild(addTagBtn);
    header.appendChild(tagsWrap);
    root.appendChild(header);

    // Blocks (rendered with the exact same classes/tags as view mode, directly mutable)
    d.blocks.forEach((block, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "wiki-edit-block";
      wrap.appendChild(buildBlockTools(idx, block));

      if (block.type === "heading") {
        const lvl = Math.min(6, Math.max(1, Number(block.level) || 2));
        const hEl = makeEditableEl("h" + lvl, block.text || "", "", (v) => { block.text = v.replace(/\n/g, " "); });
        hEl.setAttribute("data-placeholder", "Heading…");
        wrap.appendChild(hEl);
      } else if (block.type === "paragraph") {
        const pEl = makeEditableEl("p", block.text || "", "", (v) => { block.text = v; });
        pEl.setAttribute("data-placeholder", "Write paragraph…");
        wrap.appendChild(pEl);
      } else if (block.type === "quote") {
        const qEl = makeEditableEl("blockquote", block.text || "", "wiki-quote", (v) => { block.text = v; });
        qEl.setAttribute("data-placeholder", "Quote…");
        wrap.appendChild(qEl);
      } else if (block.type === "callout") {
        const tone = ["info", "tip", "warning", "danger"].includes(block.tone) ? block.tone : "info";
        const aside = document.createElement("aside");
        aside.className = "wiki-callout wiki-callout-" + tone;
        const titleEl = makeEditableEl("strong", block.title || "", "", (v) => { block.title = v.replace(/\n/g, " "); });
        titleEl.setAttribute("data-placeholder", tone + " title…");
        const bodyEl = makeEditableEl("p", block.text || "", "", (v) => { block.text = v; });
        bodyEl.setAttribute("data-placeholder", "Callout text…");
        aside.appendChild(titleEl);
        aside.appendChild(bodyEl);
        wrap.appendChild(aside);
      } else if (block.type === "list") {
        if (!Array.isArray(block.items)) block.items = [];
        const list = document.createElement(block.ordered ? "ol" : "ul");
        block.items.forEach((item, iIdx) => {
          const li = document.createElement("li");
          const row = document.createElement("div");
          row.className = "wiki-edit-list-item";
          const liEl = makeEditableEl("span", item, "", (v) => { block.items[iIdx] = v.replace(/\n/g, " "); });
          liEl.setAttribute("data-placeholder", "List item…");
          row.appendChild(liEl);
          const rm = document.createElement("button");
          rm.type = "button";
          rm.className = "wiki-edit-list-del";
          rm.textContent = "×";
          rm.title = "Remove item";
          rm.addEventListener("click", () => {
            block.items.splice(iIdx, 1);
            syncJsonTextareaFromDraft();
            renderWikiVisualEditor();
          });
          row.appendChild(rm);
          li.appendChild(row);
          list.appendChild(li);
        });
        wrap.appendChild(list);
        const addItemBtn = document.createElement("button");
        addItemBtn.type = "button";
        addItemBtn.className = "wiki-inline-btn";
        addItemBtn.textContent = "+ item";
        addItemBtn.style.marginTop = "4px";
        addItemBtn.addEventListener("click", () => {
          block.items.push("New item");
          syncJsonTextareaFromDraft();
          renderWikiVisualEditor();
        });
        wrap.appendChild(addItemBtn);
      } else if (block.type === "code") {
        const langRow = document.createElement("div");
        langRow.className = "wiki-edit-code-lang";
        const langLbl = document.createElement("span");
        langLbl.className = "small";
        langLbl.textContent = "lang:";
        const langInput = document.createElement("input");
        langInput.type = "text";
        langInput.value = block.language || "";
        langInput.placeholder = "json";
        langInput.addEventListener("input", () => {
          block.language = langInput.value;
          syncJsonTextareaFromDraft();
        });
        langRow.appendChild(langLbl);
        langRow.appendChild(langInput);
        wrap.appendChild(langRow);
        const pre = document.createElement("pre");
        pre.className = "wiki-code";
        const code = makeEditableEl("code", block.code || "", "", (v) => { block.code = v; });
        code.spellcheck = false;
        pre.appendChild(code);
        wrap.appendChild(pre);
      } else if (block.type === "table") {
        if (!Array.isArray(block.headers) || !block.headers.length) block.headers = ["Column 1"];
        if (!Array.isArray(block.rows)) block.rows = [];
        const tWrap = document.createElement("div");
        tWrap.className = "wiki-table-wrap";
        const table = document.createElement("table");
        table.className = "wiki-table";
        const thead = document.createElement("thead");
        const htr = document.createElement("tr");
        block.headers.forEach((h, hIdx) => {
          const th = makeEditableEl("th", h, "", (v) => { block.headers[hIdx] = v.replace(/\n/g, " "); });
          htr.appendChild(th);
        });
        thead.appendChild(htr);
        table.appendChild(thead);
        const tbody = document.createElement("tbody");
        block.rows.forEach((row, rIdx) => {
          if (!Array.isArray(row)) block.rows[rIdx] = [];
          const tr = document.createElement("tr");
          for (let cIdx = 0; cIdx < block.headers.length; cIdx++) {
            const td = makeEditableEl("td", block.rows[rIdx][cIdx] || "", "", (v) => {
              while (block.rows[rIdx].length < block.headers.length) block.rows[rIdx].push("");
              block.rows[rIdx][cIdx] = v;
            });
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        tWrap.appendChild(table);
        wrap.appendChild(tWrap);
        const tActs = document.createElement("div");
        tActs.className = "wiki-edit-table-actions";
        const addRow = document.createElement("button");
        addRow.type = "button";
        addRow.textContent = "+ Row";
        addRow.addEventListener("click", () => {
          block.rows.push(block.headers.map(() => ""));
          syncJsonTextareaFromDraft();
          renderWikiVisualEditor();
        });
        const addCol = document.createElement("button");
        addCol.type = "button";
        addCol.textContent = "+ Column";
        addCol.addEventListener("click", () => {
          block.headers.push("Column " + (block.headers.length + 1));
          block.rows.forEach((r) => r.push(""));
          syncJsonTextareaFromDraft();
          renderWikiVisualEditor();
        });
        tActs.appendChild(addRow);
        tActs.appendChild(addCol);
        wrap.appendChild(tActs);
      } else if (block.type === "link") {
        const lRow = document.createElement("div");
        lRow.className = "wiki-edit-link-row";
        const lblInput = document.createElement("input");
        lblInput.type = "text";
        lblInput.value = block.label || "";
        lblInput.placeholder = "Link label";
        lblInput.addEventListener("input", () => {
          block.label = lblInput.value;
          syncJsonTextareaFromDraft();
        });
        const urlInput = document.createElement("input");
        urlInput.type = "text";
        urlInput.value = block.url || "";
        urlInput.placeholder = "https://... or wiki:slug";
        urlInput.addEventListener("input", () => {
          block.url = urlInput.value;
          syncJsonTextareaFromDraft();
        });
        lRow.appendChild(lblInput);
        lRow.appendChild(urlInput);
        wrap.appendChild(lRow);
      } else if (block.type === "divider") {
        const dWrap = document.createElement("div");
        dWrap.className = "wiki-edit-divider-wrap";
        const hr = document.createElement("hr");
        hr.className = "wiki-divider";
        const lbl = document.createElement("span");
        lbl.className = "wiki-edit-divider-label";
        lbl.textContent = "rule";
        dWrap.appendChild(hr);
        dWrap.appendChild(lbl);
        wrap.appendChild(dWrap);
      } else if (block.type === "columns") {
        if (!Array.isArray(block.columns) || block.columns.length === 0) {
          block.columns = [{ text: "" }];
        }
        const denom = block.columns.length;
        const rowWrap = document.createElement("div");
        rowWrap.className = "wiki-row-wrap" + (wikiState.activeRowIdx === idx ? " is-active" : "");
        rowWrap.onclick = () => {
          wikiState.activeRowIdx = idx;
          root.querySelectorAll(".wiki-row-wrap").forEach(el => el.classList.remove("is-active"));
          rowWrap.classList.add("is-active");
        };
        const rowHead = document.createElement("div");
        rowHead.className = "wiki-row-head";
        const rowLabel = document.createElement("span");
        rowLabel.textContent = "Row · " + denom + (denom === 1 ? " column (1/1)" : " columns (1/" + denom + " each)");
        rowHead.appendChild(rowLabel);
        const addColBtn = document.createElement("button");
        addColBtn.type = "button";
        addColBtn.textContent = "+ Column (→ 1/" + (denom + 1) + ")";
        addColBtn.onclick = (ev) => {
          ev.stopPropagation();
          const insertAt = wikiState.activeRowIdx === idx &&
            typeof wikiState.activeColIdx === "number" &&
            wikiState.activeColIdx >= 0 && wikiState.activeColIdx < block.columns.length
            ? wikiState.activeColIdx + 1
            : block.columns.length;
          block.columns.splice(insertAt, 0, { text: "" });
          wikiState.activeRowIdx = idx;
          wikiState.activeColIdx = insertAt;
          syncJsonTextareaFromDraft();
          renderWikiVisualEditor();
          focusWikiColAndSelect(idx, insertAt);
        };
        rowHead.appendChild(addColBtn);
        rowWrap.appendChild(rowHead);

        const grid = document.createElement("div");
        grid.className = "wiki-columns";
        grid.style.gridTemplateColumns = "repeat(" + denom + ", minmax(0, 1fr))";
        block.columns.forEach((col, ci) => {
          const textVal = typeof col === "string" ? col : (col?.text || "");
          if (typeof col === "string") block.columns[ci] = { text: col };
          const cell = document.createElement("div");
          const isActiveCol = wikiState.activeRowIdx === idx && wikiState.activeColIdx === ci;
          cell.className = "wiki-column" + (isActiveCol ? " is-active" : "");
          cell.onclick = () => {
            wikiState.activeRowIdx = idx;
            wikiState.activeColIdx = ci;
            root.querySelectorAll(".wiki-row-wrap").forEach(el => el.classList.remove("is-active"));
            rowWrap.classList.add("is-active");
            root.querySelectorAll(".wiki-column").forEach(el => el.classList.remove("is-active"));
            cell.classList.add("is-active");
            positionWikiAddBar();
          };
          const head = document.createElement("div");
          head.className = "wiki-column-head";
          const frac = document.createElement("span");
          frac.textContent = "col " + (ci + 1) + "/" + denom;
          head.appendChild(frac);
          const colTools = document.createElement("div");
          colTools.className = "wiki-column-tools";
          const leftBtn = document.createElement("button");
          leftBtn.type = "button";
          leftBtn.textContent = "←";
          leftBtn.title = "Move column left";
          leftBtn.disabled = ci === 0;
          leftBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (ci === 0) return;
            const tmp = block.columns[ci - 1];
            block.columns[ci - 1] = block.columns[ci];
            block.columns[ci] = tmp;
            wikiState.activeRowIdx = idx;
            wikiState.activeColIdx = ci - 1;
            syncJsonTextareaFromDraft();
            renderWikiVisualEditor();
          };
          const rightBtn = document.createElement("button");
          rightBtn.type = "button";
          rightBtn.textContent = "→";
          rightBtn.title = "Move column right";
          rightBtn.disabled = ci === denom - 1;
          rightBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (ci >= denom - 1) return;
            const tmp = block.columns[ci + 1];
            block.columns[ci + 1] = block.columns[ci];
            block.columns[ci] = tmp;
            wikiState.activeRowIdx = idx;
            wikiState.activeColIdx = ci + 1;
            syncJsonTextareaFromDraft();
            renderWikiVisualEditor();
          };
          const dupBtn = document.createElement("button");
          dupBtn.type = "button";
          dupBtn.textContent = "+";
          dupBtn.title = "Duplicate column (increases denominator)";
          dupBtn.onclick = (ev) => {
            ev.stopPropagation();
            block.columns.splice(ci + 1, 0, { text: textVal });
            wikiState.activeRowIdx = idx;
            wikiState.activeColIdx = ci + 1;
            syncJsonTextareaFromDraft();
            renderWikiVisualEditor();
          };
          colTools.appendChild(leftBtn);
          colTools.appendChild(rightBtn);
          colTools.appendChild(dupBtn);
          if (denom > 1) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "is-danger";
            delBtn.textContent = "×";
            delBtn.title = "Remove column (reduces denominator)";
            delBtn.onclick = (ev) => {
              ev.stopPropagation();
              block.columns.splice(ci, 1);
              wikiState.activeColIdx = Math.max(0, ci - 1);
              syncJsonTextareaFromDraft();
              renderWikiVisualEditor();
            };
            colTools.appendChild(delBtn);
          }
          head.appendChild(colTools);
          cell.appendChild(head);
          const body = makeEditableEl("div", textVal, "wiki-column-body", (v) => {
            block.columns[ci].text = v;
          });
          body.dataset.rowIdx = String(idx);
          body.dataset.colIdx = String(ci);
          body.addEventListener("focus", () => {
            wikiState.activeRowIdx = idx;
            wikiState.activeColIdx = ci;
            positionWikiAddBar();
          });
          body.dataset.placeholder = "Column " + (ci + 1) + " (1/" + denom + ")";
          cell.appendChild(body);
          grid.appendChild(cell);
        });
        rowWrap.appendChild(grid);
        wrap.appendChild(rowWrap);
      }

      root.appendChild(wrap);
    });
    syncWikiAddBlockButtons();
    requestAnimationFrame(positionWikiAddBar);
  }

  function hasWikiRowBlock() {
    const blocks = wikiState.draft?.blocks;
    return Array.isArray(blocks) && blocks.some(b => b && b.type === "columns");
  }

  function syncWikiAddBlockButtons() {
    const hasRow = hasWikiRowBlock();
    document.querySelectorAll('.wiki-edit-add-bar button[data-requires-row="1"]').forEach(btn => {
      btn.disabled = !hasRow;
    });
    const hint = document.getElementById("wiki-add-row-hint");
    if (hint) {
      hint.textContent = hasRow ? "" : "Add a + Row first (all blocks require a row/column).";
    }
  }

  window.updateWikiDraftSlug = function updateWikiDraftSlug(val) {
    if (!wikiState.draft) return;
    wikiState.draft.slug = String(val || "").trim().toLowerCase();
    syncJsonTextareaFromDraft();
  };

  function focusWikiColAndSelect(rowIdx, colIdx, startOff, endOff) {
    requestAnimationFrame(() => {
      const el = document.querySelector(
        '.wiki-column-body[data-row-idx="' + rowIdx + '"][data-col-idx="' + colIdx + '"]'
      );
      if (!el) return;
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el.focus();
      if (typeof startOff === "number" && typeof endOff === "number" && endOff > startOff) {
        const textNode = el.firstChild;
        if (textNode && textNode.nodeType === Node.TEXT_NODE) {
          const maxLen = textNode.textContent.length;
          const s = Math.max(0, Math.min(startOff, maxLen));
          const e = Math.max(s, Math.min(endOff, maxLen));
          const range = document.createRange();
          range.setStart(textNode, s);
          range.setEnd(textNode, e);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
      }
    });
  }

  window.addWikiDraftBlock = function addWikiDraftBlock(type) {
    if (!wikiState.draft) return;
    if (!Array.isArray(wikiState.draft.blocks)) wikiState.draft.blocks = [];
    if (type === "row") {
      const insertAt = typeof wikiState.activeRowIdx === "number" &&
        wikiState.activeRowIdx >= 0 && wikiState.activeRowIdx < wikiState.draft.blocks.length
        ? wikiState.activeRowIdx + 1
        : wikiState.draft.blocks.length;
      wikiState.draft.blocks.splice(insertAt, 0, { type: "columns", columns: [{ text: "" }] });
      wikiState.activeRowIdx = insertAt;
      wikiState.activeColIdx = 0;
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
      focusWikiColAndSelect(insertAt, 0);
      return;
    }
    // Every other block (including + Column) requires a row container.
    let targetRowIdx = -1;
    if (typeof wikiState.activeRowIdx === "number" &&
        wikiState.draft.blocks[wikiState.activeRowIdx]?.type === "columns") {
      targetRowIdx = wikiState.activeRowIdx;
    } else {
      for (let i = wikiState.draft.blocks.length - 1; i >= 0; i--) {
        if (wikiState.draft.blocks[i]?.type === "columns") {
          targetRowIdx = i;
          break;
        }
      }
    }
    if (targetRowIdx < 0) {
      const errEl = document.getElementById("wiki-editor-error");
      if (errEl) errEl.textContent = "Add a Row first — all blocks require a row/column container.";
      return;
    }
    if (type === "column" || type === "columns") {
      const row = wikiState.draft.blocks[targetRowIdx];
      if (!Array.isArray(row.columns)) row.columns = [{ text: "" }];
      const newColIdx = wikiState.activeRowIdx === targetRowIdx &&
        typeof wikiState.activeColIdx === "number" &&
        wikiState.activeColIdx >= 0 && wikiState.activeColIdx < row.columns.length
        ? wikiState.activeColIdx + 1
        : row.columns.length;
      row.columns.splice(newColIdx, 0, { text: "" });
      wikiState.activeRowIdx = targetRowIdx;
      wikiState.activeColIdx = newColIdx;
      syncJsonTextareaFromDraft();
      renderWikiVisualEditor();
      focusWikiColAndSelect(targetRowIdx, newColIdx);
      return;
    }
    const snippets = {
      heading: "New heading",
      paragraph: "Write something...",
      list: "- First item",
      code: "{}",
      quote: "> Quote text",
      callout: "Note: Callout text",
      table: "Column 1 | Column 2",
      link: "[[slug|Link]]",
      divider: "---",
    };
    const snippet = snippets[type];
    if (snippet == null) return;
    const row = wikiState.draft.blocks[targetRowIdx];
    if (!Array.isArray(row.columns) || row.columns.length === 0) {
      row.columns = [{ text: "" }];
    }
    const colIdx = typeof wikiState.activeColIdx === "number" &&
      wikiState.activeColIdx >= 0 && wikiState.activeColIdx < row.columns.length
      ? wikiState.activeColIdx
      : row.columns.length - 1;
    const col = typeof row.columns[colIdx] === "string"
      ? (row.columns[colIdx] = { text: row.columns[colIdx] })
      : row.columns[colIdx];
    const startOff = col.text ? (col.text.length + 1) : 0;
    col.text = col.text ? (col.text + "\n" + snippet) : snippet;
    const endOff = startOff + snippet.length;
    wikiState.activeRowIdx = targetRowIdx;
    wikiState.activeColIdx = colIdx;
    syncJsonTextareaFromDraft();
    renderWikiVisualEditor();
    focusWikiColAndSelect(targetRowIdx, colIdx, startOff, endOff);
  };

  window.syncWikiDraftFromJson = function syncWikiDraftFromJson() {
    const errEl = document.getElementById("wiki-editor-error");
    const raw = document.getElementById("wiki-json-editor")?.value || "";
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Root value must be a JSON object.");
      }
      wikiState.draft = parsed;
      const slugInput = document.getElementById("wiki-edit-slug");
      if (slugInput) slugInput.value = parsed.slug || "";
      renderWikiVisualEditor();
      renderWikiVarDiagnostics();
      if (errEl) errEl.textContent = "";
    } catch (err) {
      if (errEl) errEl.textContent = "Invalid JSON: " + err.message;
    }
  };

  async function openWikiPage(slug) {
    if (!slug) return;
    setWikiStatus("Loading page…");
    const { ok, data } = await apiJson("/api/wiki/page/" + encodeURIComponent(slug) + "?format=all");
    if (!ok) {
      setWikiStatus(data.error || "Could not load wiki page.", true);
      return;
    }
    wikiState.currentSlug = data.slug;
    wikiState.currentRecord = data;
    if (data.page) {
      syncPageIntoReactiveStore(data.page);
      if (wikiReactiveStore) wikiReactiveStore.notifyChange(data.slug);
    }
    if (location.hash.startsWith("#wiki")) {
      const nextHash = "#wiki:" + data.slug;
      if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
    }
    renderWikiSidebarList();
    renderWikiActivePage();
    setWikiStatus("");
  }

  window.setWikiViewMode = function setWikiViewMode(mode) {
    if (!["html", "markdown", "json"].includes(mode)) return;
    wikiState.mode = mode;
    renderWikiActivePage();
  };

  window.refreshCommuneWiki = async function refreshCommuneWiki(preferredSlug) {
    const q = (document.getElementById("wiki-search-input")?.value || "").trim();
    const tag = (document.getElementById("wiki-tag-filter")?.value || "").trim();
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (tag) params.set("tag", tag);
    const qs = params.toString() ? "?" + params.toString() : "";
    const { ok, data } = await apiJson("/api/wiki" + qs);
    if (!ok) {
      setWikiStatus(data.error || "Failed to load wiki pages.", true);
      return;
    }
    wikiState.pages = Array.isArray(data.pages) ? data.pages : [];
    wikiState.tags = Array.isArray(data.tags) ? data.tags : [];
    hydrateSiblingWikiPages(wikiState.pages.map(p => p.slug));
    renderWikiTagOptions();
    renderWikiSidebarList();
    const targetSlug = preferredSlug || wikiState.currentSlug || (wikiState.pages[0] && wikiState.pages[0].slug);
    if (targetSlug) {
      await openWikiPage(targetSlug);
    } else {
      wikiState.currentSlug = null;
      wikiState.currentRecord = null;
      renderWikiActivePage();
    }
  };

  let wikiFilterTimer = null;
  window.filterCommuneWikiList = function filterCommuneWikiList() {
    clearTimeout(wikiFilterTimer);
    wikiFilterTimer = setTimeout(() => window.refreshCommuneWiki(wikiState.currentSlug), 120);
  };

  function showWikiEditor(isNew, pageObj, expectedRev) {
    const modal = document.getElementById("wiki-editor-modal");
    const heading = document.getElementById("wiki-editor-heading");
    const slugInput = document.getElementById("wiki-edit-slug");
    const errEl = document.getElementById("wiki-editor-error");
    const preview = document.getElementById("wiki-preview-area");
    wikiState.editorIsNew = isNew;
    wikiState.editorExpectedRevision = expectedRev;
    wikiState.draft = cloneWikiDraft(pageObj);
    if (heading) heading.textContent = isNew ? "New wiki page" : "Editing: " + pageObj.slug;
    if (slugInput) {
      slugInput.value = pageObj.slug || "";
      slugInput.readOnly = !isNew;
    }
    if (errEl) errEl.textContent = "";
    if (preview) preview.classList.add("hidden");
    renderWikiVisualEditor();
    renderWikiVarDiagnostics();
    syncJsonTextareaFromDraft();
    hideWikiAutocomplete();
    if (modal) modal.classList.remove("hidden");
  }

  window.openWikiEditorNew = function openWikiEditorNew() {
    showWikiEditor(true, wikiDefaultTemplate(), null);
  };

  window.openWikiEditorCurrent = function openWikiEditorCurrent() {
    const rec = wikiState.currentRecord;
    if (!rec || !rec.page) return;
    const editable = {
      slug: rec.page.slug,
      title: rec.page.title,
      summary: rec.page.summary || "",
      tags: rec.page.tags || [],
      ...(rec.page.data && typeof rec.page.data === "object" ? { data: rec.page.data } : {}),
      blocks: rec.page.blocks || [],
    };
    showWikiEditor(false, editable, rec.page.revision || 1);
  };

  window.closeWikiEditor = function closeWikiEditor() {
    hideWikiAutocomplete();
    const modal = document.getElementById("wiki-editor-modal");
    if (modal) modal.classList.add("hidden");
  };

  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    const modal = document.getElementById("wiki-editor-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    const popup = getAcPopup();
    if (popup && !popup.classList.contains("hidden")) {
      ev.preventDefault();
      hideWikiAutocomplete();
      return;
    }
    ev.preventDefault();
    window.closeWikiEditor();
  });

  function getWikiDraftPayload() {
    if (wikiState.draft && typeof wikiState.draft === "object") return wikiState.draft;
    const errEl = document.getElementById("wiki-editor-error");
    const raw = document.getElementById("wiki-json-editor")?.value || "";
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Root value must be a JSON object.");
      }
      if (errEl) errEl.textContent = "";
      return parsed;
    } catch (err) {
      if (errEl) errEl.textContent = "Invalid JSON: " + err.message;
      return null;
    }
  }

  window.previewWikiDraft = async function previewWikiDraft() {
    const parsed = getWikiDraftPayload();
    if (!parsed) return;
    const errEl = document.getElementById("wiki-editor-error");
    const preview = document.getElementById("wiki-preview-area");
    const { ok, data } = await apiJson("/api/wiki", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", page: parsed }),
    });
    if (!ok) {
      if (errEl) errEl.textContent = data.error || "Preview validation failed.";
      return;
    }
    if (errEl) errEl.textContent = "";
    const htmlEl = document.getElementById("wiki-preview-html");
    const mdEl = document.getElementById("wiki-preview-markdown");
    if (htmlEl) {
      htmlEl.innerHTML = data.html || "";
      bindWikiLinks(htmlEl);
    }
    if (mdEl) mdEl.textContent = data.markdown || "";
    if (preview) preview.classList.remove("hidden");
  };

  window.saveWikiDraft = async function saveWikiDraft() {
    if (wikiState.saving) return;
    const parsed = getWikiDraftPayload();
    if (!parsed) return;
    wikiState.saving = true;
    const saveBtn = document.getElementById("wiki-save-btn");
    if (saveBtn) saveBtn.disabled = true;
    try {
      const errEl = document.getElementById("wiki-editor-error");
      const payload = {
        action: wikiState.editorIsNew ? "create" : "save",
        page: parsed,
      };
      if (!wikiState.editorIsNew && wikiState.editorExpectedRevision !== null) {
        payload.expected_revision = wikiState.editorExpectedRevision;
      }
      const { ok, data } = await apiJson("/api/wiki", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!ok) {
        if (errEl) errEl.textContent = data.error || "Failed to save wiki page.";
        return;
      }
      wikiState.currentSlug = data.slug;
      wikiState.currentRecord = data;
      window.closeWikiEditor();
      await window.refreshCommuneWiki(data.slug);
      setWikiStatus("Saved '" + data.slug + "' (rev " + (data.page?.revision || 1) + ").");
    } finally {
      wikiState.saving = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  };

  window.deleteCurrentWikiPage = async function deleteCurrentWikiPage() {
    const slug = wikiState.currentSlug;
    if (!slug) return;
    if (!confirm("Delete wiki page '" + slug + "'?")) return;
    const { ok, data } = await apiJson("/api/wiki/page/" + encodeURIComponent(slug), { method: "DELETE" });
    if (!ok) {
      setWikiStatus(data.error || "Failed to delete wiki page.", true);
      return;
    }
    wikiState.currentSlug = null;
    wikiState.currentRecord = null;
    window.closeWikiEditor();
    await window.refreshCommuneWiki();
    setWikiStatus("Deleted '" + slug + "'.");
  };

  window.copyWikiSource = async function copyWikiSource(kind) {
    const rec = wikiState.currentRecord;
    if (!rec) return;
    const text = kind === "json" ? JSON.stringify(rec.page, null, 2) : (rec.markdown || "");
    try {
      await navigator.clipboard.writeText(text);
      setWikiStatus("Copied " + kind.toUpperCase() + " to clipboard.");
    } catch {
      setWikiStatus("Clipboard unavailable.", true);
    }
  };

})();
