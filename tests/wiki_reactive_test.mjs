import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const WikiReactive = require("../web/wiki_reactive.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("PASS:", name);
}

// 1. Static same-resource reference
test("static same-resource reference", () => {
  const store = WikiReactive.createStore();
  store.setPage("home", { slug: "home", data: { app: { name: "Commune" }, price: 10, qty: 3 } });
  const r = store.evaluate("home", "app.name", "home:1");
  assert.equal(r.ok, true);
  assert.equal(r.value, "Commune");
  assert.deepEqual(r.deps.value, ["wiki:home#app.name"]);
});

// 2. Static cross-resource reference (default wiki namespace)
test("static cross-resource reference", () => {
  const store = WikiReactive.createStore();
  store.setPage("pricing", { slug: "pricing", data: { base: 25 } });
  store.setPage("quote", { slug: "quote", data: { qty: 4 } });
  const r = store.evaluate("quote", "pricing#base * qty", "quote:1");
  assert.equal(r.ok, true);
  assert.equal(r.value, 100);
  assert.deepEqual(r.deps.value.sort(), ["wiki:pricing#base", "wiki:quote#qty"]);
});

// 3. Namespace-qualified reference (built-in + alias)
test("namespace-qualified reference (built-in and alias)", () => {
  const store = WikiReactive.createStore();
  store.setPage("cfg", { slug: "cfg", data: { version: "0.0.8", rate: 1.5 } });
  store.setPage("doc", {
    slug: "doc",
    namespaces: { config: "wiki:cfg" },
    data: { amount: 10 },
  });
  const r1 = store.evaluate("doc", "wiki:cfg#version", "doc:1");
  assert.equal(r1.ok, true);
  assert.equal(r1.value, "0.0.8");
  const r2 = store.evaluate("doc", "self:cfg#version", "doc:2");
  assert.equal(r2.ok, true);
  assert.equal(r2.value, "0.0.8");
  const r3 = store.evaluate("doc", "config#rate * amount", "doc:3");
  assert.equal(r3.ok, true);
  assert.equal(r3.value, 15);
});

// 4. Expression that computes a reference target
test("expression computes reference target", () => {
  const store = WikiReactive.createStore();
  store.setPage("a", { slug: "a", data: { score: 42 } });
  store.setPage("b", { slug: "b", data: { score: 99 } });
  store.setPage("view", { slug: "view", data: { target_page: "a", target_field: "score" } });
  const r = store.evaluate("view", "[target_page]#[target_field]", "view:1");
  assert.equal(r.ok, true);
  assert.equal(r.value, 42);
  assert.deepEqual(r.deps.target.sort(), ["wiki:view#target_field", "wiki:view#target_page"]);
  assert.deepEqual(r.deps.value, ["wiki:a#score"]);
});

// 5. Source field change updates dependent value
test("source field change updates dependent value", () => {
  const store = WikiReactive.createStore();
  store.setPage("pricing", { slug: "pricing", data: { base: 20 } });
  store.setPage("quote", { slug: "quote", data: { qty: 3 } });
  const r1 = store.evaluate("quote", "pricing#base * qty", "quote:total");
  assert.equal(r1.value, 60);

  // Unrelated change does not affect quote:total
  store.setPage("other", { slug: "other", data: { note: "hi" } });
  assert.equal(store.notifyChange("other", "note").length, 0);

  // Source change updates quote:total
  store.setPage("pricing", { slug: "pricing", data: { base: 30 } });
  const updates = store.notifyChange("pricing", "base");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].exprId, "quote:total");
  assert.equal(updates[0].result.ok, true);
  assert.equal(updates[0].result.value, 90);
});

// 6 & 9. Reference expression input change switches target AND prunes obsolete dependency
test("target switch updates value and prunes old dependency", () => {
  const store = WikiReactive.createStore();
  store.setPage("a", { slug: "a", data: { price: 10 } });
  store.setPage("b", { slug: "b", data: { price: 50 } });
  store.setPage("view", { slug: "view", data: { active: "a" } });

  const r1 = store.evaluate("view", "[active]#price", "view:p");
  assert.equal(r1.value, 10);
  assert.deepEqual(store.getDependents("wiki:a#price"), ["view:p"]);
  assert.deepEqual(store.getDependents("wiki:b#price"), []);

  // Switch target from "a" -> "b"
  store.setPage("view", { slug: "view", data: { active: "b" } });
  const updates = store.notifyChange("view", "active");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].result.value, 50);

  // Old dependency on wiki:a#price MUST be pruned!
  assert.deepEqual(store.getDependents("wiki:a#price"), []);
  assert.deepEqual(store.getDependents("wiki:b#price"), ["view:p"]);

  // Changing old target "a" must NOT trigger update anymore
  store.setPage("a", { slug: "a", data: { price: 999 } });
  assert.equal(store.notifyChange("a", "price").length, 0);

  // Changing new target "b" MUST trigger update
  store.setPage("b", { slug: "b", data: { price: 75 } });
  const updates2 = store.notifyChange("b", "price");
  assert.equal(updates2.length, 1);
  assert.equal(updates2[0].result.value, 75);
});

// 7. Missing namespace, resource, or field
test("missing namespace, resource, or field return explicit errors", () => {
  const store = WikiReactive.createStore();
  store.setPage("home", { slug: "home", data: { ok: 1 } });

  const rNs = store.evaluate("home", "nope:other#x");
  assert.equal(rNs.ok, false);
  assert.equal(rNs.kind, "namespace");

  const rRes = store.evaluate("home", "wiki:missing#x");
  assert.equal(rRes.ok, false);
  assert.equal(rRes.kind, "resource");

  const rField = store.evaluate("home", "wiki:home#missing_field");
  assert.equal(rField.ok, false);
  assert.equal(rField.kind, "field");
});

// 8. Invalid expression, invalid target, and cycle detection
test("invalid expression, division by zero, and dependency cycle", () => {
  const store = WikiReactive.createStore();
  store.setPage("home", { slug: "home", data: { x: 5, a: "{{b}}", b: "{{a}}" } });

  const rDiv = store.evaluate("home", "x / 0");
  assert.equal(rDiv.ok, false);
  assert.equal(rDiv.kind, "expression");

  const rUnclosed = store.evaluate("home", "[x#y");
  assert.equal(rUnclosed.ok, false);
  assert.equal(rUnclosed.kind, "expression");

  const rCycle = store.evaluate("home", "a");
  assert.equal(rCycle.ok, false);
  assert.equal(rCycle.kind, "cycle");
});

// 10. Template expansion preserves ordinary data, escapes, and isolates broken refs
test("template expansion preserves ordinary text, escapes, and isolates errors", () => {
  const store = WikiReactive.createStore();
  store.setPage("cfg", { slug: "cfg", data: { name: "Commune" } });
  store.setPage("page", { slug: "page", data: { count: 2 } });

  const res = store.expandTemplate(
    "page",
    "Hi {{cfg#name}}, literal \\{{x\\}}, calc={{count * 3}}, bad={{missing#z}}",
    { track: true }
  );
  assert.equal(res.text.includes("Hi Commune,"), true);
  assert.equal(res.text.includes("literal {{x}}"), true);
  assert.equal(res.text.includes("calc=6"), true);
  assert.equal(res.text.includes('[ERR: missing resource "wiki:missing"]'), true);
  assert.equal(res.diagnostics.length, 1);
  assert.equal(res.diagnostics[0].kind, "resource");
});

console.log("\nALL " + passed + " REACTIVE TESTS PASSED!");
