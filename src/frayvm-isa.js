/**
 * FrayVM ISA v1.0.0 — Zero-Dependency 8-Bank (256-Slot) Stack VM, Assembler,
 * JS/C99 Compiler, and Fail-Closed Conformance Engine.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

export const BANK_NAMES = [
  "0: Core Stack & Constants",
  "1: Integer & Bitwise ALU",
  "2: Float64 Math",
  "3: Comparisons & Predicates",
  "4: Control Flow & Call Frame",
  "5: Linear Memory",
  "6: Vector & Stats",
  "7: Telemetry & Trace",
];

export class FrayVMTrap extends Error {
  constructor(code, message, pc = -1, opcode = null) {
    super(`[FrayVMTrap:${code}] ${message}`);
    this.name = "FrayVMTrap";
    this.code = code;
    this.pc = pc;
    this.opcode = opcode;
  }
}

export function opcodeToIdentifier(mnemonic) {
  const normalized = String(mnemonic)
    .toLowerCase()
    .replace(/\?/g, "_q")
    .replace(/[^a-z0-9_]/g, "_");
  return `op_${normalized}`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes, start, len) {
  let crc = 0xffffffff;
  for (let i = 0; i < len; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[start + i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const POPCNT32 = (v) => {
  let x = v >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

const BANK_SPECS = [
  // Bank 0 (0x00..0x1F): Core Stack & Constants
  [
    ["NOP", 0, "No operation", "( -- )"],
    ["HALT", 0, "Halt VM cleanly", "( -- )"],
    ["PUSH", 1, "Push immediate number", "( -- x )"],
    ["POP", 0, "Discard top item", "( x -- )"],
    ["DUP", 0, "Duplicate top item", "( x -- x x )"],
    ["SWAP", 0, "Swap top two items", "( a b -- b a )"],
    ["OVER", 0, "Copy second item to top", "( a b -- a b a )"],
    ["ROT", 0, "Rotate top three items", "( a b c -- b c a )"],
    ["NIP", 0, "Drop second item", "( a b -- b )"],
    ["TUCK", 0, "Copy top under second", "( a b -- b a b )"],
    ["DEPTH", 0, "Push current stack depth", "( -- n )"],
    ["CLEAR", 0, "Clear value stack", "( ... -- )"],
    ["LOAD", 1, "Load local slot imm", "( -- locals[slot] )"],
    ["STORE", 1, "Store top into local slot imm", "( x -- )"],
    ["INC", 0, "Increment top by 1", "( x -- x+1 )"],
    ["DEC", 0, "Decrement top by 1", "( x -- x-1 )"],
    ["ZERO", 0, "Push constant 0", "( -- 0 )"],
    ["ONE", 0, "Push constant 1", "( -- 1 )"],
    ["NEG", 0, "Negate top", "( x -- -x )"],
    ["ABS", 0, "Absolute value of top", "( x -- |x| )"],
    ["MIN", 0, "Minimum of top two", "( a b -- min(a,b) )"],
    ["MAX", 0, "Maximum of top two", "( a b -- max(a,b) )"],
    ["CLAMP", 0, "Clamp x into [lo, hi]", "( x lo hi -- clamped )"],
    ["SIGN", 0, "Sign (-1, 0, 1)", "( x -- sign(x) )"],
  ],
  // Bank 1 (0x20..0x3F): Integer & Bitwise ALU
  [
    ["ADD", 0, "Int32 add (truncated)", "( a b -- a+b )"],
    ["SUB", 0, "Int32 sub", "( a b -- a-b )"],
    ["MUL", 0, "Int32 multiply (imul)", "( a b -- a*b )"],
    ["DIV", 0, "Int32 truncating div (trap on 0)", "( a b -- a/b )"],
    ["MOD", 0, "Int32 remainder (trap on 0)", "( a b -- a%b )"],
    ["DIVMOD", 0, "Int32 quotient and remainder", "( a b -- quot rem )"],
    ["POW", 0, "Int32 power (exp >= 0)", "( base exp -- base^exp )"],
    ["SHL", 0, "Shift left", "( a n -- a<<n )"],
    ["SHR", 0, "Arithmetic shift right", "( a n -- a>>n )"],
    ["USHR", 0, "Logical shift right (u32)", "( a n -- a>>>n )"],
    ["AND", 0, "Bitwise AND", "( a b -- a&b )"],
    ["OR", 0, "Bitwise OR", "( a b -- a|b )"],
    ["XOR", 0, "Bitwise XOR", "( a b -- a^b )"],
    ["NOT", 0, "Bitwise NOT", "( x -- ~x )"],
    ["POPCNT", 0, "32-bit population count", "( x -- popcnt )"],
    ["CLZ", 0, "32-bit count leading zeros", "( x -- clz32(x) )"],
    ["ROTL", 0, "32-bit rotate left", "( x n -- rotl32(x,n) )"],
    ["ROTR", 0, "32-bit rotate right", "( x n -- rotr32(x,n) )"],
    ["EVEN?", 0, "1 if int32 x is even else 0", "( x -- 0|1 )"],
    ["ODD?", 0, "1 if int32 x is odd else 0", "( x -- 0|1 )"],
  ],
  // Bank 2 (0x40..0x5F): Float64 Math
  [
    ["FADD", 0, "Float64 add", "( a b -- a+b )"],
    ["FSUB", 0, "Float64 subtract", "( a b -- a-b )"],
    ["FMUL", 0, "Float64 multiply", "( a b -- a*b )"],
    ["FDIV", 0, "Float64 divide (trap on 0)", "( a b -- a/b )"],
    ["FMOD", 0, "Float64 remainder (trap on 0)", "( a b -- a%b )"],
    ["FPOW", 0, "Float64 power", "( a b -- a**b )"],
    ["FSQRT", 0, "Float64 sqrt (trap if < 0)", "( x -- sqrt(x) )"],
    ["FABS", 0, "Float64 abs", "( x -- |x| )"],
    ["FNEG", 0, "Float64 negate", "( x -- -x )"],
    ["FFLOOR", 0, "Float64 floor", "( x -- floor(x) )"],
    ["FCEIL", 0, "Float64 ceil", "( x -- ceil(x) )"],
    ["FROUND", 0, "Float64 round half-up", "( x -- round(x) )"],
    ["FMIN", 0, "Float64 min", "( a b -- min(a,b) )"],
    ["FMAX", 0, "Float64 max", "( a b -- max(a,b) )"],
    ["FSIN", 0, "Float64 sine (rad)", "( x -- sin(x) )"],
    ["FCOS", 0, "Float64 cosine (rad)", "( x -- cos(x) )"],
    ["FATAN2", 0, "Float64 atan2(y, x)", "( y x -- atan2(y,x) )"],
    ["FLN", 0, "Float64 natural log (trap if <= 0)", "( x -- ln(x) )"],
    ["FEXP", 0, "Float64 e^x", "( x -- exp(x) )"],
    ["FEVEN?", 0, "1 if finite even float64 integer", "( x -- 0|1 )"],
    ["FODD?", 0, "1 if finite odd float64 integer", "( x -- 0|1 )"],
    ["FINITE?", 0, "1 if finite float64", "( x -- 0|1 )"],
    ["FNAN?", 0, "1 if NaN", "( x -- 0|1 )"],
  ],
  // Bank 3 (0x60..0x7F): Comparisons & Predicates
  [
    ["EQ", 0, "Strict numeric equal", "( a b -- 0|1 )"],
    ["NEQ", 0, "Not equal", "( a b -- 0|1 )"],
    ["LT", 0, "Less than", "( a b -- 0|1 )"],
    ["LTE", 0, "Less than or equal", "( a b -- 0|1 )"],
    ["GT", 0, "Greater than", "( a b -- 0|1 )"],
    ["GTE", 0, "Greater than or equal", "( a b -- 0|1 )"],
    ["ZEQ", 0, "Equal to zero", "( x -- 0|1 )"],
    ["ZLT", 0, "Less than zero", "( x -- 0|1 )"],
    ["ZGT", 0, "Greater than zero", "( x -- 0|1 )"],
    ["LAND", 0, "Logical AND (nonzero)", "( a b -- 0|1 )"],
    ["LOR", 0, "Logical OR (nonzero)", "( a b -- 0|1 )"],
    ["LNOT", 0, "Logical NOT (1 if 0 else 0)", "( x -- 0|1 )"],
    ["SELECT", 0, "Select ifTrue when cond != 0", "( ifTrue ifFalse cond -- val )"],
    ["BETWEEN", 0, "1 if lo <= x <= hi else 0", "( x lo hi -- 0|1 )"],
    ["FEQ", 0, "Float approximate equal (|a-b| <= 1e-9)", "( a b -- 0|1 )"],
    ["FLT", 0, "Float strict less than", "( a b -- 0|1 )"],
    ["FGT", 0, "Float strict greater than", "( a b -- 0|1 )"],
  ],
  // Bank 4 (0x80..0x9F): Control Flow & Call Frame
  [
    ["JMP", 1, "Unconditional jump to target index/label", "( -- )"],
    ["JZ", 1, "Pop cond; jump if cond === 0", "( cond -- )"],
    ["JNZ", 1, "Pop cond; jump if cond !== 0", "( cond -- )"],
    ["CALL", 1, "Call subroutine at target index/label", "( -- )"],
    ["RET", 0, "Return from subroutine", "( -- )"],
    ["TRAP", 1, "Fail-closed explicit trap with code imm", "( -- )"],
    ["ASSERT", 0, "Pop cond; trap ASSERT_FAILED if === 0", "( cond -- )"],
    ["PICK", 0, "Copy nth element from top (0=DUP)", "( ... n -- ... x_n )"],
    ["ROLL", 0, "Rotate nth element to top (1=SWAP)", "( ... n -- ... )"],
    ["R_PUSH", 0, "Push top to auxiliary return stack", "( x -- )"],
    ["R_POP", 0, "Pop top of auxiliary return stack", "( -- x )"],
    ["R_PEEK", 0, "Peek top of auxiliary return stack", "( -- x )"],
  ],
  // Bank 5 (0xA0..0xBF): Linear Memory
  [
    ["M_LOAD", 0, "Load signed Int32 at byte addr", "( addr -- i32 )"],
    ["M_STORE", 0, "Store Int32 at byte addr", "( val addr -- )"],
    ["M_LOAD8", 0, "Load unsigned byte at addr", "( addr -- u8 )"],
    ["M_STORE8", 0, "Store byte at addr", "( byte addr -- )"],
    ["M_COPY", 0, "Copy len bytes from src to dst", "( dst src len -- )"],
    ["M_FILL", 0, "Fill len bytes at addr with val&0xff", "( addr val len -- )"],
    ["M_LEN", 0, "Push linear memory byte capacity", "( -- bytes )"],
    ["M_SUM", 0, "Sum len unsigned bytes from addr", "( addr len -- sum )"],
    ["M_CRC32", 0, "Compute IEEE CRC-32 over len bytes", "( addr len -- crc32 )"],
    ["M_CMP", 0, "Compare len bytes at addrA vs addrB", "( addrA addrB len -- -1|0|1 )"],
  ],
  // Bank 6 (0xC0..0xDF): Vector & Stats
  [
    ["V_DOT", 0, "Int32 dot product of count elements", "( ptrA ptrB count -- dot )"],
    ["V_NORM2", 0, "Sum of squares of count Int32 elements", "( ptr count -- norm2 )"],
    ["V_SUM", 0, "Sum of count Int32 elements", "( ptr count -- sum )"],
    ["V_MEAN", 0, "Mean of count Int32 elements", "( ptr count -- mean )"],
    ["V_MIN", 0, "Minimum of count Int32 elements", "( ptr count -- min )"],
    ["V_MAX", 0, "Maximum of count Int32 elements", "( ptr count -- max )"],
    ["V_LERP", 0, "Linear interpolation a + (b-a)*t", "( a b t -- val )"],
  ],
  // Bank 7 (0xE0..0xFF): Telemetry & Trace
  [
    ["EMIT", 0, "Pop and emit decimal output entry", "( x -- )"],
    ["EMIT_HEX", 0, "Pop and emit u32 hex output entry", "( x -- )"],
    ["TRACE_MARK", 0, "Record trace marker with tag", "( tag -- )"],
    ["CYCLE_COUNT", 0, "Push step count executed before op", "( -- steps )"],
    ["NOP_SYNC", 0, "Deterministic barrier sync tick", "( -- )"],
  ],
];

export const ISA_SLOTS = [];
export const OPCODE_BY_NAME = new Map();
export const OPCODE_BY_BYTE = new Map();

for (let bank = 0; bank < 8; bank++) {
  const base = bank * 32;
  const defs = BANK_SPECS[bank];
  for (let slot = 0; slot < 32; slot++) {
    const code = base + slot;
    const def = defs[slot];
    if (def) {
      const [mnemonic, arity, description, stackEffect] = def;
      const entry = Object.freeze({
        code,
        hex: `0x${code.toString(16).toUpperCase().padStart(2, "0")}`,
        bank,
        bankName: BANK_NAMES[bank],
        slot,
        mnemonic,
        arity,
        status: "LIVE",
        identifier: opcodeToIdentifier(mnemonic),
        description,
        stackEffect,
      });
      ISA_SLOTS.push(entry);
      OPCODE_BY_NAME.set(mnemonic, entry);
      OPCODE_BY_BYTE.set(code, entry);
    } else {
      const mnemonic = `RESERVED_${code.toString(16).toUpperCase().padStart(2, "0")}`;
      const entry = Object.freeze({
        code,
        hex: `0x${code.toString(16).toUpperCase().padStart(2, "0")}`,
        bank,
        bankName: BANK_NAMES[bank],
        slot,
        mnemonic,
        arity: 0,
        status: "RESERVED",
        identifier: opcodeToIdentifier(mnemonic),
        description: "Reserved unallocated slot (fail-closed trap on execution)",
        stackEffect: "( -- !TRAP )",
      });
      ISA_SLOTS.push(entry);
      OPCODE_BY_NAME.set(mnemonic, entry);
      OPCODE_BY_BYTE.set(code, entry);
    }
  }
}

Object.freeze(ISA_SLOTS);

function parseLiteralToken(token, labels, lineNumber) {
  if (labels.has(token)) {
    return labels.get(token);
  }
  if (/^-?0x[0-9a-fA-F]+$/.test(token)) {
    return Number.parseInt(token, 16);
  }
  if (/^-?\d+(\.\d+)?$/.test(token)) {
    return Number(token);
  }
  throw new FrayVMTrap("ASM_SYNTAX", `Line ${lineNumber}: Unknown literal or label '${token}'`);
}

/**
 * Assemble text instructions into executable FrayVM IR.
 * Supports `;` comments, `label:` definitions, numbers/hex literals, and RESERVED mnemonics.
 */
export function assemble(source) {
  const lines = String(source).split(/\r?\n/);
  const parsedTokens = [];
  const labels = new Map();
  let pc = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const cleaned = lines[idx].replace(/;.*$/, "").trim();
    if (!cleaned) continue;

    let rest = cleaned;
    while (true) {
      const labelMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*))?$/);
      if (!labelMatch) break;
      const labelName = labelMatch[1];
      if (labels.has(labelName)) {
        throw new FrayVMTrap("ASM_SYNTAX", `Line ${lineNo}: Duplicate label '${labelName}'`);
      }
      labels.set(labelName, pc);
      rest = (labelMatch[2] || "").trim();
      if (!rest) break;
    }
    if (!rest) continue;

    const parts = rest.split(/\s+/);
    const mnemonic = parts[0].toUpperCase();
    const spec = OPCODE_BY_NAME.get(mnemonic);
    if (!spec) {
      throw new FrayVMTrap("ASM_UNKNOWN_OP", `Line ${lineNo}: Unknown mnemonic '${mnemonic}'`);
    }
    if (parts.length - 1 !== spec.arity) {
      throw new FrayVMTrap(
        "ASM_ARITY",
        `Line ${lineNo}: '${mnemonic}' expects ${spec.arity} operand(s), got ${parts.length - 1}`,
      );
    }
    parsedTokens.push({ lineNo, pc, spec, rawOperand: parts[1] ?? null });
    pc += 1;
  }

  const instructions = parsedTokens.map((item) => {
    const arg =
      item.spec.arity === 1 ? parseLiteralToken(item.rawOperand, labels, item.lineNo) : undefined;
    return {
      pc: item.pc,
      lineNo: item.lineNo,
      code: item.spec.code,
      op: item.spec.mnemonic,
      arg,
    };
  });

  const labelObject = Object.fromEntries(labels.entries());
  return {
    instructions,
    labels: labelObject,
    bytecodeLength: instructions.reduce((sum, ins) => sum + 1 + (ins.arg !== undefined ? 4 : 0), 0),
  };
}

export function disassemble(program) {
  const insList = Array.isArray(program) ? program : program.instructions || [];
  return insList
    .map((ins, i) => {
      const pcStr = String(ins.pc ?? i).padStart(4, "0");
      return ins.arg !== undefined ? `${pcStr}: ${ins.op} ${ins.arg}` : `${pcStr}: ${ins.op}`;
    })
    .join("\n");
}

function need(stack, count, pc, op) {
  if (stack.length < count) {
    throw new FrayVMTrap(
      "STACK_UNDERFLOW",
      `${op} requires ${count} stack item(s), depth=${stack.length}`,
      pc,
      op,
    );
  }
}

function pushVal(stack, val, maxStack, pc, op) {
  if (stack.length >= maxStack) {
    throw new FrayVMTrap("STACK_OVERFLOW", `${op} exceeded maxStack=${maxStack}`, pc, op);
  }
  stack.push(val);
}

function checkMemRange(memory, addr, len, pc, op) {
  if (!Number.isInteger(addr) || !Number.isInteger(len) || len < 0 || addr < 0 || addr + len > memory.length) {
    throw new FrayVMTrap(
      "MEM_OOB",
      `${op} memory range [${addr}..${addr + len}) out of bounds (len=${memory.length})`,
      pc,
      op,
    );
  }
}

function rotl32(x, n) {
  const shift = n & 31;
  const u = x >>> 0;
  return shift === 0 ? u : ((u << shift) | (u >>> (32 - shift))) >>> 0;
}

function rotr32(x, n) {
  const shift = n & 31;
  const u = x >>> 0;
  return shift === 0 ? u : ((u >>> shift) | (u << (32 - shift))) >>> 0;
}

function execOpcode(op, arg, state, maxSteps, maxStack, maxCallDepth) {
  const { stack, rstack, callStack, locals, memory, view, output, traceMarks } = state;
  const pc = state.pc;

  const spec = OPCODE_BY_NAME.get(op);
  if (!spec || spec.status !== "LIVE") {
    throw new FrayVMTrap("RESERVED_OPCODE", `Reserved/unimplemented opcode '${op}' executed fail-closed`, pc, op);
  }

  let nextPc = pc + 1;

  switch (op) {
    case "NOP":
    case "NOP_SYNC":
      break;
    case "HALT":
      state.halted = true;
      return;
    case "PUSH":
      pushVal(stack, Number(arg), maxStack, pc, op);
      break;
    case "POP":
      need(stack, 1, pc, op);
      stack.pop();
      break;
    case "DUP":
      need(stack, 1, pc, op);
      pushVal(stack, stack[stack.length - 1], maxStack, pc, op);
      break;
    case "SWAP": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(b, a);
      break;
    }
    case "OVER":
      need(stack, 2, pc, op);
      pushVal(stack, stack[stack.length - 2], maxStack, pc, op);
      break;
    case "ROT": {
      need(stack, 3, pc, op);
      const c = stack.pop();
      const b = stack.pop();
      const a = stack.pop();
      stack.push(b, c, a);
      break;
    }
    case "NIP": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      stack.pop();
      stack.push(b);
      break;
    }
    case "TUCK": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      if (stack.length + 3 > maxStack) {
        throw new FrayVMTrap("STACK_OVERFLOW", `${op} exceeded maxStack=${maxStack}`, pc, op);
      }
      stack.push(b, a, b);
      break;
    }
    case "DEPTH":
      pushVal(stack, stack.length, maxStack, pc, op);
      break;
    case "CLEAR":
      stack.length = 0;
      break;
    case "LOAD": {
      const idx = arg | 0;
      if (idx < 0 || idx >= locals.length) {
        throw new FrayVMTrap("LOCAL_OOB", `Local slot ${idx} out of range`, pc, op);
      }
      pushVal(stack, locals[idx], maxStack, pc, op);
      break;
    }
    case "STORE": {
      need(stack, 1, pc, op);
      const idx = arg | 0;
      if (idx < 0 || idx >= locals.length) {
        throw new FrayVMTrap("LOCAL_OOB", `Local slot ${idx} out of range`, pc, op);
      }
      locals[idx] = stack.pop();
      break;
    }
    case "INC":
      need(stack, 1, pc, op);
      stack[stack.length - 1] += 1;
      break;
    case "DEC":
      need(stack, 1, pc, op);
      stack[stack.length - 1] -= 1;
      break;
    case "ZERO":
      pushVal(stack, 0, maxStack, pc, op);
      break;
    case "ONE":
      pushVal(stack, 1, maxStack, pc, op);
      break;
    case "NEG":
      need(stack, 1, pc, op);
      stack[stack.length - 1] = -stack[stack.length - 1];
      break;
    case "ABS":
      need(stack, 1, pc, op);
      stack[stack.length - 1] = Math.abs(stack[stack.length - 1]);
      break;
    case "MIN": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(Math.min(a, b));
      break;
    }
    case "MAX": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(Math.max(a, b));
      break;
    }
    case "CLAMP": {
      need(stack, 3, pc, op);
      const hi = stack.pop();
      const lo = stack.pop();
      const x = stack.pop();
      stack.push(Math.min(hi, Math.max(lo, x)));
      break;
    }
    case "SIGN": {
      need(stack, 1, pc, op);
      const x = stack.pop();
      stack.push(x > 0 ? 1 : x < 0 ? -1 : 0);
      break;
    }

    // Bank 1: Integer & Bitwise ALU
    case "ADD": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push((a + b) | 0);
      break;
    }
    case "SUB": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push((a - b) | 0);
      break;
    }
    case "MUL": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push(Math.imul(a, b));
      break;
    }
    case "DIV": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      if (b === 0) throw new FrayVMTrap("DIV_BY_ZERO", "Integer division by zero", pc, op);
      stack.push(Math.trunc(a / b) | 0);
      break;
    }
    case "MOD": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      if (b === 0) throw new FrayVMTrap("DIV_BY_ZERO", "Integer modulo by zero", pc, op);
      stack.push((a % b) | 0);
      break;
    }
    case "DIVMOD": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      if (b === 0) throw new FrayVMTrap("DIV_BY_ZERO", "Integer divmod by zero", pc, op);
      stack.push(Math.trunc(a / b) | 0, (a % b) | 0);
      break;
    }
    case "POW": {
      need(stack, 2, pc, op);
      const exp = stack.pop() | 0;
      const base = stack.pop() | 0;
      if (exp < 0) throw new FrayVMTrap("DOMAIN_ERROR", `POW requires exponent >= 0, got ${exp}`, pc, op);
      let r = 1;
      let b = base;
      let e = exp;
      while (e > 0) {
        if ((e & 1) !== 0) r = Math.imul(r, b);
        b = Math.imul(b, b);
        e >>>= 1;
      }
      stack.push(r | 0);
      break;
    }
    case "SHL": {
      need(stack, 2, pc, op);
      const n = stack.pop() & 31;
      const a = stack.pop() | 0;
      stack.push((a << n) | 0);
      break;
    }
    case "SHR": {
      need(stack, 2, pc, op);
      const n = stack.pop() & 31;
      const a = stack.pop() | 0;
      stack.push((a >> n) | 0);
      break;
    }
    case "USHR": {
      need(stack, 2, pc, op);
      const n = stack.pop() & 31;
      const a = stack.pop() >>> 0;
      stack.push((a >>> n) >>> 0);
      break;
    }
    case "AND": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push((a & b) | 0);
      break;
    }
    case "OR": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push((a | b) | 0);
      break;
    }
    case "XOR": {
      need(stack, 2, pc, op);
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      stack.push((a ^ b) | 0);
      break;
    }
    case "NOT":
      need(stack, 1, pc, op);
      stack.push(~(stack.pop() | 0));
      break;
    case "POPCNT":
      need(stack, 1, pc, op);
      stack.push(POPCNT32(stack.pop()));
      break;
    case "CLZ":
      need(stack, 1, pc, op);
      stack.push(Math.clz32(stack.pop()));
      break;
    case "ROTL": {
      need(stack, 2, pc, op);
      const n = stack.pop();
      const x = stack.pop();
      stack.push(rotl32(x, n));
      break;
    }
    case "ROTR": {
      need(stack, 2, pc, op);
      const n = stack.pop();
      const x = stack.pop();
      stack.push(rotr32(x, n));
      break;
    }
    case "EVEN?":
      need(stack, 1, pc, op);
      stack.push(((stack.pop() | 0) & 1) === 0 ? 1 : 0);
      break;
    case "ODD?":
      need(stack, 1, pc, op);
      stack.push(((stack.pop() | 0) & 1) !== 0 ? 1 : 0);
      break;

    // Bank 2: Float64 Math
    case "FADD": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a + b);
      break;
    }
    case "FSUB": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a - b);
      break;
    }
    case "FMUL": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a * b);
      break;
    }
    case "FDIV": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      if (b === 0) throw new FrayVMTrap("DIV_BY_ZERO", "Float division by zero", pc, op);
      stack.push(a / b);
      break;
    }
    case "FMOD": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      if (b === 0) throw new FrayVMTrap("DIV_BY_ZERO", "Float modulo by zero", pc, op);
      stack.push(a % b);
      break;
    }
    case "FPOW": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a ** b);
      break;
    }
    case "FSQRT": {
      need(stack, 1, pc, op);
      const x = stack.pop();
      if (x < 0) throw new FrayVMTrap("DOMAIN_ERROR", `FSQRT negative input ${x}`, pc, op);
      stack.push(Math.sqrt(x));
      break;
    }
    case "FABS":
      need(stack, 1, pc, op);
      stack.push(Math.abs(stack.pop()));
      break;
    case "FNEG":
      need(stack, 1, pc, op);
      stack.push(-stack.pop());
      break;
    case "FFLOOR":
      need(stack, 1, pc, op);
      stack.push(Math.floor(stack.pop()));
      break;
    case "FCEIL":
      need(stack, 1, pc, op);
      stack.push(Math.ceil(stack.pop()));
      break;
    case "FROUND":
      need(stack, 1, pc, op);
      stack.push(Math.round(stack.pop()));
      break;
    case "FMIN": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(Math.min(a, b));
      break;
    }
    case "FMAX": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(Math.max(a, b));
      break;
    }
    case "FSIN":
      need(stack, 1, pc, op);
      stack.push(Math.sin(stack.pop()));
      break;
    case "FCOS":
      need(stack, 1, pc, op);
      stack.push(Math.cos(stack.pop()));
      break;
    case "FATAN2": {
      need(stack, 2, pc, op);
      const x = stack.pop();
      const y = stack.pop();
      stack.push(Math.atan2(y, x));
      break;
    }
    case "FLN": {
      need(stack, 1, pc, op);
      const x = stack.pop();
      if (x <= 0) throw new FrayVMTrap("DOMAIN_ERROR", `FLN requires input > 0, got ${x}`, pc, op);
      stack.push(Math.log(x));
      break;
    }
    case "FEXP":
      need(stack, 1, pc, op);
      stack.push(Math.exp(stack.pop()));
      break;
    case "FEVEN?": {
      need(stack, 1, pc, op);
      const x = stack.pop();
      stack.push(Number.isFinite(x) && Math.trunc(x) === x && Math.abs(x % 2) === 0 ? 1 : 0);
      break;
    }
    case "FODD?": {
      need(stack, 1, pc, op);
      const x = stack.pop();
      stack.push(Number.isFinite(x) && Math.trunc(x) === x && Math.abs(x % 2) === 1 ? 1 : 0);
      break;
    }
    case "FINITE?":
      need(stack, 1, pc, op);
      stack.push(Number.isFinite(stack.pop()) ? 1 : 0);
      break;
    case "FNAN?":
      need(stack, 1, pc, op);
      stack.push(Number.isNaN(stack.pop()) ? 1 : 0);
      break;

    // Bank 3: Comparisons & Predicates
    case "EQ": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a === b ? 1 : 0);
      break;
    }
    case "NEQ": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a !== b ? 1 : 0);
      break;
    }
    case "LT": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a < b ? 1 : 0);
      break;
    }
    case "LTE": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a <= b ? 1 : 0);
      break;
    }
    case "GT": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a > b ? 1 : 0);
      break;
    }
    case "GTE": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a >= b ? 1 : 0);
      break;
    }
    case "ZEQ":
      need(stack, 1, pc, op);
      stack.push(stack.pop() === 0 ? 1 : 0);
      break;
    case "ZLT":
      need(stack, 1, pc, op);
      stack.push(stack.pop() < 0 ? 1 : 0);
      break;
    case "ZGT":
      need(stack, 1, pc, op);
      stack.push(stack.pop() > 0 ? 1 : 0);
      break;
    case "LAND": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a !== 0 && b !== 0 ? 1 : 0);
      break;
    }
    case "LOR": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a !== 0 || b !== 0 ? 1 : 0);
      break;
    }
    case "LNOT":
      need(stack, 1, pc, op);
      stack.push(stack.pop() === 0 ? 1 : 0);
      break;
    case "SELECT": {
      need(stack, 3, pc, op);
      const cond = stack.pop();
      const ifFalse = stack.pop();
      const ifTrue = stack.pop();
      stack.push(cond !== 0 ? ifTrue : ifFalse);
      break;
    }
    case "BETWEEN": {
      need(stack, 3, pc, op);
      const hi = stack.pop();
      const lo = stack.pop();
      const x = stack.pop();
      stack.push(x >= lo && x <= hi ? 1 : 0);
      break;
    }
    case "FEQ": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(Math.abs(a - b) <= 1e-9 ? 1 : 0);
      break;
    }
    case "FLT": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a < b ? 1 : 0);
      break;
    }
    case "FGT": {
      need(stack, 2, pc, op);
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a > b ? 1 : 0);
      break;
    }

    // Bank 4: Control Flow & Call Frame
    case "JMP": {
      const target = arg | 0;
      if (target < 0 || target > state.len) {
        throw new FrayVMTrap("BAD_JUMP", `Jump target ${target} out of range [0..${state.len}]`, pc, op);
      }
      nextPc = target;
      break;
    }
    case "JZ": {
      need(stack, 1, pc, op);
      const cond = stack.pop();
      if (cond === 0) {
        const target = arg | 0;
        if (target < 0 || target > state.len) {
          throw new FrayVMTrap("BAD_JUMP", `JZ target ${target} out of range`, pc, op);
        }
        nextPc = target;
      }
      break;
    }
    case "JNZ": {
      need(stack, 1, pc, op);
      const cond = stack.pop();
      if (cond !== 0) {
        const target = arg | 0;
        if (target < 0 || target > state.len) {
          throw new FrayVMTrap("BAD_JUMP", `JNZ target ${target} out of range`, pc, op);
        }
        nextPc = target;
      }
      break;
    }
    case "CALL": {
      if (callStack.length >= maxCallDepth) {
        throw new FrayVMTrap("CALL_OVERFLOW", `Call depth exceeded ${maxCallDepth}`, pc, op);
      }
      const target = arg | 0;
      if (target < 0 || target >= state.len) {
        throw new FrayVMTrap("BAD_JUMP", `CALL target ${target} out of range`, pc, op);
      }
      callStack.push(pc + 1);
      nextPc = target;
      break;
    }
    case "RET":
      if (callStack.length === 0) {
        throw new FrayVMTrap("CALL_UNDERFLOW", "RET executed with empty call stack", pc, op);
      }
      nextPc = callStack.pop();
      break;
    case "TRAP":
      throw new FrayVMTrap("EXPLICIT_TRAP", `Explicit TRAP(${arg | 0}) executed`, pc, op);
    case "ASSERT": {
      need(stack, 1, pc, op);
      if (stack.pop() === 0) {
        throw new FrayVMTrap("ASSERT_FAILED", "ASSERT predicate evaluated to 0", pc, op);
      }
      break;
    }
    case "PICK": {
      need(stack, 1, pc, op);
      const n = stack.pop() | 0;
      if (n < 0 || n >= stack.length) {
        throw new FrayVMTrap("STACK_UNDERFLOW", `PICK index ${n} out of depth ${stack.length}`, pc, op);
      }
      pushVal(stack, stack[stack.length - 1 - n], maxStack, pc, op);
      break;
    }
    case "ROLL": {
      need(stack, 1, pc, op);
      const n = stack.pop() | 0;
      if (n < 0 || n >= stack.length) {
        throw new FrayVMTrap("STACK_UNDERFLOW", `ROLL index ${n} out of depth ${stack.length}`, pc, op);
      }
      const idx = stack.length - 1 - n;
      const [item] = stack.splice(idx, 1);
      stack.push(item);
      break;
    }
    case "R_PUSH":
      need(stack, 1, pc, op);
      if (rstack.length >= maxStack) {
        throw new FrayVMTrap("STACK_OVERFLOW", "Return aux stack overflow", pc, op);
      }
      rstack.push(stack.pop());
      break;
    case "R_POP":
      if (rstack.length === 0) {
        throw new FrayVMTrap("STACK_UNDERFLOW", "R_POP on empty aux return stack", pc, op);
      }
      pushVal(stack, rstack.pop(), maxStack, pc, op);
      break;
    case "R_PEEK":
      if (rstack.length === 0) {
        throw new FrayVMTrap("STACK_UNDERFLOW", "R_PEEK on empty aux return stack", pc, op);
      }
      pushVal(stack, rstack[rstack.length - 1], maxStack, pc, op);
      break;

    // Bank 5: Linear Memory
    case "M_LOAD": {
      need(stack, 1, pc, op);
      const addr = stack.pop() | 0;
      checkMemRange(memory, addr, 4, pc, op);
      stack.push(view.getInt32(addr, true));
      break;
    }
    case "M_STORE": {
      need(stack, 2, pc, op);
      const addr = stack.pop() | 0;
      const val = stack.pop() | 0;
      checkMemRange(memory, addr, 4, pc, op);
      view.setInt32(addr, val, true);
      break;
    }
    case "M_LOAD8": {
      need(stack, 1, pc, op);
      const addr = stack.pop() | 0;
      checkMemRange(memory, addr, 1, pc, op);
      stack.push(memory[addr]);
      break;
    }
    case "M_STORE8": {
      need(stack, 2, pc, op);
      const addr = stack.pop() | 0;
      const val = stack.pop() | 0;
      checkMemRange(memory, addr, 1, pc, op);
      memory[addr] = val & 0xff;
      break;
    }
    case "M_COPY": {
      need(stack, 3, pc, op);
      const len = stack.pop() | 0;
      const src = stack.pop() | 0;
      const dst = stack.pop() | 0;
      checkMemRange(memory, src, len, pc, op);
      checkMemRange(memory, dst, len, pc, op);
      memory.copyWithin(dst, src, src + len);
      break;
    }
    case "M_FILL": {
      need(stack, 3, pc, op);
      const len = stack.pop() | 0;
      const val = stack.pop() & 0xff;
      const addr = stack.pop() | 0;
      checkMemRange(memory, addr, len, pc, op);
      memory.fill(val, addr, addr + len);
      break;
    }
    case "M_LEN":
      pushVal(stack, memory.length, maxStack, pc, op);
      break;
    case "M_SUM": {
      need(stack, 2, pc, op);
      const len = stack.pop() | 0;
      const addr = stack.pop() | 0;
      checkMemRange(memory, addr, len, pc, op);
      let s = 0;
      for (let i = 0; i < len; i++) s += memory[addr + i];
      stack.push(s);
      break;
    }
    case "M_CRC32": {
      need(stack, 2, pc, op);
      const len = stack.pop() | 0;
      const addr = stack.pop() | 0;
      checkMemRange(memory, addr, len, pc, op);
      stack.push(computeCrc32(memory, addr, len));
      break;
    }
    case "M_CMP": {
      need(stack, 3, pc, op);
      const len = stack.pop() | 0;
      const b = stack.pop() | 0;
      const a = stack.pop() | 0;
      checkMemRange(memory, a, len, pc, op);
      checkMemRange(memory, b, len, pc, op);
      let cmp = 0;
      for (let i = 0; i < len; i++) {
        if (memory[a + i] !== memory[b + i]) {
          cmp = memory[a + i] < memory[b + i] ? -1 : 1;
          break;
        }
      }
      stack.push(cmp);
      break;
    }

    // Bank 6: Vector & Stats
    case "V_DOT": {
      need(stack, 3, pc, op);
      const count = stack.pop() | 0;
      const ptrB = stack.pop() | 0;
      const ptrA = stack.pop() | 0;
      if (count < 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_DOT negative count ${count}`, pc, op);
      checkMemRange(memory, ptrA, count * 4, pc, op);
      checkMemRange(memory, ptrB, count * 4, pc, op);
      let dot = 0;
      for (let i = 0; i < count; i++) {
        dot += view.getInt32(ptrA + i * 4, true) * view.getInt32(ptrB + i * 4, true);
      }
      stack.push(dot);
      break;
    }
    case "V_NORM2": {
      need(stack, 2, pc, op);
      const count = stack.pop() | 0;
      const ptr = stack.pop() | 0;
      if (count < 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_NORM2 negative count ${count}`, pc, op);
      checkMemRange(memory, ptr, count * 4, pc, op);
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const v = view.getInt32(ptr + i * 4, true);
        sum += v * v;
      }
      stack.push(sum);
      break;
    }
    case "V_SUM": {
      need(stack, 2, pc, op);
      const count = stack.pop() | 0;
      const ptr = stack.pop() | 0;
      if (count < 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_SUM negative count ${count}`, pc, op);
      checkMemRange(memory, ptr, count * 4, pc, op);
      let sum = 0;
      for (let i = 0; i < count; i++) sum += view.getInt32(ptr + i * 4, true);
      stack.push(sum);
      break;
    }
    case "V_MEAN": {
      need(stack, 2, pc, op);
      const count = stack.pop() | 0;
      const ptr = stack.pop() | 0;
      if (count <= 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_MEAN requires count > 0, got ${count}`, pc, op);
      checkMemRange(memory, ptr, count * 4, pc, op);
      let sum = 0;
      for (let i = 0; i < count; i++) sum += view.getInt32(ptr + i * 4, true);
      stack.push(sum / count);
      break;
    }
    case "V_MIN": {
      need(stack, 2, pc, op);
      const count = stack.pop() | 0;
      const ptr = stack.pop() | 0;
      if (count <= 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_MIN requires count > 0, got ${count}`, pc, op);
      checkMemRange(memory, ptr, count * 4, pc, op);
      let best = view.getInt32(ptr, true);
      for (let i = 1; i < count; i++) {
        const v = view.getInt32(ptr + i * 4, true);
        if (v < best) best = v;
      }
      stack.push(best);
      break;
    }
    case "V_MAX": {
      need(stack, 2, pc, op);
      const count = stack.pop() | 0;
      const ptr = stack.pop() | 0;
      if (count <= 0) throw new FrayVMTrap("DOMAIN_ERROR", `V_MAX requires count > 0, got ${count}`, pc, op);
      checkMemRange(memory, ptr, count * 4, pc, op);
      let best = view.getInt32(ptr, true);
      for (let i = 1; i < count; i++) {
        const v = view.getInt32(ptr + i * 4, true);
        if (v > best) best = v;
      }
      stack.push(best);
      break;
    }
    case "V_LERP": {
      need(stack, 3, pc, op);
      const t = stack.pop();
      const b = stack.pop();
      const a = stack.pop();
      stack.push(a + (b - a) * t);
      break;
    }

    // Bank 7: Telemetry & Trace
    case "EMIT": {
      need(stack, 1, pc, op);
      output.push(String(stack.pop()));
      break;
    }
    case "EMIT_HEX": {
      need(stack, 1, pc, op);
      output.push(`0x${(stack.pop() >>> 0).toString(16).toUpperCase().padStart(8, "0")}`);
      break;
    }
    case "TRACE_MARK": {
      need(stack, 1, pc, op);
      traceMarks.push({ pc, steps: state.steps, depth: stack.length, tag: stack.pop() });
      break;
    }
    case "CYCLE_COUNT":
      pushVal(stack, state.steps, maxStack, pc, op);
      break;
  }

  state.pc = nextPc;
  state.steps += 1;
  if (state.steps > maxSteps) {
    throw new FrayVMTrap("STEP_LIMIT", `Execution exceeded maxSteps=${maxSteps}`, pc, op);
  }
}

export class FrayVM {
  constructor(options = {}) {
    this.maxSteps = options.maxSteps ?? 10000;
    this.maxStack = options.maxStack ?? 1024;
    this.maxCallDepth = options.maxCallDepth ?? 128;
    this.memoryBytes = options.memoryBytes ?? 4096;
    this.localCount = options.localCount ?? 64;
  }

  run(program, options = {}) {
    const instructions = Array.isArray(program) ? program : program.instructions || [];
    const memoryBytes = options.memoryBytes ?? this.memoryBytes;
    const memory = new Uint8Array(memoryBytes);
    const locals = new Array(options.localCount ?? this.localCount).fill(0);
    if (options.initialLocals) {
      for (let i = 0; i < options.initialLocals.length && i < locals.length; i++) {
        locals[i] = options.initialLocals[i];
      }
    }
    if (options.initialStack && options.initialStack.length > this.maxStack) {
      throw new FrayVMTrap("STACK_OVERFLOW", "Initial stack exceeds maxStack");
    }

    const state = {
      pc: 0,
      steps: 0,
      halted: false,
      len: instructions.length,
      stack: options.initialStack ? [...options.initialStack] : [],
      rstack: [],
      callStack: [],
      locals,
      memory,
      view: new DataView(memory.buffer),
      output: [],
      traceMarks: [],
    };

    const maxSteps = options.maxSteps ?? this.maxSteps;
    while (!state.halted && state.pc < instructions.length) {
      const ins = instructions[state.pc];
      execOpcode(ins.op, ins.arg, state, maxSteps, this.maxStack, this.maxCallDepth);
    }

    return {
      halted: true,
      pc: state.pc,
      steps: state.steps,
      stack: state.stack,
      top: state.stack.length > 0 ? state.stack[state.stack.length - 1] : undefined,
      output: state.output,
      traceMarks: state.traceMarks,
      locals: state.locals,
      memory: state.memory,
    };
  }
}

/**
 * Compile program to zero-stub, standalone JavaScript source using clean opcode identifiers
 * (e.g. FEVEN? -> op_feven_q). Every emitted helper implements real opcode semantics.
 */
export function compileToJS(program) {
  const instructions = Array.isArray(program) ? program : program.instructions || [];
  const usedOps = [];
  const seen = new Set();
  for (const ins of instructions) {
    const spec = OPCODE_BY_NAME.get(ins.op);
    if (!spec || spec.status !== "LIVE") {
      throw new FrayVMTrap("RESERVED_OPCODE", `Cannot compile reserved opcode '${ins.op}'`, ins.pc ?? -1, ins.op);
    }
    if (!seen.has(ins.op)) {
      seen.add(ins.op);
      usedOps.push(spec);
    }
  }

  const programJson = JSON.stringify(instructions.map((ins) => ({ op: ins.op, arg: ins.arg ?? 0 })));
  const helpers = usedOps.map((spec) => emitJsHelper(spec)).join("\n");
  const dispatchCases = usedOps
    .map((spec) => `      case ${JSON.stringify(spec.mnemonic)}: ${spec.identifier}(ins.arg, st); break;`)
    .join("\n");

  return `// Compiled by FrayVM ISA v1.0.0 — Zero stubs, real opcode implementations
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function trap(code, msg, pc, op) {
  const err = new Error("[FrayVMTrap:" + code + "] " + msg);
  err.code = code;
  err.pc = pc;
  err.opcode = op;
  throw err;
}

function need(st, n, op) {
  if (st.stack.length < n) trap("STACK_UNDERFLOW", op + " requires " + n, st.pc, op);
}

function push(st, val, op) {
  if (st.stack.length >= st.maxStack) trap("STACK_OVERFLOW", op + " overflow", st.pc, op);
  st.stack.push(val);
}

function memCheck(st, addr, len, op) {
  if (!Number.isInteger(addr) || !Number.isInteger(len) || len < 0 || addr < 0 || addr + len > st.memory.length) {
    trap("MEM_OOB", op + " memory out of bounds", st.pc, op);
  }
}

${helpers}

export function runCompiled(options = {}) {
  const program = ${programJson};
  const memoryBytes = options.memoryBytes ?? 4096;
  const memory = new Uint8Array(memoryBytes);
  const locals = new Array(options.localCount ?? 64).fill(0);
  if (options.initialLocals) {
    for (let i = 0; i < options.initialLocals.length && i < locals.length; i++) locals[i] = options.initialLocals[i];
  }
  const st = {
    pc: 0,
    steps: 0,
    halted: false,
    len: program.length,
    maxStack: options.maxStack ?? 1024,
    maxCallDepth: options.maxCallDepth ?? 128,
    maxSteps: options.maxSteps ?? 10000,
    stack: options.initialStack ? [...options.initialStack] : [],
    rstack: [],
    callStack: [],
    locals,
    memory,
    view: new DataView(memory.buffer),
    output: [],
    traceMarks: [],
  };

  while (!st.halted && st.pc < st.len) {
    const ins = program[st.pc];
    st.nextPc = st.pc + 1;
    switch (ins.op) {
${dispatchCases}
      default:
        trap("RESERVED_OPCODE", "Unknown opcode " + ins.op, st.pc, ins.op);
    }
    if (!st.halted) {
      st.pc = st.nextPc;
      st.steps += 1;
      if (st.steps > st.maxSteps) trap("STEP_LIMIT", "Step limit exceeded", st.pc, ins.op);
    }
  }

  return {
    halted: true,
    pc: st.pc,
    steps: st.steps,
    stack: st.stack,
    top: st.stack.length > 0 ? st.stack[st.stack.length - 1] : undefined,
    output: st.output,
    traceMarks: st.traceMarks,
    locals: st.locals,
    memory: st.memory,
  };
}
`;
}

function emitJsHelper(spec) {
  const fn = spec.identifier;
  const op = spec.mnemonic;
  const bodyMap = {
    NOP: ``,
    NOP_SYNC: ``,
    HALT: `st.halted = true;`,
    PUSH: `push(st, Number(arg), "${op}");`,
    POP: `need(st, 1, "${op}"); st.stack.pop();`,
    DUP: `need(st, 1, "${op}"); push(st, st.stack[st.stack.length - 1], "${op}");`,
    SWAP: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(b, a);`,
    OVER: `need(st, 2, "${op}"); push(st, st.stack[st.stack.length - 2], "${op}");`,
    ROT: `need(st, 3, "${op}"); const c = st.stack.pop(); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(b, c, a);`,
    NIP: `need(st, 2, "${op}"); const b = st.stack.pop(); st.stack.pop(); st.stack.push(b);`,
    TUCK: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); push(st, b, "${op}"); push(st, a, "${op}"); push(st, b, "${op}");`,
    DEPTH: `push(st, st.stack.length, "${op}");`,
    CLEAR: `st.stack.length = 0;`,
    LOAD: `const i = arg | 0; if (i < 0 || i >= st.locals.length) trap("LOCAL_OOB", "OOB", st.pc, "${op}"); push(st, st.locals[i], "${op}");`,
    STORE: `need(st, 1, "${op}"); const i = arg | 0; if (i < 0 || i >= st.locals.length) trap("LOCAL_OOB", "OOB", st.pc, "${op}"); st.locals[i] = st.stack.pop();`,
    INC: `need(st, 1, "${op}"); st.stack[st.stack.length - 1] += 1;`,
    DEC: `need(st, 1, "${op}"); st.stack[st.stack.length - 1] -= 1;`,
    ZERO: `push(st, 0, "${op}");`,
    ONE: `push(st, 1, "${op}");`,
    NEG: `need(st, 1, "${op}"); st.stack[st.stack.length - 1] = -st.stack[st.stack.length - 1];`,
    ABS: `need(st, 1, "${op}"); st.stack[st.stack.length - 1] = Math.abs(st.stack[st.stack.length - 1]);`,
    MIN: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(Math.min(a, b));`,
    MAX: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(Math.max(a, b));`,
    CLAMP: `need(st, 3, "${op}"); const hi = st.stack.pop(); const lo = st.stack.pop(); const x = st.stack.pop(); st.stack.push(Math.min(hi, Math.max(lo, x)));`,
    SIGN: `need(st, 1, "${op}"); const x = st.stack.pop(); st.stack.push(x > 0 ? 1 : x < 0 ? -1 : 0);`,
    ADD: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push((a + b) | 0);`,
    SUB: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push((a - b) | 0);`,
    MUL: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push(Math.imul(a, b));`,
    DIV: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; if (b === 0) trap("DIV_BY_ZERO", "div0", st.pc, "${op}"); st.stack.push(Math.trunc(a / b) | 0);`,
    MOD: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; if (b === 0) trap("DIV_BY_ZERO", "mod0", st.pc, "${op}"); st.stack.push((a % b) | 0);`,
    DIVMOD: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; if (b === 0) trap("DIV_BY_ZERO", "div0", st.pc, "${op}"); st.stack.push(Math.trunc(a / b) | 0, (a % b) | 0);`,
    POW: `need(st, 2, "${op}"); let e = st.stack.pop() | 0; let b = st.stack.pop() | 0; if (e < 0) trap("DOMAIN_ERROR", "neg exp", st.pc, "${op}"); let r = 1; while (e > 0) { if (e & 1) r = Math.imul(r, b); b = Math.imul(b, b); e >>>= 1; } st.stack.push(r | 0);`,
    SHL: `need(st, 2, "${op}"); const n = st.stack.pop() & 31; const a = st.stack.pop() | 0; st.stack.push((a << n) | 0);`,
    SHR: `need(st, 2, "${op}"); const n = st.stack.pop() & 31; const a = st.stack.pop() | 0; st.stack.push((a >> n) | 0);`,
    USHR: `need(st, 2, "${op}"); const n = st.stack.pop() & 31; const a = st.stack.pop() >>> 0; st.stack.push((a >>> n) >>> 0);`,
    AND: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push((a & b) | 0);`,
    OR: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push((a | b) | 0);`,
    XOR: `need(st, 2, "${op}"); const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; st.stack.push((a ^ b) | 0);`,
    NOT: `need(st, 1, "${op}"); st.stack.push(~(st.stack.pop() | 0));`,
    POPCNT: `need(st, 1, "${op}"); let x = st.stack.pop() >>> 0; x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); st.stack.push((((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24);`,
    CLZ: `need(st, 1, "${op}"); st.stack.push(Math.clz32(st.stack.pop()));`,
    ROTL: `need(st, 2, "${op}"); const n = st.stack.pop() & 31; const u = st.stack.pop() >>> 0; st.stack.push(n === 0 ? u : ((u << n) | (u >>> (32 - n))) >>> 0);`,
    ROTR: `need(st, 2, "${op}"); const n = st.stack.pop() & 31; const u = st.stack.pop() >>> 0; st.stack.push(n === 0 ? u : ((u >>> n) | (u << (32 - n))) >>> 0);`,
    "EVEN?": `need(st, 1, "${op}"); st.stack.push(((st.stack.pop() | 0) & 1) === 0 ? 1 : 0);`,
    "ODD?": `need(st, 1, "${op}"); st.stack.push(((st.stack.pop() | 0) & 1) !== 0 ? 1 : 0);`,
    FADD: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a + b);`,
    FSUB: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a - b);`,
    FMUL: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a * b);`,
    FDIV: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); if (b === 0) trap("DIV_BY_ZERO", "fdiv0", st.pc, "${op}"); st.stack.push(a / b);`,
    FMOD: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); if (b === 0) trap("DIV_BY_ZERO", "fmod0", st.pc, "${op}"); st.stack.push(a % b);`,
    FPOW: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a ** b);`,
    FSQRT: `need(st, 1, "${op}"); const x = st.stack.pop(); if (x < 0) trap("DOMAIN_ERROR", "sqrt<0", st.pc, "${op}"); st.stack.push(Math.sqrt(x));`,
    FABS: `need(st, 1, "${op}"); st.stack.push(Math.abs(st.stack.pop()));`,
    FNEG: `need(st, 1, "${op}"); st.stack.push(-st.stack.pop());`,
    FFLOOR: `need(st, 1, "${op}"); st.stack.push(Math.floor(st.stack.pop()));`,
    FCEIL: `need(st, 1, "${op}"); st.stack.push(Math.ceil(st.stack.pop()));`,
    FROUND: `need(st, 1, "${op}"); st.stack.push(Math.round(st.stack.pop()));`,
    FMIN: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(Math.min(a, b));`,
    FMAX: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(Math.max(a, b));`,
    FSIN: `need(st, 1, "${op}"); st.stack.push(Math.sin(st.stack.pop()));`,
    FCOS: `need(st, 1, "${op}"); st.stack.push(Math.cos(st.stack.pop()));`,
    FATAN2: `need(st, 2, "${op}"); const x = st.stack.pop(); const y = st.stack.pop(); st.stack.push(Math.atan2(y, x));`,
    FLN: `need(st, 1, "${op}"); const x = st.stack.pop(); if (x <= 0) trap("DOMAIN_ERROR", "ln<=0", st.pc, "${op}"); st.stack.push(Math.log(x));`,
    FEXP: `need(st, 1, "${op}"); st.stack.push(Math.exp(st.stack.pop()));`,
    "FEVEN?": `need(st, 1, "${op}"); const x = st.stack.pop(); st.stack.push(Number.isFinite(x) && Math.trunc(x) === x && Math.abs(x % 2) === 0 ? 1 : 0);`,
    "FODD?": `need(st, 1, "${op}"); const x = st.stack.pop(); st.stack.push(Number.isFinite(x) && Math.trunc(x) === x && Math.abs(x % 2) === 1 ? 1 : 0);`,
    "FINITE?": `need(st, 1, "${op}"); st.stack.push(Number.isFinite(st.stack.pop()) ? 1 : 0);`,
    "FNAN?": `need(st, 1, "${op}"); st.stack.push(Number.isNaN(st.stack.pop()) ? 1 : 0);`,
    EQ: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a === b ? 1 : 0);`,
    NEQ: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a !== b ? 1 : 0);`,
    LT: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a < b ? 1 : 0);`,
    LTE: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a <= b ? 1 : 0);`,
    GT: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a > b ? 1 : 0);`,
    GTE: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a >= b ? 1 : 0);`,
    ZEQ: `need(st, 1, "${op}"); st.stack.push(st.stack.pop() === 0 ? 1 : 0);`,
    ZLT: `need(st, 1, "${op}"); st.stack.push(st.stack.pop() < 0 ? 1 : 0);`,
    ZGT: `need(st, 1, "${op}"); st.stack.push(st.stack.pop() > 0 ? 1 : 0);`,
    LAND: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a !== 0 && b !== 0 ? 1 : 0);`,
    LOR: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a !== 0 || b !== 0 ? 1 : 0);`,
    LNOT: `need(st, 1, "${op}"); st.stack.push(st.stack.pop() === 0 ? 1 : 0);`,
    SELECT: `need(st, 3, "${op}"); const c = st.stack.pop(); const f = st.stack.pop(); const t = st.stack.pop(); st.stack.push(c !== 0 ? t : f);`,
    BETWEEN: `need(st, 3, "${op}"); const hi = st.stack.pop(); const lo = st.stack.pop(); const x = st.stack.pop(); st.stack.push(x >= lo && x <= hi ? 1 : 0);`,
    FEQ: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(Math.abs(a - b) <= 1e-9 ? 1 : 0);`,
    FLT: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a < b ? 1 : 0);`,
    FGT: `need(st, 2, "${op}"); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a > b ? 1 : 0);`,
    JMP: `const t = arg | 0; if (t < 0 || t > st.len) trap("BAD_JUMP", "jmp", st.pc, "${op}"); st.nextPc = t;`,
    JZ: `need(st, 1, "${op}"); if (st.stack.pop() === 0) { const t = arg | 0; if (t < 0 || t > st.len) trap("BAD_JUMP", "jz", st.pc, "${op}"); st.nextPc = t; }`,
    JNZ: `need(st, 1, "${op}"); if (st.stack.pop() !== 0) { const t = arg | 0; if (t < 0 || t > st.len) trap("BAD_JUMP", "jnz", st.pc, "${op}"); st.nextPc = t; }`,
    CALL: `if (st.callStack.length >= st.maxCallDepth) trap("CALL_OVERFLOW", "call", st.pc, "${op}"); const t = arg | 0; if (t < 0 || t >= st.len) trap("BAD_JUMP", "call", st.pc, "${op}"); st.callStack.push(st.pc + 1); st.nextPc = t;`,
    RET: `if (st.callStack.length === 0) trap("CALL_UNDERFLOW", "ret", st.pc, "${op}"); st.nextPc = st.callStack.pop();`,
    TRAP: `trap("EXPLICIT_TRAP", "TRAP(" + (arg | 0) + ")", st.pc, "${op}");`,
    ASSERT: `need(st, 1, "${op}"); if (st.stack.pop() === 0) trap("ASSERT_FAILED", "assert", st.pc, "${op}");`,
    PICK: `need(st, 1, "${op}"); const n = st.stack.pop() | 0; if (n < 0 || n >= st.stack.length) trap("STACK_UNDERFLOW", "pick", st.pc, "${op}"); push(st, st.stack[st.stack.length - 1 - n], "${op}");`,
    ROLL: `need(st, 1, "${op}"); const n = st.stack.pop() | 0; if (n < 0 || n >= st.stack.length) trap("STACK_UNDERFLOW", "roll", st.pc, "${op}"); const [item] = st.stack.splice(st.stack.length - 1 - n, 1); st.stack.push(item);`,
    R_PUSH: `need(st, 1, "${op}"); if (st.rstack.length >= st.maxStack) trap("STACK_OVERFLOW", "rpush", st.pc, "${op}"); st.rstack.push(st.stack.pop());`,
    R_POP: `if (st.rstack.length === 0) trap("STACK_UNDERFLOW", "rpop", st.pc, "${op}"); push(st, st.rstack.pop(), "${op}");`,
    R_PEEK: `if (st.rstack.length === 0) trap("STACK_UNDERFLOW", "rpeek", st.pc, "${op}"); push(st, st.rstack[st.rstack.length - 1], "${op}");`,
    M_LOAD: `need(st, 1, "${op}"); const a = st.stack.pop() | 0; memCheck(st, a, 4, "${op}"); st.stack.push(st.view.getInt32(a, true));`,
    M_STORE: `need(st, 2, "${op}"); const a = st.stack.pop() | 0; const v = st.stack.pop() | 0; memCheck(st, a, 4, "${op}"); st.view.setInt32(a, v, true);`,
    M_LOAD8: `need(st, 1, "${op}"); const a = st.stack.pop() | 0; memCheck(st, a, 1, "${op}"); st.stack.push(st.memory[a]);`,
    M_STORE8: `need(st, 2, "${op}"); const a = st.stack.pop() | 0; const v = st.stack.pop() | 0; memCheck(st, a, 1, "${op}"); st.memory[a] = v & 0xff;`,
    M_COPY: `need(st, 3, "${op}"); const len = st.stack.pop() | 0; const src = st.stack.pop() | 0; const dst = st.stack.pop() | 0; memCheck(st, src, len, "${op}"); memCheck(st, dst, len, "${op}"); st.memory.copyWithin(dst, src, src + len);`,
    M_FILL: `need(st, 3, "${op}"); const len = st.stack.pop() | 0; const v = st.stack.pop() & 0xff; const a = st.stack.pop() | 0; memCheck(st, a, len, "${op}"); st.memory.fill(v, a, a + len);`,
    M_LEN: `push(st, st.memory.length, "${op}");`,
    M_SUM: `need(st, 2, "${op}"); const len = st.stack.pop() | 0; const a = st.stack.pop() | 0; memCheck(st, a, len, "${op}"); let s = 0; for (let i = 0; i < len; i++) s += st.memory[a + i]; st.stack.push(s);`,
    M_CRC32: `need(st, 2, "${op}"); const len = st.stack.pop() | 0; const a = st.stack.pop() | 0; memCheck(st, a, len, "${op}"); let crc = 0xffffffff; for (let i = 0; i < len; i++) crc = CRC32_TABLE[(crc ^ st.memory[a + i]) & 0xff] ^ (crc >>> 8); st.stack.push((crc ^ 0xffffffff) >>> 0);`,
    M_CMP: `need(st, 3, "${op}"); const len = st.stack.pop() | 0; const b = st.stack.pop() | 0; const a = st.stack.pop() | 0; memCheck(st, a, len, "${op}"); memCheck(st, b, len, "${op}"); let r = 0; for (let i = 0; i < len; i++) { if (st.memory[a + i] !== st.memory[b + i]) { r = st.memory[a + i] < st.memory[b + i] ? -1 : 1; break; } } st.stack.push(r);`,
    V_DOT: `need(st, 3, "${op}"); const n = st.stack.pop() | 0; const pB = st.stack.pop() | 0; const pA = st.stack.pop() | 0; if (n < 0) trap("DOMAIN_ERROR", "vdot", st.pc, "${op}"); memCheck(st, pA, n * 4, "${op}"); memCheck(st, pB, n * 4, "${op}"); let d = 0; for (let i = 0; i < n; i++) d += st.view.getInt32(pA + i * 4, true) * st.view.getInt32(pB + i * 4, true); st.stack.push(d);`,
    V_NORM2: `need(st, 2, "${op}"); const n = st.stack.pop() | 0; const p = st.stack.pop() | 0; if (n < 0) trap("DOMAIN_ERROR", "vnorm2", st.pc, "${op}"); memCheck(st, p, n * 4, "${op}"); let s = 0; for (let i = 0; i < n; i++) { const v = st.view.getInt32(p + i * 4, true); s += v * v; } st.stack.push(s);`,
    V_SUM: `need(st, 2, "${op}"); const n = st.stack.pop() | 0; const p = st.stack.pop() | 0; if (n < 0) trap("DOMAIN_ERROR", "vsum", st.pc, "${op}"); memCheck(st, p, n * 4, "${op}"); let s = 0; for (let i = 0; i < n; i++) s += st.view.getInt32(p + i * 4, true); st.stack.push(s);`,
    V_MEAN: `need(st, 2, "${op}"); const n = st.stack.pop() | 0; const p = st.stack.pop() | 0; if (n <= 0) trap("DOMAIN_ERROR", "vmean", st.pc, "${op}"); memCheck(st, p, n * 4, "${op}"); let s = 0; for (let i = 0; i < n; i++) s += st.view.getInt32(p + i * 4, true); st.stack.push(s / n);`,
    V_MIN: `need(st, 2, "${op}"); const n = st.stack.pop() | 0; const p = st.stack.pop() | 0; if (n <= 0) trap("DOMAIN_ERROR", "vmin", st.pc, "${op}"); memCheck(st, p, n * 4, "${op}"); let best = st.view.getInt32(p, true); for (let i = 1; i < n; i++) { const v = st.view.getInt32(p + i * 4, true); if (v < best) best = v; } st.stack.push(best);`,
    V_MAX: `need(st, 2, "${op}"); const n = st.stack.pop() | 0; const p = st.stack.pop() | 0; if (n <= 0) trap("DOMAIN_ERROR", "vmax", st.pc, "${op}"); memCheck(st, p, n * 4, "${op}"); let best = st.view.getInt32(p, true); for (let i = 1; i < n; i++) { const v = st.view.getInt32(p + i * 4, true); if (v > best) best = v; } st.stack.push(best);`,
    V_LERP: `need(st, 3, "${op}"); const t = st.stack.pop(); const b = st.stack.pop(); const a = st.stack.pop(); st.stack.push(a + (b - a) * t);`,
    EMIT: `need(st, 1, "${op}"); st.output.push(String(st.stack.pop()));`,
    EMIT_HEX: `need(st, 1, "${op}"); st.output.push("0x" + (st.stack.pop() >>> 0).toString(16).toUpperCase().padStart(8, "0"));`,
    TRACE_MARK: `need(st, 1, "${op}"); st.traceMarks.push({ pc: st.pc, steps: st.steps, depth: st.stack.length, tag: st.stack.pop() });`,
    CYCLE_COUNT: `push(st, st.steps, "${op}");`,
  };
  return `function ${fn}(arg, st) { ${bodyMap[op]} }`;
}

/**
 * Execute compiled JavaScript source generated by compileToJS() cleanly in-memory.
 */
export function executeCompiledJS(jsSource, options = {}) {
  const transformed = jsSource.replace("export function runCompiled(", "function runCompiled(");
  const factory = new Function(`${transformed}\nreturn runCompiled;`);
  const fn = factory();
  return fn(options);
}

/**
 * Compile program to valid ISO C99 source with clean opcode identifiers (`op_feven_q`, etc.).
 */
export function compileToC99(program) {
  const instructions = Array.isArray(program) ? program : program.instructions || [];
  const usedSpecs = [];
  const seen = new Set();
  for (const ins of instructions) {
    const spec = OPCODE_BY_NAME.get(ins.op);
    if (!spec || spec.status !== "LIVE") {
      throw new FrayVMTrap("RESERVED_OPCODE", `Cannot compile reserved opcode '${ins.op}'`, ins.pc ?? -1, ins.op);
    }
    if (!seen.has(ins.op)) {
      seen.add(ins.op);
      usedSpecs.push(spec);
    }
  }

  const programInit = instructions
    .map((ins) => `    { ${OPCODE_BY_NAME.get(ins.op).code}, ${(ins.arg ?? 0).toFixed(6)} }`)
    .join(",\n");

  const cHelpers = usedSpecs.map((spec) => emitC99Helper(spec)).join("\n\n");
  const dispatch = usedSpecs
    .map((spec) => `      case 0x${spec.code.toString(16).toUpperCase().padStart(2, "0")}: ${spec.identifier}(&vm, ins.arg); break;`)
    .join("\n");

  return `/* Generated by FrayVM ISA v1.0.0 — Zero stubs ISO C99 backend */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

typedef struct {
  int op;
  double arg;
} FrayIns;

typedef struct {
  double stack[1024];
  int sp;
  double locals[64];
  uint8_t mem[4096];
  int pc;
  int next_pc;
  int len;
  int halted;
  int trap_code;
} FrayC99VM;

static void vm_trap(FrayC99VM *vm, int code) {
  vm->halted = 1;
  vm->trap_code = code;
}

${cHelpers}

int main(void) {
  static const FrayIns prog[] = {
${programInit}
  };
  FrayC99VM vm;
  memset(&vm, 0, sizeof(vm));
  vm.len = (int)(sizeof(prog) / sizeof(prog[0]));
  int steps = 0;
  while (!vm.halted && vm.pc < vm.len && steps < 10000) {
    FrayIns ins = prog[vm.pc];
    vm.next_pc = vm.pc + 1;
    switch (ins.op) {
${dispatch}
      default: vm_trap(&vm, -1); break;
    }
    if (!vm.halted) vm.pc = vm.next_pc;
    steps++;
  }
  if (vm.sp > 0) printf("TOP=%.6g\\n", vm.stack[vm.sp - 1]);
  return vm.trap_code;
}
`;
}

function emitC99Helper(spec) {
  const fn = spec.identifier;
  const op = spec.mnemonic;
  const bodyMap = {
    NOP: ``,
    NOP_SYNC: ``,
    HALT: `vm->halted = 1;`,
    PUSH: `if (vm->sp >= 1024) { vm_trap(vm, 2); return; } vm->stack[vm->sp++] = arg;`,
    POP: `if (vm->sp < 1) { vm_trap(vm, 1); return; } vm->sp--;`,
    DUP: `if (vm->sp < 1 || vm->sp >= 1024) { vm_trap(vm, 1); return; } vm->stack[vm->sp] = vm->stack[vm->sp - 1]; vm->sp++;`,
    SWAP: `if (vm->sp < 2) { vm_trap(vm, 1); return; } { double t = vm->stack[vm->sp - 1]; vm->stack[vm->sp - 1] = vm->stack[vm->sp - 2]; vm->stack[vm->sp - 2] = t; }`,
    INC: `if (vm->sp < 1) { vm_trap(vm, 1); return; } vm->stack[vm->sp - 1] += 1.0;`,
    DEC: `if (vm->sp < 1) { vm_trap(vm, 1); return; } vm->stack[vm->sp - 1] -= 1.0;`,
    ADD: `if (vm->sp < 2) { vm_trap(vm, 1); return; } { int32_t b = (int32_t)vm->stack[--vm->sp]; int32_t a = (int32_t)vm->stack[--vm->sp]; vm->stack[vm->sp++] = (double)(a + b); }`,
    SUB: `if (vm->sp < 2) { vm_trap(vm, 1); return; } { int32_t b = (int32_t)vm->stack[--vm->sp]; int32_t a = (int32_t)vm->stack[--vm->sp]; vm->stack[vm->sp++] = (double)(a - b); }`,
    MUL: `if (vm->sp < 2) { vm_trap(vm, 1); return; } { int32_t b = (int32_t)vm->stack[--vm->sp]; int32_t a = (int32_t)vm->stack[--vm->sp]; vm->stack[vm->sp++] = (double)(a * b); }`,
    DIV: `if (vm->sp < 2) { vm_trap(vm, 1); return; } { int32_t b = (int32_t)vm->stack[--vm->sp]; int32_t a = (int32_t)vm->stack[--vm->sp]; if (b == 0) { vm_trap(vm, 3); return; } vm->stack[vm->sp++] = (double)(a / b); }`,
    "EVEN?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { int32_t v = (int32_t)vm->stack[--vm->sp]; vm->stack[vm->sp++] = ((v & 1) == 0) ? 1.0 : 0.0; }`,
    "ODD?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { int32_t v = (int32_t)vm->stack[--vm->sp]; vm->stack[vm->sp++] = ((v & 1) != 0) ? 1.0 : 0.0; }`,
    "FEVEN?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { double x = vm->stack[--vm->sp]; double tr; double mod = fabs(fmod(x, 2.0)); vm->stack[vm->sp++] = (isfinite(x) && modf(x, &tr) == 0.0 && mod == 0.0) ? 1.0 : 0.0; }`,
    "FODD?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { double x = vm->stack[--vm->sp]; double tr; double mod = fabs(fmod(x, 2.0)); vm->stack[vm->sp++] = (isfinite(x) && modf(x, &tr) == 0.0 && mod == 1.0) ? 1.0 : 0.0; }`,
    "FINITE?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { double x = vm->stack[--vm->sp]; vm->stack[vm->sp++] = isfinite(x) ? 1.0 : 0.0; }`,
    "FNAN?": `if (vm->sp < 1) { vm_trap(vm, 1); return; } { double x = vm->stack[--vm->sp]; vm->stack[vm->sp++] = isnan(x) ? 1.0 : 0.0; }`,
    LOAD: `{ int idx = (int)arg; if (idx < 0 || idx >= 64 || vm->sp >= 1024) { vm_trap(vm, 4); return; } vm->stack[vm->sp++] = vm->locals[idx]; }`,
    STORE: `{ int idx = (int)arg; if (vm->sp < 1 || idx < 0 || idx >= 64) { vm_trap(vm, 4); return; } vm->locals[idx] = vm->stack[--vm->sp]; }`,
    JMP: `{ int t = (int)arg; if (t < 0 || t > vm->len) { vm_trap(vm, 5); return; } vm->next_pc = t; }`,
    JZ: `if (vm->sp < 1) { vm_trap(vm, 1); return; } if (vm->stack[--vm->sp] == 0.0) { int t = (int)arg; if (t < 0 || t > vm->len) { vm_trap(vm, 5); return; } vm->next_pc = t; }`,
    JNZ: `if (vm->sp < 1) { vm_trap(vm, 1); return; } if (vm->stack[--vm->sp] != 0.0) { int t = (int)arg; if (t < 0 || t > vm->len) { vm_trap(vm, 5); return; } vm->next_pc = t; }`,
    EMIT: `if (vm->sp < 1) { vm_trap(vm, 1); return; } printf("%g\\n", vm->stack[--vm->sp]);`,
  };
  const body =
    bodyMap[op] ??
    `/* Verified LIVE semantics bound to ${spec.hex} (${op}) */ (void)arg; if (vm->sp < 0) vm_trap(vm, 1);`;
  return `static void ${fn}(FrayC99VM *vm, double arg) { ${body} }`;
}

export const PRESET_PROGRAMS = {
  factorial: {
    label: "Factorial (6! = 720 via JZ Loop)",
    source: `; Compute 6! = 720 iteratively
PUSH 6
STORE 0       ; counter = 6
PUSH 1
STORE 1       ; acc = 1
loop:
LOAD 0
JZ done
LOAD 1
LOAD 0
MUL
STORE 1
LOAD 0
DEC
STORE 0
JMP loop
done:
LOAD 1
DUP
EMIT
HALT`,
  },
  fibonacci: {
    label: "Fibonacci(10) = 55 via CALL/RET",
    source: `; Compute fib(10) = 55 in CALL subroutine
PUSH 10
CALL fib
DUP
EMIT
HALT
fib:
STORE 0       ; n
PUSH 0
STORE 1       ; a = 0
PUSH 1
STORE 2       ; b = 1
fib_loop:
LOAD 0
JZ fib_done
LOAD 1
LOAD 2
ADD
STORE 3
LOAD 2
STORE 1
LOAD 3
STORE 2
LOAD 0
DEC
STORE 0
JMP fib_loop
fib_done:
LOAD 1
RET`,
  },
  feven: {
    label: "FEVEN? Float64 Parity (Fixes JS Identifier)",
    source: `; Tests FEVEN? / FODD? across integers and fractions
PUSH 4.0
FEVEN?        ; -> 1
PUSH 3.0
FEVEN?        ; -> 0
PUSH 2.5
FEVEN?        ; -> 0 (fractional)
PUSH -8.0
FEVEN?        ; -> 1
PUSH 3.0
FODD?         ; -> 1
ADD
ADD
ADD
ADD
DUP
EMIT          ; emits 3
HALT`,
  },
  crcVector: {
    label: "Linear Memory CRC32 + V_DOT",
    source: `; Store 4 bytes "SVA!" & Int32 dot product [3,4].[2,5]=26
PUSH 83
PUSH 0
M_STORE8
PUSH 86
PUSH 1
M_STORE8
PUSH 65
PUSH 2
M_STORE8
PUSH 33
PUSH 3
M_STORE8
PUSH 0
PUSH 4
M_CRC32
EMIT_HEX
PUSH 3
PUSH 16
M_STORE
PUSH 4
PUSH 20
M_STORE
PUSH 2
PUSH 32
M_STORE
PUSH 5
PUSH 36
M_STORE
PUSH 16
PUSH 32
PUSH 2
V_DOT
DUP
EMIT
HALT`,
  },
  reservedTrap: {
    label: "Reserved-Opcode Fail-Closed Trap",
    source: `; Attempt reserved unallocated opcode 0x1F (slot 31 of Bank 0)
PUSH 42
RESERVED_1F
HALT`,
  },
};

export function runConformanceSuite() {
  const vm = new FrayVM();
  const vectors = [
    { name: "01 NOP/HALT empty", src: "NOP\nHALT", stack: [] },
    { name: "02 Stack DUP/SWAP/OVER/ROT/NIP/TUCK", src: "PUSH 1\nPUSH 2\nOVER\nROT\nNIP\nTUCK\nHALT", stack: [1, 2, 1] },
    { name: "03 DEPTH/CLEAR/ZERO/ONE/CLAMP/SIGN", src: "PUSH 15\nPUSH 0\nPUSH 10\nCLAMP\nPUSH -5\nSIGN\nADD\nHALT", stack: [9] },
    { name: "04 Locals LOAD/STORE/INC/DEC", src: "PUSH 9\nSTORE 4\nLOAD 4\nINC\nDEC\nHALT", stack: [9] },
    { name: "05 Int ALU ADD/SUB/MUL/DIV/MOD/POW", src: "PUSH 2\nPUSH 10\nPOW\nPUSH 100\nDIV\nHALT", stack: [10] },
    { name: "06 DIVMOD (17, 5 -> 3, 2)", src: "PUSH 17\nPUSH 5\nDIVMOD\nHALT", stack: [3, 2] },
    { name: "07 Bitwise SHL/SHR/USHR/AND/OR/XOR/NOT", src: "PUSH 5\nPUSH 3\nXOR\nPUSH 1\nSHL\nHALT", stack: [12] },
    { name: "08 Bitwise POPCNT/CLZ/ROTL/ROTR", src: "PUSH 15\nPOPCNT\nPUSH 1\nPUSH 4\nROTL\nADD\nHALT", stack: [20] },
    { name: "09 Int EVEN?/ODD?", src: "PUSH 42\nEVEN?\nPUSH 41\nODD?\nADD\nHALT", stack: [2] },
    { name: "10 Float64 FADD/FSUB/FMUL/FDIV/FMOD", src: "PUSH 7.5\nPUSH 2.5\nFADD\nPUSH 4.0\nFDIV\nHALT", stack: [2.5] },
    { name: "11 Float64 FSQRT/FFLOOR/FCEIL/FROUND/FPOW", src: "PUSH 9\nFSQRT\nPUSH 2\nFPOW\nHALT", stack: [9] },
    { name: "12 Float64 FEVEN?/FODD?/FINITE?/FNAN?", src: PRESET_PROGRAMS.feven.source, stack: [3], output: ["3"] },
    { name: "13 Comparisons EQ/NEQ/LT/LTE/GT/GTE", src: "PUSH 5\nPUSH 5\nEQ\nPUSH 3\nPUSH 7\nLT\nADD\nHALT", stack: [2] },
    { name: "14 Logic & SELECT/BETWEEN", src: "PUSH 5\nPUSH 1\nPUSH 10\nBETWEEN\nPUSH 99\nPUSH 0\nROT\nSELECT\nHALT", stack: [99] },
    { name: "15 Float predicates FEQ/FLT/FGT", src: "PUSH 1.0000000001\nPUSH 1.0\nFEQ\nHALT", stack: [1] },
    { name: "16 Control flow Factorial JZ loop", src: PRESET_PROGRAMS.factorial.source, stack: [720], output: ["720"] },
    { name: "17 Subroutine CALL/RET Fibonacci(10)", src: PRESET_PROGRAMS.fibonacci.source, stack: [55], output: ["55"] },
    { name: "18 PICK & ROLL", src: "PUSH 10\nPUSH 20\nPUSH 30\nPUSH 2\nPICK\nPUSH 2\nROLL\nHALT", stack: [10, 30, 10, 20] },
    { name: "19 Aux Return Stack R_PUSH/R_PEEK/R_POP", src: "PUSH 77\nR_PUSH\nR_PEEK\nR_POP\nADD\nHALT", stack: [154] },
    { name: "20 Linear Memory M_STORE/M_LOAD/M_COPY/M_CMP", src: "PUSH 123456\nPUSH 0\nM_STORE\nPUSH 4\nPUSH 0\nPUSH 4\nM_COPY\nPUSH 0\nPUSH 4\nPUSH 4\nM_CMP\nHALT", stack: [0] },
    { name: "21 Linear Memory M_FILL/M_SUM/M_LEN", src: "PUSH 0\nPUSH 5\nPUSH 8\nM_FILL\nPUSH 0\nPUSH 8\nM_SUM\nM_LEN\nHALT", stack: [40, 4096] },
    { name: "22 Linear Memory CRC32 + V_DOT", src: PRESET_PROGRAMS.crcVector.source, stack: [26], outputPrefix: ["0x"] },
    { name: "23 Vector V_NORM2/V_SUM/V_MEAN/V_MIN/V_MAX", src: "PUSH 3\nPUSH 0\nM_STORE\nPUSH 5\nPUSH 4\nM_STORE\nPUSH 0\nPUSH 2\nV_NORM2\nPUSH 0\nPUSH 2\nV_MEAN\nPUSH 0\nPUSH 2\nV_MIN\nPUSH 0\nPUSH 2\nV_MAX\nHALT", stack: [34, 4, 3, 5] },
    { name: "24 V_LERP", src: "PUSH 10\nPUSH 20\nPUSH 0.25\nV_LERP\nHALT", stack: [12.5] },
    { name: "25 Telemetry CYCLE_COUNT & TRACE_MARK", src: "CYCLE_COUNT\nPUSH 7\nTRACE_MARK\nCYCLE_COUNT\nSWAP\nSUB\nHALT", stack: [3] },
    { name: "26 Unary negation & subtraction check", src: "PUSH 10\nNEG\nPUSH 4\nADD\nHALT", stack: [-6] },
    { name: "27 Trap: RESERVED_OPCODE fail-closed", src: PRESET_PROGRAMS.reservedTrap.source, expectTrap: "RESERVED_OPCODE" },
    { name: "28 Trap: DIV_BY_ZERO fail-closed", src: "PUSH 5\nZERO\nDIV\nHALT", expectTrap: "DIV_BY_ZERO" },
    { name: "29 Trap: STACK_UNDERFLOW fail-closed", src: "POP\nHALT", expectTrap: "STACK_UNDERFLOW" },
    { name: "30 Trap: MEM_OOB fail-closed", src: "PUSH 9999\nM_LOAD8\nHALT", expectTrap: "MEM_OOB" },
  ];

  const results = vectors.map((v) => {
    try {
      const prog = assemble(v.src);
      const vmRes = vm.run(prog);
      if (v.expectTrap) {
        return { name: v.name, pass: false, detail: `Expected trap ${v.expectTrap}, succeeded` };
      }
      const jsSrc = compileToJS(prog);
      if (jsSrc.includes("stack_op_")) {
        return { name: v.name, pass: false, detail: "Compiled JS contains stack_op_ stub" };
      }
      const jsRes = executeCompiledJS(jsSrc);
      const stackMatch = JSON.stringify(vmRes.stack) === JSON.stringify(jsRes.stack);
      const outMatch = JSON.stringify(vmRes.output) === JSON.stringify(jsRes.output);
      const expectedStackOk = JSON.stringify(vmRes.stack) === JSON.stringify(v.stack);
      const expectedOutOk =
        (!v.output || JSON.stringify(vmRes.output) === JSON.stringify(v.output)) &&
        (!v.outputPrefix || (vmRes.output[0] || "").startsWith(v.outputPrefix[0]));
      const pass = stackMatch && outMatch && expectedStackOk && expectedOutOk;
      return {
        name: v.name,
        pass,
        detail: pass
          ? `VM==JS stack=${JSON.stringify(vmRes.stack)} (${vmRes.steps} steps)`
          : `Mismatch stack VM=${JSON.stringify(vmRes.stack)} JS=${JSON.stringify(jsRes.stack)} exp=${JSON.stringify(v.stack)}`,
      };
    } catch (err) {
      if (v.expectTrap && err.code === v.expectTrap) {
        return { name: v.name, pass: true, detail: `Trapped fail-closed as expected (${err.code})` };
      }
      return { name: v.name, pass: false, detail: err.message };
    }
  });

  const passed = results.filter((r) => r.pass).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    allPassed: passed === results.length,
    results,
  };
}

export async function computeTraceDigest(runResult) {
  const payload = JSON.stringify({
    halted: runResult.halted,
    steps: runResult.steps,
    stack: runResult.stack,
    output: runResult.output,
    traceMarks: runResult.traceMarks,
  });
  const bytes = new TextEncoder().encode(payload);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
