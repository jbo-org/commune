import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createJboBrowserHost } = require("../web/jbo_browser_host.js");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const jboBin = process.env.JBO_BIN || path.resolve(root, "../compiler/build/jbo");
const wasmBytes = fs.readFileSync(path.join(root, "web/jbo_vm.wasm"));

const harness = `
# --- W-15 Chat ---
d1 = ffi_alloc(8).
ffi_write_u8(d1, 0, 68).
ffi_write_u8(d1, 1, 111).
ffi_write_u8(d1, 2, 110).
ffi_write_u8(d1, 3, 101).
cusku vchat_is_bare_done(d1, 4).
th = ffi_alloc(12).
# "x</think>ok"
ffi_write_u8(th, 0, 120).
ffi_write_u8(th, 1, 60).
ffi_write_u8(th, 2, 47).
ffi_write_u8(th, 3, 116).
ffi_write_u8(th, 4, 104).
ffi_write_u8(th, 5, 105).
ffi_write_u8(th, 6, 110).
ffi_write_u8(th, 7, 107).
ffi_write_u8(th, 8, 62).
ffi_write_u8(th, 9, 111).
ffi_write_u8(th, 10, 107).
cusku vchat_find_think_end(th, 11).
cusku vchat_should_animate_bubble(1).
cusku vchat_should_animate_bubble(0).

# --- W-16 Tickets ---
tid_ok = ffi_alloc(8).
ffi_write_u8(tid_ok, 0, 97).
ffi_write_u8(tid_ok, 1, 46).
ffi_write_u8(tid_ok, 2, 109).
ffi_write_u8(tid_ok, 3, 100).
cusku vtickets_is_safe_id(tid_ok, 4).
tid_bad = ffi_alloc(8).
ffi_write_u8(tid_bad, 0, 97).
ffi_write_u8(tid_bad, 1, 47).
ffi_write_u8(tid_bad, 2, 98).
cusku vtickets_is_safe_id(tid_bad, 3).
cusku vtickets_is_open_or_active(1).
cusku vtickets_is_open_or_active(3).
cusku vtickets_is_valid_priority(2).

# --- W-21 Files ---
p_ok = ffi_alloc(16).
# "content/a.md"
ffi_write_u8(p_ok, 0, 99).
ffi_write_u8(p_ok, 1, 111).
ffi_write_u8(p_ok, 2, 110).
ffi_write_u8(p_ok, 3, 116).
ffi_write_u8(p_ok, 4, 101).
ffi_write_u8(p_ok, 5, 110).
ffi_write_u8(p_ok, 6, 116).
ffi_write_u8(p_ok, 7, 47).
ffi_write_u8(p_ok, 8, 97).
ffi_write_u8(p_ok, 9, 46).
ffi_write_u8(p_ok, 10, 109).
ffi_write_u8(p_ok, 11, 100).
cusku vfiles_is_safe_rel_path(p_ok, 12).
cusku vfiles_is_content_path(p_ok, 12).
p_bad = ffi_alloc(8).
ffi_write_u8(p_bad, 0, 46).
ffi_write_u8(p_bad, 1, 46).
ffi_write_u8(p_bad, 2, 47).
ffi_write_u8(p_bad, 3, 120).
cusku vfiles_is_safe_rel_path(p_bad, 4).
cusku vfiles_is_dirty(0, 99, 11).
cusku vfiles_is_dirty(1, 99, 11).
cusku vfiles_is_branch_conflict(409).
cusku vfiles_prefer_git_rev(7).
`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "commune-views-"));
const srcPath = path.join(tmpDir, "test.jbo");
const jbvmPath = path.join(tmpDir, "test.jbvm");
const combined = [
  fs.readFileSync(path.join(root, "packages/web/dom.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/wiki_reactive.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/view_chat.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/view_tickets.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/view_files.jbo"), "utf8"),
  harness,
].join("\n");
fs.writeFileSync(srcPath, combined);

execFileSync(jboBin, ["--jbvm", jbvmPath, srcPath], { stdio: "inherit" });
const img = fs.readFileSync(jbvmPath);
fs.rmSync(tmpDir, { recursive: true, force: true });

const out = [];
const host = createJboBrowserHost({ onOutput: (s) => out.push(s) });
const ex = await host.loadWasm("data:application/wasm;base64," + wasmBytes.toString("base64"));
if (ex._initialize) ex._initialize();
const ptr = ex.jbo_wasm_alloc(img.length);
new Uint8Array(ex.memory.buffer, ptr, img.length).set(img);
assert.equal(ex.jbo_wasm_load_image(ptr, img.length), 0);
ex.jbo_wasm_free(ptr);
assert.equal(ex.jbo_wasm_run(), 0);

assert.deepEqual(out, [
  // W-15: bare_done=1, think_end=1, animate(1)=1, animate(0)=0
  "1", "1", "1", "0",
  // W-16: safe_id=1, unsafe_id=0, active(1)=1, active(3)=0, prio(2)=1
  "1", "0", "1", "0", "1",
  // W-21: safe=1, is_content=1, bad=0, dirty(auto)=0, dirty(user)=1, conflict=1, prefer_git_rev=1
  "1", "1", "0", "0", "1", "1", "1",
]);
console.log("ALL W-15, W-16, W-21 WASM VIEW TESTS PASSED! (" + out.length + " assertions inside jbo_vm.wasm)");
