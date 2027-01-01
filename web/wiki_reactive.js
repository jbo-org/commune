/* Reactive cross-resource reference & expression engine for Commune Wiki (Tickets 2–8).
 * Works both in the browser (window.WikiReactive) and in Node (module.exports).
 *
 * Canonical address format:
 *   <namespace>:<slug>#<field.path>
 * Shorthands:
 *   <field.path>                  -> wiki:<currentSlug>#<field.path>
 *   <slug>#<field.path>           -> wiki:<slug>#<field.path>
 *   <alias>#<field.path>          -> resolved via page.namespaces / page.data._namespaces
 *   <ns>:[expr]#[expr]            -> [expr] segments evaluated through the same expression engine
 * Built-in namespaces: "wiki", "self", "local" (all resolve to canonical "wiki:<slug>").
 */
(function (globalScope) {
  "use strict";

  const BUILTIN_NAMESPACES = new Set(["wiki", "self", "local"]);

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getNamespacesForPage(page) {
    const out = {};
    if (page && isPlainObject(page.namespaces)) {
      Object.assign(out, page.namespaces);
    }
    if (page && isPlainObject(page.data) && isPlainObject(page.data._namespaces)) {
      Object.assign(out, page.data._namespaces);
    }
    return out;
  }

  function readNestedField(dataObj, fieldPath) {
    if (!isPlainObject(dataObj) && !Array.isArray(dataObj)) {
      return { ok: false, kind: "field", error: 'missing field "' + fieldPath + '"' };
    }
    const parts = String(fieldPath || "").split(".").filter(Boolean);
    if (parts.length === 0) {
      return { ok: false, kind: "field", error: 'empty field path' };
    }
    let cur = dataObj;
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (cur === null || cur === undefined || typeof cur !== "object") {
        return { ok: false, kind: "field", error: 'missing field "' + fieldPath + '"' };
      }
      if (Array.isArray(cur)) {
        if (!/^\d+$/.test(seg)) {
          return { ok: false, kind: "field", error: 'missing field "' + fieldPath + '"' };
        }
        const idx = Number(seg);
        if (idx < 0 || idx >= cur.length) {
          return { ok: false, kind: "field", error: 'missing field "' + fieldPath + '"' };
        }
        cur = cur[idx];
      } else {
        if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
          return { ok: false, kind: "field", error: 'missing field "' + fieldPath + '"' };
        }
        cur = cur[seg];
      }
    }
    return { ok: true, value: cur };
  }

  function parseCanonicalAddress(raw, currentSlug, namespaces) {
    const s = String(raw || "").trim();
    if (!s) {
      return { ok: false, kind: "expression", error: "empty reference" };
    }
    const hashIdx = s.indexOf("#");
    if (hashIdx < 0) {
      // Same-resource field path.
      return {
        ok: true,
        namespace: "wiki",
        resource: currentSlug,
        field: s,
        canonical: "wiki:" + currentSlug + "#" + s,
        canonicalRoot: "wiki:" + currentSlug,
        isCrossResource: false,
      };
    }
    const left = s.slice(0, hashIdx).trim();
    const field = s.slice(hashIdx + 1).trim();
    if (!left) {
      return {
        ok: true,
        namespace: "wiki",
        resource: currentSlug,
        field,
        canonical: "wiki:" + currentSlug + "#" + field,
        canonicalRoot: "wiki:" + currentSlug,
        isCrossResource: false,
      };
    }
    if (!field) {
      return { ok: false, kind: "field", error: 'missing field path in "' + s + '"' };
    }
    const colonIdx = left.indexOf(":");
    if (colonIdx >= 0) {
      const ns = left.slice(0, colonIdx).trim().toLowerCase();
      const res = left.slice(colonIdx + 1).trim().toLowerCase();
      if (!BUILTIN_NAMESPACES.has(ns)) {
        // Check declared alias map.
        const nsMap = namespaces || {};
        if (Object.prototype.hasOwnProperty.call(nsMap, ns)) {
          const target = String(nsMap[ns] || "").trim();
          const tColon = target.indexOf(":");
          const tNs = tColon >= 0 ? target.slice(0, tColon).toLowerCase() : "wiki";
          const tRes = (tColon >= 0 ? target.slice(tColon + 1) : target).toLowerCase();
          if (!BUILTIN_NAMESPACES.has(tNs)) {
            return { ok: false, kind: "namespace", error: 'unknown namespace "' + tNs + '"' };
          }
          const combined = res ? tRes + "/" + res : tRes;
          return {
            ok: true,
            namespace: "wiki",
            resource: combined,
            field,
            canonical: "wiki:" + combined + "#" + field,
            canonicalRoot: "wiki:" + combined,
            isCrossResource: combined !== currentSlug,
          };
        }
        return { ok: false, kind: "namespace", error: 'unknown namespace "' + ns + '"' };
      }
      if (!res) {
        return { ok: false, kind: "resource", error: 'missing resource id in "' + s + '"' };
      }
      return {
        ok: true,
        namespace: "wiki",
        resource: res,
        field,
        canonical: "wiki:" + res + "#" + field,
        canonicalRoot: "wiki:" + res,
        isCrossResource: res !== currentSlug,
      };
    }
    // No colon: check if `left` is a declared namespace alias pointing to a resource root.
    const nsMap = namespaces || {};
    const lowerLeft = left.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(nsMap, lowerLeft)) {
      const target = String(nsMap[lowerLeft] || "").trim();
      const tColon = target.indexOf(":");
      const tNs = tColon >= 0 ? target.slice(0, tColon).toLowerCase() : "wiki";
      const tRes = (tColon >= 0 ? target.slice(tColon + 1) : target).toLowerCase();
      if (!BUILTIN_NAMESPACES.has(tNs) || !tRes) {
        return { ok: false, kind: "namespace", error: 'unknown namespace "' + lowerLeft + '"' };
      }
      return {
        ok: true,
        namespace: "wiki",
        resource: tRes,
        field,
        canonical: "wiki:" + tRes + "#" + field,
        canonicalRoot: "wiki:" + tRes,
        isCrossResource: tRes !== currentSlug,
      };
    }
    return {
      ok: true,
      namespace: "wiki",
      resource: lowerLeft,
      field,
      canonical: "wiki:" + lowerLeft + "#" + field,
      canonicalRoot: "wiki:" + lowerLeft,
      isCrossResource: lowerLeft !== currentSlug,
    };
  }

  function resolveDynamicSegments(rawRef, evalFn, ctx) {
    let out = "";
    let i = 0;
    while (i < rawRef.length) {
      if (rawRef[i] === "[") {
        let depth = 1;
        let j = i + 1;
        while (j < rawRef.length && depth > 0) {
          if (rawRef[j] === "[") depth++;
          else if (rawRef[j] === "]") depth--;
          j++;
        }
        if (depth !== 0) {
          return { ok: false, kind: "expression", error: 'unclosed "[" in reference "' + rawRef + '"' };
        }
        const innerExpr = rawRef.slice(i + 1, j - 1).trim();
        if (!innerExpr) {
          return { ok: false, kind: "expression", error: 'empty target expression in "' + rawRef + '"' };
        }
        const targetCtx = Object.assign({}, ctx, { depBucket: "target" });
        const innerRes = evalFn(innerExpr, targetCtx);
        if (!innerRes.ok) {
          return innerRes;
        }
        if (innerRes.value === null || innerRes.value === undefined || innerRes.value === "") {
          return { ok: false, kind: "expression", error: 'target expression "' + innerExpr + '" resolved to empty' };
        }
        out += String(innerRes.value);
        i = j;
      } else {
        out += rawRef[i];
        i++;
      }
    }
    return { ok: true, resolved: out };
  }

  function tokenizeExpr(expr) {
    const tokens = [];
    let i = 0;
    const n = expr.length;
    while (i < n) {
      const ch = expr[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === "(" || ch === ")" || ch === "," || ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
        tokens.push({ type: "op", value: ch });
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        let str = "";
        while (j < n && expr[j] !== quote) {
          if (expr[j] === "\\" && j + 1 < n) {
            str += expr[j + 1];
            j += 2;
          } else {
            str += expr[j];
            j++;
          }
        }
        if (j >= n) {
          return { ok: false, kind: "expression", error: "unterminated string literal" };
        }
        tokens.push({ type: "str", value: str });
        i = j + 1;
        continue;
      }
      if (/\d/.test(ch) || (ch === "." && i + 1 < n && /\d/.test(expr[i + 1]))) {
        let j = i;
        while (j < n && /[\d.]/.test(expr[j])) j++;
        const raw = expr.slice(i, j);
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          return { ok: false, kind: "expression", error: 'invalid number "' + raw + '"' };
        }
        tokens.push({ type: "num", value: num });
        i = j;
        continue;
      }
      // Reference or function identifier (may include :, #, ., _, [, ], -, /).
      let j = i;
      let bracketDepth = 0;
      while (j < n) {
        const c = expr[j];
        if (c === "[") {
          bracketDepth++;
          j++;
          continue;
        }
        if (c === "]") {
          if (bracketDepth > 0) {
            bracketDepth--;
            j++;
            continue;
          }
          break;
        }
        if (bracketDepth > 0) {
          j++;
          continue;
        }
        if (/\s/.test(c) || c === "(" || c === ")" || c === "," || c === "+" || c === "*" || c === "/" || c === "%") {
          break;
        }
        // Allow '-' inside slugs/identifiers (like getting-started#app.name),
        // unless surrounded by spaces (handled by \s check above).
        if (c === "-") {
          const prev = j > i ? expr[j - 1] : "";
          const next = j + 1 < n ? expr[j + 1] : "";
          if (/\s/.test(prev) || /\s/.test(next)) break;
        }
        j++;
      }
      const word = expr.slice(i, j);
      if (!word) {
        return { ok: false, kind: "expression", error: 'unexpected token at "' + expr.slice(i) + '"' };
      }
      tokens.push({ type: "ref", value: word });
      i = j;
    }
    return { ok: true, tokens };
  }

  function createStore() {
    const pages = new Map();       // slug -> page object
    const exprDeps = new Map();    // exprId -> { target: Set, value: Set, all: Set }
    const reverseIdx = new Map();  // canonical depKey -> Set<exprId>
    const exprSpecs = new Map();   // exprId -> { ownerSlug, expr, lastResult }

    function clearExprDeps(exprId) {
      const prev = exprDeps.get(exprId);
      if (!prev) return;
      for (const key of prev.all) {
        const set = reverseIdx.get(key);
        if (set) {
          set.delete(exprId);
          if (set.size === 0) reverseIdx.delete(key);
        }
      }
      exprDeps.delete(exprId);
    }

    function recordDeps(exprId, targetSet, valueSet) {
      clearExprDeps(exprId);
      const all = new Set([...targetSet, ...valueSet]);
      exprDeps.set(exprId, { target: targetSet, value: valueSet, all });
      for (const key of all) {
        if (!reverseIdx.has(key)) reverseIdx.set(key, new Set());
        reverseIdx.get(key).add(exprId);
      }
    }

    function resolveRefValue(rawRef, ctx) {
      const ownerPage = pages.get(ctx.ownerSlug);
      const nsMap = getNamespacesForPage(ownerPage);

      let refStr = rawRef;
      if (refStr.includes("[")) {
        const dyn = resolveDynamicSegments(refStr, evalExprInternal, ctx);
        if (!dyn.ok) return dyn;
        refStr = dyn.resolved;
      }

      const parsed = parseCanonicalAddress(refStr, ctx.ownerSlug, nsMap);
      if (!parsed.ok) return parsed;

      const bucket = ctx.depBucket === "target" ? ctx.targetDeps : ctx.valueDeps;
      bucket.add(parsed.canonical);

      if (ctx.visiting.has(parsed.canonical)) {
        return { ok: false, kind: "cycle", error: 'dependency cycle at "' + parsed.canonical + '"' };
      }

      const targetPage = pages.get(parsed.resource);
      if (!targetPage) {
        return { ok: false, kind: "resource", error: 'missing resource "' + parsed.canonicalRoot + '"' };
      }
      const fieldRes = readNestedField(targetPage.data, parsed.field);
      if (!fieldRes.ok) {
        return { ok: false, kind: "field", error: 'missing field "' + parsed.field + '" on "' + parsed.canonicalRoot + '"' };
      }

      const val = fieldRes.value;
      // If the stored value itself is a single {{...}} expression, evaluate it reactively with cycle detection.
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (trimmed.startsWith("{{") && trimmed.endsWith("}}") && trimmed.indexOf("}}", 2) === trimmed.length - 2) {
          ctx.visiting.add(parsed.canonical);
          const nestedCtx = Object.assign({}, ctx, { ownerSlug: parsed.resource });
          const nestedRes = evalExprInternal(trimmed.slice(2, -2).trim(), nestedCtx);
          ctx.visiting.delete(parsed.canonical);
          return nestedRes;
        }
      }
      return { ok: true, value: val, canonical: parsed.canonical };
    }

    function evalExprInternal(expr, ctx) {
      const trimmed = String(expr || "").trim();
      if (!trimmed) {
        return { ok: false, kind: "expression", error: "empty expression" };
      }
      const tokRes = tokenizeExpr(trimmed);
      if (!tokRes.ok) return tokRes;
      const tokens = tokRes.tokens;
      let pos = 0;

      function peek() { return tokens[pos] || null; }
      function next() { return tokens[pos++] || null; }

      function parseAddSub() {
        let left = parseMulDiv();
        if (!left.ok) return left;
        while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
          const op = next().value;
          const right = parseMulDiv();
          if (!right.ok) return right;
          if (op === "+") {
            if (typeof left.value === "string" || typeof right.value === "string") {
              left = { ok: true, value: String(left.value) + String(right.value) };
            } else {
              left = { ok: true, value: Number(left.value) + Number(right.value) };
            }
          } else {
            left = { ok: true, value: Number(left.value) - Number(right.value) };
          }
        }
        return left;
      }

      function parseMulDiv() {
        let left = parseUnary();
        if (!left.ok) return left;
        while (peek() && peek().type === "op" && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
          const op = next().value;
          const right = parseUnary();
          if (!right.ok) return right;
          const a = Number(left.value);
          const b = Number(right.value);
          if ((op === "/" || op === "%") && b === 0) {
            return { ok: false, kind: "expression", error: "division by zero" };
          }
          if (op === "*") left = { ok: true, value: a * b };
          else if (op === "/") left = { ok: true, value: a / b };
          else left = { ok: true, value: a % b };
        }
        return left;
      }

      function parseUnary() {
        if (peek() && peek().type === "op" && peek().value === "-") {
          next();
          const v = parseUnary();
          if (!v.ok) return v;
          return { ok: true, value: -Number(v.value) };
        }
        if (peek() && peek().type === "op" && peek().value === "+") {
          next();
          return parseUnary();
        }
        return parsePrimary();
      }

      function parsePrimary() {
        const t = peek();
        if (!t) return { ok: false, kind: "expression", error: 'unexpected end of expression "' + trimmed + '"' };
        if (t.type === "num" || t.type === "str") {
          next();
          return { ok: true, value: t.value };
        }
        if (t.type === "op" && t.value === "(") {
          next();
          const inner = parseAddSub();
          if (!inner.ok) return inner;
          if (!peek() || peek().type !== "op" || peek().value !== ")") {
            return { ok: false, kind: "expression", error: 'missing closing ")"' };
          }
          next();
          return inner;
        }
        if (t.type === "ref") {
          next();
          if (t.value === "true") return { ok: true, value: true };
          if (t.value === "false") return { ok: true, value: false };
          // Function call: round(x, d), upper(s), lower(s), concat(...)
          if (peek() && peek().type === "op" && peek().value === "(") {
            next();
            const args = [];
            if (!(peek() && peek().type === "op" && peek().value === ")")) {
              while (true) {
                const arg = parseAddSub();
                if (!arg.ok) return arg;
                args.push(arg.value);
                if (peek() && peek().type === "op" && peek().value === ",") {
                  next();
                  continue;
                }
                break;
              }
            }
            if (!peek() || peek().type !== "op" || peek().value !== ")") {
              return { ok: false, kind: "expression", error: 'missing ")" in call to ' + t.value };
            }
            next();
            const fn = t.value.toLowerCase();
            if (fn === "round") {
              const x = Number(args[0] ?? 0);
              const d = Number(args[1] ?? 0);
              const p = Math.pow(10, d);
              return { ok: true, value: Math.round(x * p) / p };
            }
            if (fn === "upper") return { ok: true, value: String(args[0] ?? "").toUpperCase() };
            if (fn === "lower") return { ok: true, value: String(args[0] ?? "").toLowerCase() };
            if (fn === "concat") return { ok: true, value: args.map(a => String(a ?? "")).join("") };
            return { ok: false, kind: "expression", error: 'unknown function "' + t.value + '"' };
          }
          return resolveRefValue(t.value, ctx);
        }
        return { ok: false, kind: "expression", error: 'unexpected token "' + t.value + '"' };
      }

      const result = parseAddSub();
      if (!result.ok) return result;
      if (pos < tokens.length) {
        return { ok: false, kind: "expression", error: 'unexpected token "' + tokens[pos].value + '"' };
      }
      return result;
    }

    function evaluate(ownerSlug, expr, exprId) {
      const ctx = {
        ownerSlug,
        targetDeps: new Set(),
        valueDeps: new Set(),
        visiting: new Set(),
        depBucket: "value",
      };
      const res = evalExprInternal(expr, ctx);
      const deps = {
        target: Array.from(ctx.targetDeps),
        value: Array.from(ctx.valueDeps),
        all: Array.from(new Set([...ctx.targetDeps, ...ctx.valueDeps])),
      };
      if (exprId) {
        recordDeps(exprId, ctx.targetDeps, ctx.valueDeps);
        exprSpecs.set(exprId, { ownerSlug, expr, lastResult: Object.assign({}, res, { deps }) });
      }
      return Object.assign({}, res, { deps });
    }

    function setPage(slug, pageObj) {
      pages.set(slug, pageObj);
    }

    function setPages(pageMap) {
      pages.clear();
      if (pageMap instanceof Map) {
        for (const [k, v] of pageMap.entries()) pages.set(k, v);
      } else if (isPlainObject(pageMap)) {
        for (const [k, v] of Object.entries(pageMap)) pages.set(k, v);
      }
    }

    function deletePage(slug) {
      pages.delete(slug);
    }

    function getDependents(canonicalKey) {
      const set = reverseIdx.get(canonicalKey);
      return set ? Array.from(set) : [];
    }

    function notifyChange(slug, fieldPath) {
      const prefix = fieldPath ? "wiki:" + slug + "#" + fieldPath : "wiki:" + slug + "#";
      const affected = new Set();
      for (const [depKey, exprSet] of reverseIdx.entries()) {
        if (depKey === prefix || (fieldPath && depKey.startsWith(prefix + ".")) || (!fieldPath && depKey.startsWith(prefix))) {
          for (const eid of exprSet) affected.add(eid);
        }
      }
      const updates = [];
      for (const eid of affected) {
        const spec = exprSpecs.get(eid);
        if (!spec) continue;
        const next = evaluate(spec.ownerSlug, spec.expr, eid);
        updates.push({ exprId: eid, ownerSlug: spec.ownerSlug, expr: spec.expr, result: next });
      }
      return updates;
    }

    function expandTemplate(ownerSlug, src, opts) {
      const s = String(src == null ? "" : src);
      const diagnostics = [];
      const allDeps = new Set();
      let textOut = "";
      let htmlOut = "";
      let i = 0;
      let exprNum = 0;
      const prefix = (opts && opts.exprIdPrefix) || ownerSlug + ":";
      while (i < s.length) {
        const c = s[i];
        // Escape rules: \\{{ -> \ + expanded {{, \{{ -> literal {{, \}} -> literal }}
        if (c === "\\" && i + 2 < s.length) {
          const n1 = s[i + 1];
          const n2 = s[i + 2];
          if (n1 === "\\" && i + 3 < s.length && ((n2 === "{" && s[i + 3] === "{") || (n2 === "}" && s[i + 3] === "}"))) {
            textOut += "\\";
            htmlOut += "\\";
            i += 2;
            continue;
          }
          if ((n1 === "{" && n2 === "{") || (n1 === "}" && n2 === "}")) {
            const lit = n1 + n2;
            textOut += lit;
            htmlOut += escapeHtml(lit);
            i += 3;
            continue;
          }
        }
        if (c === "{" && i + 3 < s.length && s[i + 1] === "{") {
          const close = s.indexOf("}}", i + 2);
          if (close > i + 2) {
            const expr = s.slice(i + 2, close).trim();
            const eid = (opts && opts.track) ? prefix + (++exprNum) : null;
            const res = evaluate(ownerSlug, expr, eid);
            for (const d of res.deps.all) allDeps.add(d);
            if (res.ok) {
              const strVal = String(res.value);
              textOut += strVal;
              htmlOut += '<span class="wiki-var-valid" title="' + escapeHtml(expr + " → " + strVal) + '">' + escapeHtml(strVal) + "</span>";
            } else {
              const marker = "[ERR: " + res.error + "]";
              textOut += marker;
              htmlOut += '<span class="wiki-var-err" title="' + escapeHtml(res.error) + '">' + escapeHtml(marker) + "</span>";
              diagnostics.push({ expr, kind: res.kind, error: res.error });
            }
            i = close + 2;
            continue;
          }
        }
        textOut += c;
        htmlOut += escapeHtml(c);
        i++;
      }
      return { text: textOut, html: htmlOut, diagnostics, deps: Array.from(allDeps) };
    }

    return {
      setPage,
      setPages,
      deletePage,
      evaluate,
      getDependents,
      notifyChange,
      expandTemplate,
      getDeps(exprId) {
        const d = exprDeps.get(exprId);
        return d ? { target: Array.from(d.target), value: Array.from(d.value), all: Array.from(d.all) } : null;
      },
      _pages: pages,
    };
  }

  const api = {
    BUILTIN_NAMESPACES,
    parseCanonicalAddress,
    readNestedField,
    createStore,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.WikiReactive = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
