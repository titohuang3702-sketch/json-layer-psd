# JSON Layer PSD

把设计中的固定部分留在 PNG 层，把每期都要换的标题、日期做成文字层。用一份 JSON 描述位置和顺序，在本地生成分层 PSD，并立即读回核对。

Build a layered PSD from a JSON manifest, local PNGs and single-line text. The output contains composite pixels, individual layer previews and type information.

![河岸手记示例海报](examples/preview.png)

## 生成第一份文件

使用 Node.js 22.14 或更新的兼容版本、npm，以及支持硬链接的本地文件系统。首次安装需要下载依赖。请保留 npm 的平台可选依赖。在项目根目录执行以下命令。

```sh
npm ci
npm test
npm run demo
```

打开 `out/poster.psd`。示例画布为 1152 × 920，从底到顶依次为纸张、河岸、期号、标题和时间。其中后三个是文字层。程序写入前会读回画布、层名、数量和文字，并对写入的文件做字节校验。已有目标不会被覆盖。

```sh
node src/build.cjs examples/layers.json out-v2/poster.psd
```

## 设计自己的版式

复制 [示例清单](examples/layers.json) 和所引用的两张 PNG 到新目录。按从下到上的顺序填写 `layers`。画布左上角为原点，所有位置与尺寸以像素为单位。下面这份最小清单也可以直接保存为 `title.json`，执行 `node src/build.cjs title.json out/title.psd`。

```json
{
  "canvas": { "width": 640, "height": 160 },
  "layers": [
    {
      "name": "Title", "type": "text",
      "x": 20, "y": 24, "width": 600, "height": 110,
      "text_content": "Before the first bus",
      "font_size": 48, "font_color": "#182841",
      "font_family": "Arial", "font_ps": "Arial-BoldMT",
      "font_weight": "bold", "text_align": "center"
    }
  ]
}
```

| 项目 | 约定 |
| --- | --- |
| `canvas` 与通用字段 | 画布和每层均需正整数 `width`、`height`。图层 `name` 唯一，`x`、`y` 为非负整数，矩形完全位于画布内 |
| `type: image` | `source_path` 指向清单目录或其子目录中的本地静态 PNG，像素尺寸与该层一致。请先裁好所需大小 |
| `type: text` | 单行 `text_content`、正数 `font_size`、`#RRGGBB` 格式的 `font_color`。`font_weight` 使用 `regular` 或 `bold`，`text_align` 使用 `left`、`center` 或 `right` |
| 字体 | `font_family` 供本机生成预览，`font_ps` 是写入 PSD 的 PostScript 字体名。换用中文字体时同时设置两项，并确认接收方已安装相应字重 |
| 可选像素预览 | `preview_path` 指向与该文字层同尺寸的透明 PNG。它替代这一层的预览像素，仍保留文字数据。改文字后请同步更新或移除预览图 |
| 叠加 | `opacity` 范围为 0 到 100，默认 100。只支持普通混合模式 `normal` |

清单小于 1 MB，最多 64 层。单边不超过 10000 像素，画布与单层各不超过 1200 万像素，全部图层合计不超过 3200 万像素。单个 PNG 小于 50 MB。仅处理可信本地文件，导出前请检查每层内容，即使它已被上层完全遮挡。

## 交接给设计师前

请在目标编辑器打开副本，核对合成图与 [参考预览](examples/preview.png)，再单独隐藏河岸、改一次标题、保存并重开。缺字、过长文字与不同字体度量可能导致截断、替换或重排。程序没有自动排版和字体嵌入功能。

自动测试检查的是 PSD 文件结构和像素。示例已用第二种解析器读到 3 个文字层。尚未在 Photoshop 实机完成编辑回存验证，部分版本可能提示更新文字层。复杂特效、段落流式排版、智能对象及印刷色彩流程超出当前范围。

[ag-psd](https://github.com/Agamnentzar/ag-psd) 使用 MIT 许可，[sharp](https://github.com/lovell/sharp) 使用 Apache-2.0 许可。依赖与本地字体各自适用其许可。示例插画为本项目演示制作，不附带字体。反馈请附最小清单和可公开的 PNG。

[MIT License](LICENSE)

[Source and dependency notices](NOTICE.md)
