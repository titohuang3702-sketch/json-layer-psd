"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { writePsdBuffer, readPsd } = require("ag-psd");
const sharp = require("sharp");

function check(ok, why) {
  if (!ok) throw new Error(why);
}
function size(w, h) {
  check(
    [w, h].every((x) => Number.isInteger(x) && x > 0 && x <= 10000) &&
      w * h <= 12e6,
    "Invalid dimensions",
  );
}
function rgb(hex) {
  check(/^#[0-9a-f]{6}$/i.test(hex), "Expected #RRGGBB");
  const [r, g, b] = Buffer.from(hex.slice(1), "hex");
  return { r, g, b };
}
function escapeXML(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function mediaFile(base, name) {
  check(
    typeof name === "string" &&
      !path.isAbsolute(name) &&
      path.extname(name).toLowerCase() === ".png",
    "Use a relative PNG path",
  );
  const full = fs.realpathSync(path.resolve(base, name));
  const stat = fs.statSync(full);
  check(
    full.startsWith(base + path.sep) && stat.isFile() && stat.size < 50e6,
    "Invalid or outside asset",
  );
  return full;
}
async function pixels(bytes, width, height) {
  const image = sharp(bytes, { limitInputPixels: 12e6 });
  const meta = await image.metadata();
  check(
    meta.width === width && meta.height === height && !((meta.pages ?? 1) > 1),
    "Asset size or page count mismatch",
  );
  const rgba = await image.toColourspace("srgb").ensureAlpha().raw().toBuffer();
  return { width, height, data: new Uint8ClampedArray(rgba) };
}
async function raster(base, name, w, h) {
  const bytes = fs.readFileSync(mediaFile(base, name));
  check(
    bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
    "Expected PNG data",
  );
  return pixels(bytes, w, h);
}
function textInfo(l) {
  const {
    width: w,
    height: h,
    text_content: text,
    font_size: f,
    font_color: color,
  } = l;
  check(
    typeof text === "string" &&
      text.trim() &&
      text.length <= 1000 &&
      !/[\x00-\x1f]/.test(text),
    "Expected a single text line",
  );
  check(Number.isFinite(f) && f > 0 && f <= h, "Invalid font size");
  const fillColor = rgb(color);
  const family = l.font_family || "Arial";
  const bold = l.font_weight === "bold";
  const font =
    l.font_ps ||
    (family === "Arial" ? (bold ? "Arial-BoldMT" : "ArialMT") : family);
  check(
    [family, font].every(
      (s) => typeof s === "string" && /^[\p{L}\p{N} ._-]{1,100}$/u.test(s),
    ),
    "Invalid font name",
  );
  check(
    ["bold", "regular"].includes(l.font_weight ?? "regular"),
    "Invalid font weight",
  );
  const alignment = l.text_align ?? "left";
  check(["left", "center", "right"].includes(alignment), "Invalid alignment");
  const [x, anchor] = {
    left: [0, "start"],
    center: [w / 2, "middle"],
    right: [w, "end"],
  }[alignment];
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '"><text x="' +
    x +
    '" y="' +
    f +
    '" font-size="' +
    f +
    '" font-family="' +
    family +
    '" font-weight="' +
    (bold ? "bold" : "normal") +
    '" text-anchor="' +
    anchor +
    '" fill="' +
    color +
    '">' +
    escapeXML(text) +
    "</text></svg>";
  const data = {
    text,
    shapeType: "box",
    boxBounds: [0, 0, w, h],
    transform: [1, 0, 0, 1, l.x, l.y],
    left: 0,
    top: 0,
    right: w,
    bottom: h,
    style: { font: { name: font }, fontSize: f, fillColor },
    paragraphStyle: { justification: alignment },
  };
  return { data, svg: Buffer.from(svg) };
}
async function compose(file) {
  const real = fs.realpathSync(file);
  check(fs.statSync(real).size < 1e6, "Manifest exceeds 1 MB");
  const base = path.dirname(real);
  const { canvas, layers } = JSON.parse(fs.readFileSync(real, "utf8"));
  const { width, height } = canvas;
  size(width, height);
  check(
    Array.isArray(layers) && layers.length && layers.length <= 64,
    "Expected 1–64 layers",
  );
  const children = [],
    composite = [],
    names = new Set();
  let area = 0;
  for (const l of layers) {
    const { name, x, y, width: w, height: h, type } = l;
    size(w, h);
    area += w * h;
    check(area <= 32e6, "Too many total layer pixels");
    check(
      typeof name === "string" &&
        name.trim() &&
        name.length <= 100 &&
        !names.has(name),
      "Names must be unique and nonempty",
    );
    names.add(name);
    check(
      [x, y].every((n) => Number.isInteger(n) && n >= 0) &&
        x + w <= width &&
        y + h <= height,
      "Layer outside canvas",
    );
    const percent = l.opacity ?? 100;
    check(
      Number.isFinite(percent) && percent >= 0 && percent <= 100,
      "Invalid opacity",
    );
    check(
      !l.blend_mode || l.blend_mode === "normal",
      "Only normal blending is supported",
    );
    const layer = {
      name,
      left: x,
      top: y,
      right: x + w,
      bottom: y + h,
      opacity: percent / 100,
      blendMode: "normal",
    };
    if (type === "text") {
      const t = textInfo(l);
      layer.text = t.data;
      layer.imageData = l.preview_path
        ? await raster(base, l.preview_path, w, h)
        : await pixels(t.svg, w, h);
    } else if (type === "image") {
      layer.imageData = await raster(base, l.source_path, w, h);
    } else throw new Error("Unsupported layer type");
    children.push(layer);
    const input = Buffer.from(layer.imageData.data);
    if (percent !== 100)
      for (let k = 3; k < input.length; k += 4)
        input[k] = Math.round((input[k] * percent) / 100);
    composite.push({
      input,
      raw: { width: w, height: h, channels: 4 },
      left: x,
      top: y,
    });
  }
  const raw = await sharp({
    create: { width, height, channels: 4, background: "#00000000" },
  })
    .composite(composite)
    .raw()
    .toBuffer();
  const psd = {
    width,
    height,
    children,
    imageData: { width, height, data: new Uint8ClampedArray(raw) },
  };
  const buffer = writePsdBuffer(psd, {
    noBackground: true,
    generateThumbnail: false,
  });
  const back = inspect(buffer);
  check(
    back.width === width &&
      back.height === height &&
      back.layers.length === children.length,
    "PSD shape mismatch",
  );
  children.forEach((l, i) =>
    check(
      l.name === back.layers[i].name &&
        (!l.text || l.text.text === back.layers[i].text),
      "PSD layer readback mismatch",
    ),
  );
  return { buffer, back };
}
function inspect(buffer) {
  const p = readPsd(buffer, {
    skipLayerImageData: true,
    skipCompositeImageData: true,
    skipThumbnail: true,
  });
  return {
    width: p.width,
    height: p.height,
    layers: p.children.map((l) => ({
      name: l.name,
      ...(l.text ? { text: l.text.text } : {}),
    })),
  };
}
async function build(file, out) {
  check(
    out && file && /\.psd$/i.test(out),
    "Usage: node src/build.cjs manifest.json new-file.psd",
  );
  check(!fs.existsSync(out), "Output already exists");
  const { buffer, back } = await compose(file);
  const parent = path.dirname(path.resolve(out));
  fs.mkdirSync(parent, { recursive: true });
  const temp = fs.mkdtempSync(path.join(parent, ".layer-"));
  try {
    const staged = path.join(temp, "new.psd");
    fs.writeFileSync(staged, buffer, { flag: "wx" });
    check(fs.readFileSync(staged).equals(buffer), "File readback mismatch");
    fs.linkSync(staged, out);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return {
    width: back.width,
    height: back.height,
    layerCount: back.layers.length,
    textLayerCount: back.layers.filter((l) => l.text !== undefined).length,
  };
}
module.exports = { build, inspect, compose };
if (require.main === module)
  build(...process.argv.slice(2))
    .then(console.log)
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
