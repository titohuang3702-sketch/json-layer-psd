import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import builder from "../src/build.cjs";
import sharp from "sharp";
import psd from "ag-psd";
psd.initializeCanvas(
  () => {
    throw Error("Canvas not used");
  },
  (width, height) => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  }),
);
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layers-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const spec = {
    canvas: { width: 240, height: 120 },
    layers: [
      {
        name: "Text",
        type: "text",
        x: 5,
        y: 10,
        width: 220,
        height: 80,
        text_content: "Demo",
        font_color: "#bc4231",
        font_size: 35,
      },
    ],
  };
  const file = path.join(dir, "example.json"),
    out = path.join(dir, "test.psd");
  return {
    spec,
    dir,
    file,
    out,
    run: () => {
      fs.writeFileSync(file, JSON.stringify(spec));
      return builder.build(file, out);
    },
  };
}
test("read back layers, text, composite pixels and no-clobber", async (t) => {
  const { out } = fixture(t);
  const info = await builder.build("examples/layers.json", out);
  assert.deepEqual(info, {
    width: 1152,
    height: 920,
    layerCount: 5,
    textLayerCount: 3,
  });
  const bytes = fs.readFileSync(out);
  const doc = psd.readPsd(bytes, { useImageData: true });
  assert.equal(doc.children[3].text.text, "Before the first bus");
  assert.ok(doc.imageData.data.length > 0);
  assert.ok(
    doc.children[3].imageData.data.some((x, i) => i % 4 === 3 && x > 0),
  );
  await assert.rejects(builder.build("examples/layers.json", out), /exists/);
  assert.deepEqual(fs.readFileSync(out), bytes);
});
test("Unicode and special characters survive", async (t) => {
  const { spec, run, out } = fixture(t);
  spec.layers[0].text_content = "城市 A & B";
  await run();
  assert.equal(
    builder.inspect(fs.readFileSync(out)).layers[0].text,
    "城市 A & B",
  );
});
for (const [name, edit] of [
  ["unknown type", (a) => (a.type = "other")],
  ["out of bounds", (a) => (a.y = 99)],
  ["color", (a) => (a.font_color = "red")],
  ["opacity", (a) => (a.opacity = 101)],
  ["negative size", (a) => (a.width = -1)],
  ["multiple lines", (a) => (a.text_content = "one\ntwo")],
  ["alignment", (a) => (a.text_align = "auto")],
  ["blend mode", (a) => (a.blend_mode = "screen")],
])
  test("reject " + name, async (t) => {
    const { spec, run, out } = fixture(t);
    edit(spec.layers[0]);
    await assert.rejects(run());
    assert.ok(!fs.existsSync(out));
  });
test("refuse a raster size mismatch", async (t) => {
  const { spec, dir, run } = fixture(t);
  await sharp({
    create: { width: 100, height: 60, channels: 4, background: "white" },
  })
    .png()
    .toFile(path.join(dir, "smaller.png"));
  spec.layers[0].preview_path = "smaller.png";
  await assert.rejects(run(), /size/);
});
test("file must stay below manifest root", async (t) => {
  const { dir, file, spec } = fixture(t);
  const nested = path.join(dir, "sub");
  fs.mkdirSync(nested);
  fs.copyFileSync("examples/paper.png", path.join(dir, "outside.png"));
  spec.layers[0].preview_path = "../outside.png";
  const child = path.join(nested, path.basename(file));
  fs.writeFileSync(child, JSON.stringify(spec));
  await assert.rejects(builder.compose(child), /outside/);
});
