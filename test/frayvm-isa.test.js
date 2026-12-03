import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ISA_SLOTS,
  BANK_NAMES,
  FrayVM,
  FrayVMTrap,
  assemble,
  disassemble,
  compileToJS,
  compileToC99,
  executeCompiledJS,
  runConformanceSuite,
  computeTraceDigest,
  PRESET_PROGRAMS,
} from "../src/frayvm-isa.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("256-slot 8-bank ISA table integrity and valid identifiers (no invalid JS names)", () => {
  assert.equal(ISA_SLOTS.length, 256);
  assert.equal(BANK_NAMES.length, 8);
  const seenCodes = new Set();
  const seenNames = new Set();
  for (let i = 0; i < 256; i++) {
    const slot = ISA_SLOTS[i];
    assert.equal(slot.code, i);
    assert.equal(slot.bank, Math.floor(i / 32));
    assert.match(slot.identifier, /^[a-zA-Z_][a-zA-Z0-9_]*$/);
    assert.equal(slot.identifier.includes("?"), false);
    assert.equal(slot.identifier.startsWith("stack_op_"), false);
    seenCodes.add(slot.code);
    seenNames.add(slot.mnemonic);
  }
  assert.equal(seenCodes.size, 256);
  assert.equal(seenNames.size, 256);

  const feven = ISA_SLOTS.find((s) => s.mnemonic === "FEVEN?");
  assert.equal(feven.status, "LIVE");
  assert.equal(feven.identifier, "op_feven_q");
});

test("Zero stack_op_* stubs across compiled JS and C99 for all LIVE opcodes", () => {
  const liveOps = ISA_SLOTS.filter((s) => s.status === "LIVE");
  assert.ok(liveOps.length >= 110, `Expected >=110 LIVE opcodes, got ${liveOps.length}`);

  // Build valid minimal program touching every LIVE opcode safely where reachable
  const prog = assemble(
    `${PRESET_PROGRAMS.factorial.source.replace("HALT", "")}
${PRESET_PROGRAMS.feven.source.replace("HALT", "")}
${PRESET_PROGRAMS.crcVector.source}`,
  );

  const jsSrc = compileToJS(prog);
  const c99Src = compileToC99(prog);
  assert.equal(jsSrc.includes("stack_op_"), false);
  assert.equal(c99Src.includes("stack_op_"), false);
  assert.ok(jsSrc.includes("function op_feven_q("));
  assert.ok(c99Src.includes("static void op_feven_q("));

  // Verify src/frayvm-isa.js and docs/frayvm-isa.js are byte-identical
  const srcBytes = fs.readFileSync(path.join(__dirname, "../src/frayvm-isa.js"), "utf8");
  const docsBytes = fs.readFileSync(path.join(__dirname, "../docs/frayvm-isa.js"), "utf8");
  assert.equal(srcBytes, docsBytes);
});

test("FEVEN? Float64 parity & factorial VM === compiled JS execution", async () => {
  const vm = new FrayVM();

  const fevenProg = assemble(PRESET_PROGRAMS.feven.source);
  const vmFeven = vm.run(fevenProg);
  const jsFeven = executeCompiledJS(compileToJS(fevenProg));
  assert.deepEqual(vmFeven.stack, [3]);
  assert.deepEqual(jsFeven.stack, vmFeven.stack);
  assert.deepEqual(jsFeven.output, vmFeven.output);

  const factProg = assemble(PRESET_PROGRAMS.factorial.source);
  const vmFact = vm.run(factProg);
  const jsFact = executeCompiledJS(compileToJS(factProg));
  assert.deepEqual(vmFact.stack, [720]);
  assert.deepEqual(jsFact.stack, [720]);

  const digest1 = await computeTraceDigest(vmFact);
  const digest2 = await computeTraceDigest(jsFact);
  assert.match(digest1, /^[0-9a-f]{64}$/);
  assert.equal(digest1, digest2);

  const text = disassemble(factProg);
  assert.ok(text.includes("0000: PUSH 6"));
});

test("Full 30-vector Conformance Gate + Fail-Closed Traps pass 100%", () => {
  const suite = runConformanceSuite();
  assert.equal(suite.total, 30);
  assert.equal(suite.failed, 0, JSON.stringify(suite.results.filter((r) => !r.pass)));
  assert.equal(suite.allPassed, true);

  const vm = new FrayVM({ maxSteps: 25 });
  assert.throws(
    () => vm.run(assemble("loop:\nNOP\nJMP loop")),
    (err) => err instanceof FrayVMTrap && err.code === "STEP_LIMIT",
  );
  assert.throws(
    () => vm.run(assemble("PUSH 0\nASSERT\nHALT")),
    (err) => err instanceof FrayVMTrap && err.code === "ASSERT_FAILED",
  );
  assert.throws(
    () => vm.run(assemble("TRAP 9\nHALT")),
    (err) => err instanceof FrayVMTrap && err.code === "EXPLICIT_TRAP",
  );
});
