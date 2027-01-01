import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createJboBrowserHost } = require("../web/jbo_browser_host.js");

const wasmBytes = fs.readFileSync(new URL("../web/jbo_vm.wasm", import.meta.url));
const sriExpected = fs.readFileSync(new URL("../web/jbo_vm.wasm.sri", import.meta.url), "utf8").trim();
const jbvmBytes = fs.readFileSync(new URL("../web/commune_web.jbvm", import.meta.url));

// 1. Verify SHA-256 SRI integrity matches web/jbo_vm.wasm
const digest = crypto.createHash("sha256").update(wasmBytes).digest("base64");
assert.equal("sha256-" + digest, sriExpected, "SRI mismatch for web/jbo_vm.wasm");
console.log("PASS: web/jbo_vm.wasm SRI verified");

// 2. Verify web/commune_web.jbvm loads and executes cleanly in jbo_vm.wasm
const host1 = createJboBrowserHost();
const ex1 = await host1.loadWasm("data:application/wasm;base64," + wasmBytes.toString("base64"));
if (ex1._initialize) ex1._initialize();
const p1 = ex1.jbo_wasm_alloc(jbvmBytes.length);
new Uint8Array(ex1.memory.buffer, p1, jbvmBytes.length).set(jbvmBytes);
assert.equal(ex1.jbo_wasm_load_image(p1, jbvmBytes.length), 0, "load_image failed for commune_web.jbvm");
ex1.jbo_wasm_free(p1);
assert.equal(ex1.jbo_wasm_run(), 0, "jbo_wasm_run failed for commune_web.jbvm");
console.log("PASS: web/commune_web.jbvm (all 17 JBO modules) executed in jbo_vm.wasm");

// 2b. Verify extracted stylesheet exists and includes mobile A16 rules
const cssText = fs.readFileSync(new URL("../web/commune.css", import.meta.url), "utf8");
assert.equal(cssText.includes("@media (max-width: 640px)"), true, "missing mobile A16 @media rule");
assert.equal(cssText.includes(".wiki-columns"), true, "missing .wiki-columns rule");
console.log("PASS: web/commune.css verified (incl. mobile A16 rules)");

// 3. Verify browser host FFI call + async event callback re-entry
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; }
function u64(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n), 0); return b; }
function str(s) { const sb = Buffer.from(s, "utf8"); return Buffer.concat([u32(sb.length), sb]); }
const testImg = Buffer.concat([
  Buffer.from("JBVM"), u32(1), u32(0), u32(0),
  u32(4),
    Buffer.from([12]), str("FFI ok"),
    Buffer.from([3]), u64(6),
    Buffer.from([12]), str("Event ok"),
    Buffer.from([3]), u64(8),
  u32(1), str("browser"), str(""),
  u32(1), str("jbo_log"), str("browser"), str("jbo_log"), u32(0), u32(2), u32(12), u32(3),
  u32(2),
    u32(0), u32(0), u32(4), Buffer.from([0]), u32(0), Buffer.from([0]), u32(1), Buffer.from([29]), u32(0), Buffer.from([32]), u32(0),
    u32(0), u32(0), u32(4), Buffer.from([0]), u32(2), Buffer.from([0]), u32(3), Buffer.from([29]), u32(0), Buffer.from([32]), u32(0),
]);
const out = [];
const host2 = createJboBrowserHost({ onOutput: s => out.push(s) });
const ex2 = await host2.loadWasm("data:application/wasm;base64," + wasmBytes.toString("base64"));
if (ex2._initialize) ex2._initialize();
const p2 = ex2.jbo_wasm_alloc(testImg.length);
new Uint8Array(ex2.memory.buffer, p2, testImg.length).set(testImg);
assert.equal(ex2.jbo_wasm_load_image(p2, testImg.length), 0);
ex2.jbo_wasm_free(p2);
ex2.jbo_wasm_set_handlers(1, -1, 1);
assert.equal(ex2.jbo_wasm_run(), 0);
assert.equal(ex2.jbo_on_event(0, 0), 0);
assert.deepEqual(out, ["FFI ok", "Event ok"]);
console.log("PASS: VM_FFI_CALL jbo_log + jbo_on_event re-entry verified");

console.log("\nALL WASM RUNTIME TESTS PASSED!");
