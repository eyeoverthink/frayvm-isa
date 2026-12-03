# FrayVM ISA v1.0.0 — 8-Bank (256-Slot) Stack VM & JS/C99 Compiler

[![CI](https://github.com/eyeoverthink/frayvm-isa/actions/workflows/ci.yml/badge.svg)](https://github.com/eyeoverthink/frayvm-isa/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Zero-dependency deterministic 8-bank (`0x00..0xFF`, 256-slot) stack virtual machine, textual assembler (`assemble` / `disassemble`), zero-stub JavaScript and ISO C99 backend compilers (`compileToJS` / `compileToC99`), and WebCrypto SHA-256 trace digest workbench.

- **Live 100% Offline Workbench:** https://eyeoverthink.github.io/frayvm-isa/
- **Repository:** https://github.com/eyeoverthink/frayvm-isa (`v1.0.0`, Apache-2.0)

## What Was Hardened (From Audited Prototype to `GREEN`)

1. **Zero `stack_op_*` Stubs:** Every `LIVE` opcode implements deterministic execution semantics in `FrayVM` and emits real executable helpers in `compileToJS()` and `compileToC99()`.
2. **Valid Identifiers Everywhere:** Predicate mnemonics (`FEVEN?`, `FODD?`, `EVEN?`, `ODD?`, `FINITE?`, `FNAN?`) compile cleanly to valid JS/C99 identifiers (`op_feven_q`, `op_fodd_q`, `op_even_q`, `op_finite_q`, `op_fnan_q`) verified against `/^[a-zA-Z_][a-zA-Z0-9_]*$/`.
3. **Fail-Closed Reserved Slots:** Unallocated bank slots are explicitly labeled `RESERVED` (`RESERVED_1F`, etc.) and trap deterministically (`FrayVMTrap: RESERVED_OPCODE`) at execution and compile time.
4. **Editable Assembly REPL & VM==CompiledJS Parity:** Includes interactive label-supporting assembler, 5 preset programs (`Factorial`, `Fibonacci`, `FEVEN? Float Parity`, `Memory CRC32 + V_DOT`, `Reserved-Opcode Trap`), live C99 emitter, and a `30/30` conformance test runner.
5. **100% Offline Static Assets:** Zero Google Fonts, zero external CDNs, and zero runtime network calls.

## 8-Bank ISA Layout (`0x00..0xFF`)

| Bank | Range | Domain | Live Opcodes |
| :---: | --- | --- | --- |
| `0` | `0x00..0x1F` | Core Stack & Constants | `NOP`, `HALT`, `PUSH`, `POP`, `DUP`, `SWAP`, `OVER`, `ROT`, `NIP`, `TUCK`, `DEPTH`, `CLEAR`, `LOAD`, `STORE`, `INC`, `DEC`, `ZERO`, `ONE`, `NEG`, `ABS`, `MIN`, `MAX`, `CLAMP`, `SIGN` |
| `1` | `0x20..0x3F` | Integer & Bitwise ALU | `ADD`, `SUB`, `MUL`, `DIV`, `MOD`, `DIVMOD`, `POW`, `SHL`, `SHR`, `USHR`, `AND`, `OR`, `XOR`, `NOT`, `POPCNT`, `CLZ`, `ROTL`, `ROTR`, `EVEN?`, `ODD?` |
| `2` | `0x40..0x5F` | Float64 Math | `FADD`, `FSUB`, `FMUL`, `FDIV`, `FMOD`, `FPOW`, `FSQRT`, `FABS`, `FNEG`, `FFLOOR`, `FCEIL`, `FROUND`, `FMIN`, `FMAX`, `FSIN`, `FCOS`, `FATAN2`, `FLN`, `FEXP`, `FEVEN?`, `FODD?`, `FINITE?`, `FNAN?` |
| `3` | `0x60..0x7F` | Comparisons & Predicates | `EQ`, `NEQ`, `LT`, `LTE`, `GT`, `GTE`, `ZEQ`, `ZLT`, `ZGT`, `LAND`, `LOR`, `LNOT`, `SELECT`, `BETWEEN`, `FEQ`, `FLT`, `FGT` |
| `4` | `0x80..0x9F` | Control Flow & Call Frame | `JMP`, `JZ`, `JNZ`, `CALL`, `RET`, `TRAP`, `ASSERT`, `PICK`, `ROLL`, `R_PUSH`, `R_POP`, `R_PEEK` |
| `5` | `0xA0..0xBF` | Linear Memory (`4096 B`) | `M_LOAD`, `M_STORE`, `M_LOAD8`, `M_STORE8`, `M_COPY`, `M_FILL`, `M_LEN`, `M_SUM`, `M_CRC32`, `M_CMP` |
| `6` | `0xC0..0xDF` | Vector & Stats | `V_DOT`, `V_NORM2`, `V_SUM`, `V_MEAN`, `V_MIN`, `V_MAX`, `V_LERP` |
| `7` | `0xE0..0xFF` | Telemetry & Trace | `EMIT`, `EMIT_HEX`, `TRACE_MARK`, `CYCLE_COUNT`, `NOP_SYNC` |

## Quick Start

```bash
npm test
```

## License

Apache-2.0 — see [LICENSE](LICENSE).
