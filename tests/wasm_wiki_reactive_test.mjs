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
src1 = ffi_alloc(16).
ffi_write_u8(src1, 0, 115).
ffi_write_u8(src1, 1, 101).
ffi_write_u8(src1, 2, 108).
ffi_write_u8(src1, 3, 102).
ffi_write_u8(src1, 4, 58).
ffi_write_u8(src1, 5, 99).
ffi_write_u8(src1, 6, 102).
ffi_write_u8(src1, 7, 103).
ffi_write_u8(src1, 8, 35).
ffi_write_u8(src1, 9, 114).
ffi_write_u8(src1, 10, 97).
ffi_write_u8(src1, 11, 116).
ffi_write_u8(src1, 12, 101).
ns_o = ffi_alloc(16).
res_o = ffi_alloc(16).
fld_o = ffi_alloc(16).
lens = ffi_alloc(16).
kind1 = wreact_parse_addr(src1, 13, ns_o, 16, res_o, 16, fld_o, 16, lens).
cusku kind1.
cusku wreact_is_builtin_ns(ns_o, ffi_read_i32(lens, 0)).
cusku ffi_read_i32(lens, 4).
cusku ffi_read_i32(lens, 8).

ck = ffi_alloc(32).
ckl = wreact_build_canonical_key(res_o, ffi_read_i32(lens, 4), fld_o, ffi_read_i32(lens, 8), ck, 32).
cusku ckl.

dyn = ffi_alloc(16).
ffi_write_u8(dyn, 0, 91).
ffi_write_u8(dyn, 1, 97).
ffi_write_u8(dyn, 2, 91).
ffi_write_u8(dyn, 3, 98).
ffi_write_u8(dyn, 4, 93).
ffi_write_u8(dyn, 5, 93).
dend = ffi_alloc(8).
dopen = wreact_find_dyn_bracket(dyn, 0, 6, dend).
cusku dopen.
cusku ffi_read_i32(dend, 0).

cusku wreact_find_dyn_bracket(dyn, 0, 4, dend).

g = wreact_dep_init(16).
wreact_dep_add(g, 1, 100, 1).
wreact_dep_add(g, 1, 200, 0).
wreact_dep_add(g, 2, 200, 0).
cusku wreact_dep_count_for_key(g, 200).
cusku wreact_dep_clear_expr(g, 1).
cusku wreact_dep_count_for_key(g, 200).
cusku wreact_dep_count_for_key(g, 100).

v = wreact_visit_init(8).
cusku wreact_visit_push(v, 42).
cusku wreact_visit_has(v, 42).
cusku wreact_visit_push(v, 42).
cusku wreact_visit_pop(v).
cusku wreact_visit_has(v, 42).

tpl = ffi_alloc(16).
ffi_write_u8(tpl, 0, 92).
ffi_write_u8(tpl, 1, 123).
ffi_write_u8(tpl, 2, 123).
ffi_write_u8(tpl, 3, 120).
ffi_write_u8(tpl, 4, 125).
ffi_write_u8(tpl, 5, 125).
ffi_write_u8(tpl, 6, 123).
ffi_write_u8(tpl, 7, 123).
ffi_write_u8(tpl, 8, 121).
ffi_write_u8(tpl, 9, 125).
ffi_write_u8(tpl, 10, 125).
es = ffi_alloc(8).
ee = ffi_alloc(8).
cusku wreact_next_expr(tpl, 0, 11, es, ee).
cusku ffi_read_i32(es, 0).
cusku ffi_read_i32(ee, 0).

cusku vwiki_can_add_block(0).
cusku vwiki_can_add_block(1).
cusku vwiki_insert_after_index(1, 4).
cusku vwiki_insert_after_index(-1, 4).
cusku vwiki_col_denom_after_add(3).
cusku vwiki_col_denom_after_del(1).
cusku vwiki_swap_left_idx(0).
cusku vwiki_swap_right_idx(2, 3).
cusku vwiki_is_tag_done_key(13).
cusku vwiki_popover_left(300, 200, 360).
cusku vwiki_popover_top(20, 60, 40, 800).
`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "commune-w13-w19-"));
const srcPath = path.join(tmpDir, "test.jbo");
const jbvmPath = path.join(tmpDir, "test.jbvm");
const combined = [
  fs.readFileSync(path.join(root, "packages/web/dom.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/wiki_reactive.jbo"), "utf8"),
  fs.readFileSync(path.join(root, "packages/web/view_wiki.jbo"), "utf8"),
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
const rrc = ex.jbo_wasm_run();
if (rrc !== 0) {
  const ep = ex.jbo_wasm_last_error();
  const mem = new Uint8Array(ex.memory.buffer);
  let end = ep; while (mem[end]) end++;
  throw new Error("jbo_wasm_run failed: " + Buffer.from(mem.slice(ep, end)).toString());
}

const expected = [
  "2", "1", "3", "4",
  "13",
  "0", "5",
  "-2",
  "2", "2", "1", "0",
  "1", "1", "-1", "1", "0",
  "1", "8", "9",
  "0", "1", "2", "4", "4", "1", "0", "2", "1", "148", "70",
];
assert.deepEqual(out, expected);
console.log("ALL 8 WASM JBO W-13 & W-19 TESTS PASSED! (" + out.length + " assertions inside jbo_vm.wasm)");
