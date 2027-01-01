/* Zero-eval browser host trampoline for jbo_vm.wasm (W-06 / W-07 / W-08).
 * Implements DOM handles, event listeners, fetch, localStorage, hash routing, timers, and jbo:error.
 */
(function (globalScope) {
  "use strict";

  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();

  function createJboBrowserHost(options = {}) {
    let memory = null;
    let exports = null;
    let nextHandle = 1;
    const nodes = new Map();
    const events = new Map();
    const listeners = new Map();
    const timers = new Map();
    const abortControllers = new Map();

    function readStr(ptr, len) {
      if (!memory || ptr <= 0 || len <= 0) return "";
      return decoder.decode(new Uint8Array(memory.buffer, ptr, len));
    }

    function writeStr(ptr, maxLen, str) {
      if (!memory || ptr <= 0 || maxLen <= 0) return 0;
      const bytes = encoder.encode(String(str == null ? "" : str));
      const n = Math.min(bytes.length, maxLen);
      new Uint8Array(memory.buffer, ptr, n).set(bytes.subarray(0, n));
      return n;
    }

    function regNode(el) {
      if (!el) return 0;
      const h = nextHandle++;
      nodes.set(h, el);
      return h;
    }

    function reportError(err) {
      const msg = err && err.message ? err.message : String(err);
      if (options.onError) options.onError(msg);
      if (typeof window !== "undefined" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent("jbo:error", { detail: { error: msg } }));
      }
    }

    const imports = {
      wasi_snapshot_preview1: {
        fd_write(fd, iovs, iovsLen, nwritten) {
          if (!memory) return 0;
          const dv = new DataView(memory.buffer);
          let total = 0;
          let out = "";
          for (let i = 0; i < iovsLen; i++) {
            const ptr = dv.getUint32(iovs + i * 8, true);
            const len = dv.getUint32(iovs + i * 8 + 4, true);
            out += readStr(ptr, len);
            total += len;
          }
          if (nwritten) dv.setUint32(nwritten, total, true);
          if (out && (fd === 1 || fd === 2)) {
            if (options.onOutput) options.onOutput(out.replace(/\n$/, ""));
            else console.log(out.replace(/\n$/, ""));
          }
          return 0;
        },
        fd_read() { return 0; },
        fd_close() { return 0; },
        fd_seek() { return 0; },
      },
      env: {
        __syscall_readlinkat() { return -1; },
        jbo_host_log(ptr, len) {
          const line = readStr(ptr, len);
          if (options.onOutput) options.onOutput(line);
          else console.log(line);
        },
        jbo_dom_create(tagPtr, tagLen) {
          return regNode(document.createElement(readStr(tagPtr, tagLen)));
        },
        jbo_dom_text(tPtr, tLen) {
          return regNode(document.createTextNode(readStr(tPtr, tLen)));
        },
        jbo_dom_query(sPtr, sLen) {
          return regNode(document.querySelector(readStr(sPtr, sLen)));
        },
        jbo_dom_set_attr(h, kPtr, kLen, vPtr, vLen) {
          const el = nodes.get(h);
          if (el) el.setAttribute(readStr(kPtr, kLen), readStr(vPtr, vLen));
        },
        jbo_dom_remove_attr(h, kPtr, kLen) {
          const el = nodes.get(h);
          if (el) el.removeAttribute(readStr(kPtr, kLen));
        },
        jbo_dom_set_text(h, vPtr, vLen) {
          const el = nodes.get(h);
          if (el) el.textContent = readStr(vPtr, vLen);
        },
        jbo_dom_set_html(h, vPtr, vLen) {
          const el = nodes.get(h);
          if (el) el.innerHTML = readStr(vPtr, vLen);
        },
        jbo_dom_class_toggle(h, cPtr, cLen, on) {
          const el = nodes.get(h);
          if (el && el.classList) el.classList.toggle(readStr(cPtr, cLen), Boolean(on));
        },
        jbo_dom_append(parentH, childH) {
          const p = nodes.get(parentH);
          const c = nodes.get(childH);
          if (p && c) p.appendChild(c);
        },
        jbo_dom_remove(h) {
          const el = nodes.get(h);
          if (el && el.remove) el.remove();
        },
        jbo_dom_release(h) {
          nodes.delete(h);
        },
        jbo_dom_focus(h) {
          const el = nodes.get(h);
          if (el && el.focus) el.focus();
        },
        jbo_dom_scroll_into_view(h) {
          const el = nodes.get(h);
          if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
        },
        jbo_ev_listen(h, evPtr, evLen, cbId) {
          const el = nodes.get(h);
          if (!el) return 0;
          const evName = readStr(evPtr, evLen);
          const lid = nextHandle++;
          const handler = (ev) => {
            const eh = nextHandle++;
            events.set(eh, ev);
            try {
              if (exports && exports.jbo_on_event) exports.jbo_on_event(cbId, eh);
            } catch (err) {
              reportError(err);
            } finally {
              events.delete(eh);
            }
          };
          el.addEventListener(evName, handler);
          listeners.set(lid, { el, evName, handler });
          return lid;
        },
        jbo_ev_unlisten(lid) {
          const rec = listeners.get(lid);
          if (!rec) return;
          rec.el.removeEventListener(rec.evName, rec.handler);
          listeners.delete(lid);
        },
        jbo_ev_prevent_default(eh) {
          const ev = events.get(eh);
          if (ev) ev.preventDefault();
        },
        jbo_ev_stop_prop(eh) {
          const ev = events.get(eh);
          if (ev) ev.stopPropagation();
        },
        jbo_ev_value(eh, outPtr, outMax) {
          const ev = events.get(eh);
          return writeStr(outPtr, outMax, ev && ev.target ? ev.target.value : "");
        },
        jbo_ev_key(eh, outPtr, outMax) {
          const ev = events.get(eh);
          return writeStr(outPtr, outMax, ev ? ev.key : "");
        },
        jbo_fetch_start(reqId, mPtr, mLen, uPtr, uLen, bPtr, bLen) {
          const method = readStr(mPtr, mLen) || "GET";
          const url = readStr(uPtr, uLen);
          const body = bLen > 0 ? readStr(bPtr, bLen) : undefined;
          const ac = typeof AbortController === "function" ? new AbortController() : null;
          if (ac) abortControllers.set(reqId, ac);
          fetch(url, {
            method,
            headers: body ? { "Content-Type": "application/json" } : undefined,
            body,
            signal: ac ? ac.signal : undefined,
          })
            .then(async (resp) => {
              const text = await resp.text();
              const bytes = encoder.encode(text);
              const ptr = exports.jbo_wasm_alloc(bytes.length + 1);
              new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
              try {
                exports.jbo_on_fetch(reqId, resp.status, ptr, bytes.length);
              } finally {
                exports.jbo_wasm_free(ptr);
              }
            })
            .catch((err) => {
              reportError(err);
              if (exports && exports.jbo_on_fetch) exports.jbo_on_fetch(reqId, 0, 0, 0);
            })
            .finally(() => {
              abortControllers.delete(reqId);
            });
        },
        jbo_storage_get(kPtr, kLen, outPtr, outMax) {
          try {
            const val = localStorage.getItem(readStr(kPtr, kLen));
            return val == null ? -1 : writeStr(outPtr, outMax, val);
          } catch (_) {
            return -1;
          }
        },
        jbo_storage_set(kPtr, kLen, vPtr, vLen) {
          try { localStorage.setItem(readStr(kPtr, kLen), readStr(vPtr, vLen)); } catch (_) {}
        },
        jbo_storage_del(kPtr, kLen) {
          try { localStorage.removeItem(readStr(kPtr, kLen)); } catch (_) {}
        },
        jbo_hash_get(outPtr, outMax) {
          return writeStr(outPtr, outMax, typeof location !== "undefined" ? location.hash : "");
        },
        jbo_hash_set(vPtr, vLen) {
          if (typeof location !== "undefined") location.hash = readStr(vPtr, vLen);
        },
        jbo_now_ms() { return Date.now(); },
        jbo_set_timeout(timerId, ms) {
          const handle = setTimeout(() => {
            timers.delete(timerId);
            try { if (exports && exports.jbo_on_timer) exports.jbo_on_timer(timerId); } catch (e) { reportError(e); }
          }, Math.max(0, ms));
          timers.set(timerId, handle);
        },
        jbo_clear_timer(timerId) {
          const handle = timers.get(timerId);
          if (handle != null) { clearTimeout(handle); timers.delete(timerId); }
        },
        jbo_confirm(mPtr, mLen) {
          return typeof confirm === "function" && confirm(readStr(mPtr, mLen)) ? 1 : 0;
        },
        jbo_alert(mPtr, mLen) {
          if (typeof alert === "function") alert(readStr(mPtr, mLen));
        },
        jbo_log(mPtr, mLen) {
          const line = readStr(mPtr, mLen);
          if (options.onOutput) options.onOutput(line);
          else console.log(line);
        },
      },
    };

    async function loadWasm(wasmUrl, sriIntegrity) {
      const resp = await fetch(wasmUrl, sriIntegrity ? { integrity: sriIntegrity } : undefined);
      if (!resp.ok) throw new Error("Failed to fetch WASM: " + resp.status);
      const bytes = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, imports);
      exports = instance.exports;
      memory = exports.memory;
      return exports;
    }

    function dispose() {
      for (const rec of listeners.values()) rec.el.removeEventListener(rec.evName, rec.handler);
      listeners.clear();
      for (const h of timers.values()) clearTimeout(h);
      timers.clear();
      for (const ac of abortControllers.values()) ac.abort();
      abortControllers.clear();
      nodes.clear();
      events.clear();
    }

    return { imports, loadWasm, dispose, reportError };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createJboBrowserHost };
  }
  if (globalScope) {
    globalScope.createJboBrowserHost = createJboBrowserHost;
  }
})(typeof window !== "undefined" ? window : globalThis);
