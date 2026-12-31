/** Assembles the test game: an NES ROM with a new dark backdrop shade every frame, grey while A or B is held. */

const PRG_START = 0xc0_00;
const PRG_SIZE = 0x40_00;
const CHR_SIZE = 0x20_00;

export const testRom = () => {
  const code = [];
  const labels = {};
  const jumps = [];
  const label = (name) => {
    labels[name] = PRG_START + code.length;
  };
  const branch = (opcode, name) => {
    jumps.push({ at: code.length + 1, name, relative: true });
    code.push(opcode, 0);
  };
  const absolute = (opcode, name) => {
    jumps.push({ at: code.length + 1, name, relative: false });
    code.push(opcode, 0, 0);
  };

  label("reset");
  // oxfmt-ignore
  code.push(
    0x78, 0xd8, // SEI, CLD
    0xa2, 0xff, 0x9a, // stack at $01FF
    0xa9, 0, 0x8d, 0x00, 0x20, 0x8d, 0x01, 0x20, 0x85, 0, // picture off, shade 0
  );
  for (const wait of ["warmUp1", "warmUp2"]) {
    label(wait);
    code.push(0x2c, 0x02, 0x20); // BIT PPUSTATUS
    branch(0x10, wait);
  }
  code.push(0xa9, 0x80, 0x8d, 0x00, 0x20); // interrupt on every frame
  label("idle");
  absolute(0x4c, "idle");

  label("frame");
  // oxfmt-ignore
  code.push(
    0xa9, 1, 0x8d, 0x16, 0x40, 0xa9, 0, 0x8d, 0x16, 0x40, // latch the controller
    0xe6, 0, 0xa5, 0, 0xc9, 5, // next shade
  );
  branch(0x90, "shadeOk");
  code.push(0xa9, 0, 0x85, 0);
  label("shadeOk");
  code.push(0xa6, 0); // LDX shade
  absolute(0xbd, "shades");
  // oxfmt-ignore
  code.push(
    0xa8, // TAY
    0xad, 0x16, 0x40, 0x0d, 0x16, 0x40, 0x29, 1, // A or B
  );
  branch(0xf0, "released");
  code.push(0xa0, 0x00); // grey
  label("released");
  // oxfmt-ignore
  code.push(
    0xad, 0x02, 0x20, 0xa9, 0x3f, 0x8d, 0x06, 0x20, 0xa9, 0, 0x8d, 0x06, 0x20, // palette address
    0x8c, 0x07, 0x20, 0x8d, 0x06, 0x20, 0x8d, 0x06, 0x20, 0x40, // write the shade, RTI
  );
  label("shades");
  code.push(0x01, 0x04, 0x06, 0x08, 0x0a);

  for (const { at, name, relative } of jumps) {
    const target = labels[name];
    if (relative) {
      code[at] = (target - (PRG_START + at + 1)) & 0xff;
    } else {
      code[at] = target & 0xff;
      code[at + 1] = target >> 8;
    }
  }

  const header = Buffer.from([0x4e, 0x45, 0x53, 0x1a, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const program = Buffer.alloc(PRG_SIZE);
  program.set(code);
  for (const [i, name] of ["frame", "reset", "reset"].entries()) {
    program.writeUInt16LE(labels[name], PRG_SIZE - 6 + i * 2);
  }
  return Buffer.concat([header, program, Buffer.alloc(CHR_SIZE)]);
};
