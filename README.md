# 缪篆印章

一个纯前端网页：输入一到九个汉字，按《说文》小篆的结构改写成缪篆（汉印篆书）那种方正匀满、又带着小篆弧势的样子，刻成一方朱文或白文印，蘸印泥钤在宣纸上，可以存成透明底或宣纸底的 PNG。

![示例](docs/samples.png)

字形的结构来自真正的小篆，横竖走向和间距由程序推算，和古印里的写法会有出入，正式用印前请对照篆刻字典。

## 怎么运行

网页要通过本地服务器打开（直接双击 `index.html` 时浏览器会拦下数据文件的读取）：

```
python3 -m http.server 8000
```

然后在浏览器打开 <http://localhost:8000>。也可以把整个目录放到任何静态网站托管上（GitHub Pages、Cloudflare 等），不需要构建。

## 可调的地方

- **样式：** 朱文（红字，带边框）或白文（红底白字）。
- **印泥：** 朱砂、朱磦、陈年、墨拓四种颜色。
- **笔画粗细：** 笔画宽度占线距的比例。
- **盘曲多少：** 悬空的笔头往空处折多少；调到 55 以上会折成回纹。
- **转角圆度：** 从方折到圆转，内角和笔画相接处的圆弧也跟着变；调到 0 时外角仍和笔头一样圆，内角只略微磨圆。
- **线条婉转：** 小篆原来的弯曲和倾斜留下多少；0 是横平竖直。各字大小的参差也跟着它变。
- **刀痕起伏：** 线条的走形、笔画两侧的刀口、笔头的偏斜、印框四边的歪斜。
- **残损：** 边框崩缺、石花、粘连；调到 55 以上会出现裂纹。
- **印泥干涩：** 越干，纸纹里露白越多。
- **加界格：** 朱文是十字界格，白文是秦印的田字格、日字格。

## 哪些字能写

简体会先换成繁体。《说文》里有的字直接用它的小篆；没有的字（比如“她”“涛”“鹏”）按偏旁拼合，偏旁都换成篆书的写法（氵→水、扌→手、左阝→阜、右阝→邑）；再没有的才用楷书笔画改写。后两种情况网页会在印章下面说明。

## 程序大致怎么做

字形是预先算好的，在 `scripts/sealdata/`：

1. **取骨架**（`skeleton.py`）：把小篆轮廓细化成中线，去掉毛刺，得到节点和笔画的连接图。
2. **定走向**（`ortho.py`）：每一段笔画列出几种横竖走法，用整数规划挑一组：同一节点的四个方向各走一笔，每个封闭的框正好转一圈，左右对称的笔画走法也对称。这样改完以后笔画的连接关系和小篆一样。
3. **匀布白**（`ortho.py`）：横、竖两个方向各解一次二次规划，相邻的线至少隔一格，其余的空均匀分开；悬空的笔头一直伸到离下一条线一格的地方。
4. **还弧势**（`ortho.py` 的 `bend`）：把每一笔在小篆里原有的弯曲和倾斜找回来，记成偏离直线的量。相邻的线放在一起解，会一同弯、互相让，不会撞上。拼合字的偏旁带着各自的弧势；没有这项数据的笔画由 `glyphs.js` 按规则微弯。
5. **拼缺字**（`compose.py`）：简繁换字、篆刻惯用的代替字、按偏旁结构拼合。

网页运行时在 `seal.js`：

1. **排印面**：试几种排法，选线距最宽的；笔画多的字分到的格子大一些。
2. **刻**：笔画沿着弯曲的中线写成距离场，印框四边各有歪斜，笔画两侧各有起伏，旁边有空的地方加粗，让红白之间的缝保持均匀；悬空的笔头像小篆那样收成半个椭圆；转角、相接和交叉处的内角都带圆弧，像用有粗细的刀刻出来的。
3. **残**：边框磕碰、石花、裂纹。
4. **钤**：印泥在边缘堆厚，浓淡随压力变化，纸纹处露白。

用 Node 出图检查（不需要浏览器）：

```
npm install
node tools/render.mjs 长乐未央 bai seal.png '{"paper":true}'
```

## 用在别的项目里

`miuzhuan.js` 是给别的项目引用的入口，类型见 `index.d.ts`。它把一到九个字排进任意大小的方形或长方形里，刻好以后返回每个字的 SVG 路径，不带边框、残损和印泥，由调用的一方自己画：

```js
import { createLoader, carveSeal } from 'miuzhuan';

const glyphs = createLoader({ baseUrl: '/miuzhuan-data/' }); // data/seal/ 里的文件放在这里
const chars = await glyphs.loadMany('长乐未央');
const { glyphs: carved, guides } = carveSeal(chars, {
  box: { x: 40, y: 40, w: 420, h: 420 }, style: 'zhu', order: 'rtl', seed: 7,
});
// carved[i].d 是以墨迹中心为原点的路径，放到 (carved[i].cx, carved[i].cy)
```

`loadMany` 会说明每个字是怎么来的（`kind`）：`own` 是《说文》自有的字形，`made` 是偏旁拼合，`alias` 是同一个字换了写法（长 → 長），`loan` 是通假（太 → 泰），`null` 是没有数据。它不使用楷书后备，也不替调用的一方决定能不能换字。

安装时锁定到具体的提交，再把 `data/seal/` 整个目录（连同 `LICENSE.txt`）复制到自己的静态目录：

```
npm install github:mingzhangyang/miuzhuan#<commit>
```

## 文件

- `index.html`：网页和界面。
- `seal.js`：排版、刻印和钤印效果，没有依赖。
- `glyphs.js`：按字读取字形数据。
- `carve.js`：把刻好的笔画描成矢量路径。
- `miuzhuan.js`、`index.d.ts`：给别的项目引用的入口和类型。
- `tests/`：`npm test`，不需要安装依赖。
- `kaishu.js`：没有篆形时，把楷书笔画改写成横竖线段。
- `data/seal/`：缪篆字形，按 Unicode 码位除以 64 的余数分成 64 个文件，格式见 `scripts/sealdata/build.py`。
- `data/d00.json` 到 `data/d63.json`：楷书笔画中线，只在后备时读取。
- `scripts/sealdata/`：从小篆字型生成 `data/seal/`。`npm run data:seal` 会下载原料并重新生成，四核机器上大约二十分钟，需要 Python 和 `scripts/sealdata/requirements.txt` 里的包。
- `scripts/build-data.py`：从 `hanzi-writer-data` 生成楷书笔画数据，用 `npm run data`。
- `tools/render.mjs`：在 Node 里出图。

## 许可

- **缪篆字形**（`data/seal/`）改自數位發展部 CNS11643 全字庫的「說文解字」字型，按政府資料開放授權條款使用，署名和说明见 [`data/seal/LICENSE.txt`](data/seal/LICENSE.txt)。
- **楷书笔画**（`data/d*.json`）来自 [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) 经 `hanzi-writer-data` 打包的版本，源自文鼎字体，按 **Arphic Public License** 发布，许可全文见 [`data/ARPHICPL.txt`](data/ARPHICPL.txt)。
- 生成字形时还用到 [OpenCC](https://github.com/BYVoid/OpenCC) 的简繁对照表（Apache-2.0）和 Make Me a Hanzi 的部件拆分表，两者都不随仓库分发。
- **代码**（`index.html`、`*.js`、`scripts/`、`tools/`）的许可证还没有选定。
