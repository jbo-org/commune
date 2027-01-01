/* Non-blocking boot loader for Commune's client-side WASM JBO core (W-08 / W-23).
 * Loads web/jbo_vm.wasm (with SHA-256 SRI) and web/commune_web.jbvm (all 17 JBO modules).
 * Zero eval; reports any failure through the jbo:error custom event.
 */
(function () {
  "use strict";

  async function bootCommuneWasm() {
    if (typeof window.createJboBrowserHost !== "function") return;
    const host = window.createJboBrowserHost({
      onOutput: (line) => console.log("[jbo-wasm]", line),
      onError: (err) => console.warn("[jbo-wasm error]", err),
    });
    try {
      const sriResp = await fetch("jbo_vm.wasm.sri", { cache: "no-store" });
      const sri = sriResp.ok ? (await sriResp.text()).trim() : "";
      const ex = await host.loadWasm("jbo_vm.wasm", sri || undefined);
      if (ex._initialize) ex._initialize();
      const imgResp = await fetch("commune_web.jbvm", { cache: "no-store" });
      if (!imgResp.ok) throw new Error("Failed to fetch commune_web.jbvm: " + imgResp.status);
      const img = new Uint8Array(await imgResp.arrayBuffer());
      const ptr = ex.jbo_wasm_alloc(img.length);
      new Uint8Array(ex.memory.buffer, ptr, img.length).set(img);
      const lrc = ex.jbo_wasm_load_image(ptr, img.length);
      ex.jbo_wasm_free(ptr);
      if (lrc !== 0) throw new Error("jbo_wasm_load_image failed: " + lrc);
      const rrc = ex.jbo_wasm_run();
      if (rrc !== 0) throw new Error("jbo_wasm_run failed: " + rrc);
      window.__communeWasm = { ready: true, host, exports: ex, imageBytes: img.length };
    } catch (err) {
      host.reportError(err);
      window.__communeWasm = { ready: false, error: err && err.message ? err.message : String(err) };
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootCommuneWasm, { once: true });
  } else {
    bootCommuneWasm();
  }
})();
