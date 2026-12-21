# visualize 交互组件示例代码（来自 general log 的示例 AI 输出）


本文件收录 general log 中示例 AI 输出里出现的可运行交互组件代码，设计 `visualize` 组件时可直接参考、改写。

环境说明（与当前站点的隔离 iframe 环境一致）：
- `visualize` 代码块内写 HTML + CSS + JS；可以不写 `<!DOCTYPE html>`/`<html>`/`<head>`/`<body>`（写了也能正常运行）。
- 已加载的库（全局变量）：`d3`（v7）、`katex`（含 mhchem，自动渲染 `$...$`、`$$...$$`、`[data-tex]`）、`JXG`（JSXGraph）、`SmilesDrawer`、`$3Dmol`；ES module 方式可用 `import * as THREE from 'three'` 与 `import { OrbitControls } from 'three/addons/controls/OrbitControls.js'`。
- 环境提供：`vizHost.color('--viz-1')` 等取主题色；`vizHost.ask('问题')` 把问题填入聊天输入框；辅助样式类 `.viz-controls`、`.viz-row`、`.form-label`、`.card`、`.text-small`、`.text-muted`、`.tabular-nums`。
- 控件请放图形上方或旁边；图形自适应容器宽度（viewBox + width:100%），高度不超过屏幕的一半；用主题色变量适配深浅色。
- 与聊天输入框交互的「问 AI」按钮示例：

```html
<button id="ask">为什么会出现这种现象？</button>
<script>
document.getElementById("ask").onclick = () => {
    vizHost.ask("为什么二次函数的参数a改变符号后，开口方向会改变？");
};
</script>
```


## 1. 最小结构：按钮点击计数

最简单的 visualize 代码块结构：HTML + script，无需 doctype/head/body。

````html
<div>
    <button id="btn">点击我</button>
    <span id="count">0</span>
</div>

<script>
let count = 0;

document.getElementById("btn").onclick =
    () => {
        count++;

        document.getElementById("count")
            .textContent = count;
    };
</script>
````


## 2. 滑块 + SVG：二次函数（推荐起点）

用一个 range 滑块控制参数 a，每帧重画 SVG 路径；图形区域随容器缩放（viewBox + width:100%）。

````html
<label>
  参数 a
  <input id="a" type="range"
         min="-3" max="3" step="0.1" value="1">
</label>

<svg id="graph" viewBox="0 0 400 300"
     style="width:100%"></svg>

<script>
const input = document.getElementById('a')
const graph = document.getElementById('graph')

function update() {
  const a = Number(input.value)

  let path = ''

  for (let pixelX = 0; pixelX <= 400; pixelX++) {
    const x = (pixelX - 200) / 40
    const y = a * x * x
    const pixelY = 150 - 40 * y

    path += `${pixelX === 0 ? 'M' : 'L'}${pixelX} ${pixelY}`
  }

  graph.innerHTML = `
    <path d="M0 150H400 M200 0V300"
          stroke="var(--foreground)" fill="none"/>
    <path d="${path}"
          stroke="var(--viz-1)" stroke-width="2"
          fill="none"/>
  `
}

input.addEventListener('input', update)
update()
</script>
````


## 3. 完整示例：三个滑块的二次函数 y=ax^2+bx+c

完整 HTML 文档写法（DOCTYPE 等可省略，环境会自动包裹）。同时显示表达式、顶点/判别式等实时读数。

````html
<!DOCTYPE html>
<meta charset="UTF-8">

<style>
body {
    font-family: sans-serif;
    max-width: 600px;
    margin: auto;
}

input {
    width: 100%;
}

svg {
    width: 100%;
    border: 1px solid #ddd;
}
</style>

<label>
    a = <span id="av"></span>
    <input id="a" type="range"
           min="-3" max="3"
           step="0.1" value="1">
</label>

<label>
    b = <span id="bv"></span>
    <input id="b" type="range"
           min="-5" max="5"
           step="0.1" value="0">
</label>

<label>
    c = <span id="cv"></span>
    <input id="c" type="range"
           min="-5" max="5"
           step="0.1" value="0">
</label>

<svg viewBox="0 0 500 400">

    <g id="grid"></g>

    <line x1="0" y1="200"
          x2="500" y2="200"
          stroke="black"/>

    <line x1="250" y1="0"
          x2="250" y2="400"
          stroke="black"/>

    <path id="curve"
          fill="none"
          stroke="#2563eb"
          stroke-width="3"/>

    <circle id="vertex"
            r="5"
            fill="red"/>
</svg>

<script>
const $ = id => document.getElementById(id);

const X = x => 250 + 40 * x;
const Y = y => 200 - 40 * y;

let grid = "";

for (let i = -6; i <= 6; i++) {
    grid += `
        <line x1="${X(i)}" y1="0"
              x2="${X(i)}" y2="400"
              stroke="#eee"/>
    `;
}

for (let i = -5; i <= 5; i++) {
    grid += `
        <line x1="0" y1="${Y(i)}"
              x2="500" y2="${Y(i)}"
              stroke="#eee"/>
    `;
}

$("grid").innerHTML = grid;

function update() {
    const a = Number($("a").value);
    const b = Number($("b").value);
    const c = Number($("c").value);

    $("av").textContent = a;
    $("bv").textContent = b;
    $("cv").textContent = c;

    let path = "";

    for (let i = 0; i <= 500; i++) {
        const x = (i - 250) / 40;

        const y = a*x*x + b*x + c;

        path += (i === 0 ? "M" : "L")
              + i + " " + Y(y);
    }

    $("curve").setAttribute("d", path);

    if (a !== 0) {
        const h = -b / (2*a);
        const k = a*h*h + b*h + c;

        $("vertex").setAttribute("cx", X(h));
        $("vertex").setAttribute("cy", Y(k));
        $("vertex").style.display = "";
    } else {
        $("vertex").style.display = "none";
    }
}

["a", "b", "c"].forEach(id => {
    $(id).addEventListener("input", update);
});

update();
</script>
````


## 4. 动画示例：小球往复运动（播放 / 暂停 / 重置）

用 requestAnimationFrame + 真实经过时间 dt 推进动画；速度滑块与按钮控制状态。

````html
<!DOCTYPE html>
<meta charset="UTF-8">

<canvas id="canvas"
        width="600"
        height="220"
        style="width:100%;max-width:600px;
               border:1px solid #ccc">
</canvas>

<div>
    <button id="play">暂停</button>
    <button id="reset">重置</button>
</div>

<label>
    速度
    <input type="range"
           id="speed"
           min="0.5"
           max="5"
           step="0.1"
           value="2">
</label>

<script>
const canvas =
    document.getElementById("canvas");

const ctx = canvas.getContext("2d");

const speed =
    document.getElementById("speed");

const play =
    document.getElementById("play");

let phase = 0;
let previous = 0;
let running = true;

function draw() {
    ctx.clearRect(
        0, 0,
        canvas.width,
        canvas.height
    );

    const x = 300 + 240 * Math.sin(phase);
    const y = 110;

    ctx.beginPath();
    ctx.moveTo(40, 110);
    ctx.lineTo(560, 110);
    ctx.strokeStyle = "#aaa";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.fillStyle = "#2563eb";
    ctx.fill();
}

function animate(now) {
    if (previous && running) {
        const dt = Math.min(
            (now - previous) / 1000,
            0.1
        );

        phase += Number(speed.value) * dt;
    }

    previous = now;

    draw();

    requestAnimationFrame(animate);
}

play.onclick = () => {
    running = !running;

    play.textContent =
        running ? "暂停" : "播放";
};

document.getElementById("reset").onclick =
    () => {
        phase = 0;
        draw();
    };

requestAnimationFrame(animate);
</script>
````


## 5. Pointer Events：拖动坐标系中的几何点

鼠标和触屏通用的拖动实现：pointerdown / pointermove / setPointerCapture，实时显示数学坐标。

````html
<!DOCTYPE html>
<meta charset="UTF-8">

<svg id="board"
     viewBox="0 0 500 400"
     style="width:100%;max-width:600px;
            touch-action:none;
            border:1px solid #ccc">

    <line x1="0" y1="200"
          x2="500" y2="200"
          stroke="black"/>

    <line x1="250" y1="0"
          x2="250" y2="400"
          stroke="black"/>

    <line id="guideX"
          stroke="#888"
          stroke-dasharray="5 4"/>

    <line id="guideY"
          stroke="#888"
          stroke-dasharray="5 4"/>

    <circle id="point"
            cx="330"
            cy="120"
            r="10"
            fill="#2563eb"
            style="cursor:grab"/>

</svg>

<p id="position"></p>

<script>
const $ = id => document.getElementById(id);

const svg = $("board");
const point = $("point");

let activePointer = null;

function update(x, y) {
    x = Math.max(10, Math.min(490, x));
    y = Math.max(10, Math.min(390, y));

    point.setAttribute("cx", x);
    point.setAttribute("cy", y);

    $("guideX").setAttribute("x1", x);
    $("guideX").setAttribute("y1", y);
    $("guideX").setAttribute("x2", x);
    $("guideX").setAttribute("y2", 200);

    $("guideY").setAttribute("x1", x);
    $("guideY").setAttribute("y1", y);
    $("guideY").setAttribute("x2", 250);
    $("guideY").setAttribute("y2", y);

    const mathX = (x - 250) / 40;
    const mathY = (200 - y) / 40;

    $("position").textContent =
        `P(${mathX.toFixed(2)}, ` +
        `${mathY.toFixed(2)})`;
}

point.onpointerdown = event => {
    if (activePointer !== null) return;

    activePointer = event.pointerId;

    point.setPointerCapture(
        event.pointerId
    );
};

point.onpointermove = event => {
    if (event.pointerId !== activePointer)
        return;

    const p = svg.createSVGPoint();

    p.x = event.clientX;
    p.y = event.clientY;

    const local = p.matrixTransform(
        svg.getScreenCTM().inverse()
    );

    update(local.x, local.y);
};

point.onpointerup =
point.onpointercancel =
point.onlostpointercapture = event => {
    if (event.pointerId === activePointer) {
        activePointer = null;
    }
};

update(330, 120);
</script>
````


## 6. 自动判分选择题

题目数据放在 JS 数组里；选项按钮即时判对错、显示解析、统计正确率。

````html
<!DOCTYPE html>
<meta charset="UTF-8">

<style>
body {
    font-family: sans-serif;
    max-width: 500px;
    margin: auto;
    padding: 20px;
}

button {
    display: block;
    width: 100%;
    padding: 12px;
    margin: 8px 0;
    font-size: 16px;
    cursor: pointer;
}
</style>

<h3 id="progress"></h3>
<h2 id="question"></h2>

<div id="options"></div>

<p id="feedback"></p>

<button id="next" hidden>下一题</button>

<script>
const questions = [
    {
        question: "菱形的对角线一定具有哪种性质？",
        options: [
            "长度相等",
            "互相垂直平分",
            "互相平行"
        ],
        answer: 1,
        explanation:
            "菱形的两条对角线互相垂直平分。"
    },
    {
        question: "边长为5的菱形周长是多少？",
        options: ["10", "15", "20"],
        answer: 2,
        explanation:
            "菱形四边相等，周长为4×5=20。"
    }
];

const $ = id => document.getElementById(id);

let index = 0;
let score = 0;
let answered = false;

function render() {
    answered = false;

    const q = questions[index];

    $("progress").textContent =
        `第 ${index + 1} / ` +
        `${questions.length} 题`;

    $("question").textContent = q.question;
    $("feedback").textContent = "";
    $("options").replaceChildren();
    $("next").hidden = true;

    q.options.forEach((text, i) => {
        const btn =
            document.createElement("button");

        btn.textContent = text;

        btn.onclick = () => {
            check(i);
        };

        $("options").appendChild(btn);
    });
}

function check(choice) {
    if (answered) return;

    answered = true;

    const q = questions[index];
    const correct = choice === q.answer;

    if (correct) score++;

    $("feedback").textContent =
        (correct ? "回答正确！" : "回答错误。")
        + q.explanation;

    for (const button of $("options").children) {
        button.disabled = true;
    }

    $("next").hidden = false;
}

$("next").onclick = () => {
    index++;

    if (index < questions.length) {
        render();
    } else {
        $("progress").textContent = "练习完成";

        $("question").textContent =
            `得分：${score}/${questions.length}`;

        $("options").replaceChildren();

        $("feedback").textContent =
            `正确率：${
                score / questions.length * 100
            }%`;

        $("next").hidden = true;
    }
};

render();
</script>
````


## 7. D3.js：动态成绩柱状图

内置 D3 v7（全局 d3）。编辑输入框后沿 y 轴比例尺更新柱高与标签。

````html
<label>
    数学成绩
    <input id="mathScore"
           type="range"
           min="0"
           max="100"
           value="85">
</label>

<svg id="chart"
     viewBox="0 0 400 280"
     style="width:100%">
</svg>

<script>
const data = [
    { name: "数学", score: 85 },
    { name: "物理", score: 92 },
    { name: "化学", score: 78 },
    { name: "生物", score: 88 }
];

const svg = d3.select("#chart");

const x = d3.scaleBand()
    .domain(data.map(d => d.name))
    .range([35, 390])
    .padding(0.3);

const y = d3.scaleLinear()
    .domain([0, 100])
    .range([245, 25]);

svg.append("g")
    .attr("transform", "translate(0,245)")
    .call(d3.axisBottom(x));

svg.append("g")
    .attr("transform", "translate(35,0)")
    .call(d3.axisLeft(y));

function update() {
    data[0].score = Number(
        document.getElementById("mathScore").value
    );

    svg.selectAll(".bar")
        .data(data)
        .join("rect")
        .attr("class", "bar")
        .attr("x", d => x(d.name))
        .attr("width", x.bandwidth())
        .attr("y", d => y(d.score))
        .attr("height", d => 245-y(d.score))
        .attr("fill", "var(--viz-1)");

    svg.selectAll(".score")
        .data(data)
        .join("text")
        .attr("class", "score")
        .attr("x", d =>
            x(d.name) + x.bandwidth()/2
        )
        .attr("y", d => y(d.score)-6)
        .attr("text-anchor", "middle")
        .text(d => d.score);
}

document.getElementById("mathScore")
    .addEventListener("input", update);

update();
</script>
````


## 8. JSXGraph：可拖动三角形与重心

内置 JSXGraph（全局 JXG）。几何对象联动：拖动顶点自动更新中线与重心。容器需要固定高度（如 320px）。

````html
<div id="board"
     style="width:100%;height:320px;
            touch-action:none">
</div>

<script>
const board = JXG.JSXGraph.initBoard(
    "board",
    {
        boundingbox: [-6, 6, 6, -6],
        axis: true,
        showCopyright: false,
        showNavigation: false
    }
);

const blue = vizHost.color("--viz-1");
const orange = vizHost.color("--viz-2");
const teal = vizHost.color("--viz-3");

const A = board.create(
    "point",
    [0, 4],
    { name: "A", color: blue }
);

const B = board.create(
    "point",
    [-4, -2],
    { name: "B", color: blue }
);

const C = board.create(
    "point",
    [4, -2],
    { name: "C", color: blue }
);

board.create(
    "polygon",
    [A, B, C],
    {
        fillColor: blue,
        fillOpacity: 0.08,
        borders: {
            strokeColor: blue
        }
    }
);

const D = board.create(
    "midpoint", [B, C],
    { name: "D" }
);

const E = board.create(
    "midpoint", [A, C],
    { name: "E" }
);

const F = board.create(
    "midpoint", [A, B],
    { name: "F" }
);

const median1 = board.create(
    "segment", [A, D],
    { strokeColor: orange }
);

const median2 = board.create(
    "segment", [B, E],
    { strokeColor: orange }
);

board.create(
    "segment", [C, F],
    { strokeColor: orange }
);

const G = board.create(
    "intersection",
    [median1, median2, 0],
    {
        name: "G",
        color: teal,
        size: 5
    }
);
</script>
````


## 9. Three.js：半透明正方体与体对角线（可旋转缩放）

通过 importmap 使用 three 与 three/addons；renderer 尺寸跟随容器，自动旋转可开关。

````html
<label>
    <input id="auto" type="checkbox">
    自动旋转
</label>

<label>
    <input id="diag" type="checkbox" checked>
    显示体对角线
</label>

<div id="scene"
     style="width:100%;touch-action:none">
</div>

<script type="module">
import * as THREE from "three";

import { OrbitControls }
    from "three/addons/controls/OrbitControls.js";

const box = document.getElementById("scene");

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    45, 1, 0.1, 100
);

camera.position.set(4, 3, 5);

const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true
});

renderer.setPixelRatio(
    Math.min(devicePixelRatio, 2)
);

box.append(renderer.domElement);

const controls = new OrbitControls(
    camera,
    renderer.domElement
);

controls.enableDamping = true;

const geometry = new THREE.BoxGeometry(
    2, 2, 2
);

const material = new THREE.MeshBasicMaterial({
    color: vizHost.color("--viz-1"),
    transparent: true,
    opacity: 0.15,
    depthWrite: false
});

const cube = new THREE.Mesh(
    geometry,
    material
);

scene.add(cube);

const edges = new THREE.EdgesGeometry(
    geometry
);

const outline = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({
        color: vizHost.color("--viz-1")
    })
);

scene.add(outline);

const points = [
    new THREE.Vector3(-1, -1, -1),
    new THREE.Vector3(1, 1, 1)
];

const diagonal = new THREE.Line(
    new THREE.BufferGeometry()
        .setFromPoints(points),

    new THREE.LineBasicMaterial({
        color: vizHost.color("--viz-2")
    })
);

scene.add(diagonal);

function update() {
    controls.autoRotate =
        document.getElementById("auto").checked;

    diagonal.visible =
        document.getElementById("diag").checked;
}

for (const id of ["auto", "diag"]) {
    document.getElementById(id).oninput = update;
}

new ResizeObserver(() => {
    const w = box.clientWidth;
    if (!w) return;

    const h = Math.min(
        w * 0.8,
        screen.availHeight / 2
    );

    renderer.setSize(w, h);

    camera.aspect = w / h;
    camera.updateProjectionMatrix();

}).observe(box);

update();

renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
});
</script>
````


## 10. SmilesDrawer：结构式切换

内置 SmilesDrawer（全局 SmilesDrawer）。切换下拉框后重绘分子结构。

````html
<select id="molecule">
    <option value="CCO">乙醇</option>
    <option value="CC=O">乙醛</option>
    <option value="CC(=O)O">乙酸</option>
    <option value="CC(=O)OCC">乙酸乙酯</option>
    <option value="C1=CC=CC=C1">苯</option>
</select>

<svg id="structure"
     style="width:100%;height:220px">
</svg>

<script>
const select =
    document.getElementById("molecule");

const svg =
    document.getElementById("structure");

const drawer =
    new SmilesDrawer.SmiDrawer({
        scale: 1.4
    });

function update() {
    svg.replaceChildren();

    drawer.draw(
        select.value,
        svg,
        "dark"
    );
}

select.addEventListener("input", update);

update();
</script>
````


## 11. KaTeX：动态更新数学公式

内置 KaTeX（全局 katex）与自动渲染（$...$、$$...$$、[data-tex]）。滑块改变后 katex.render 重新排版。

````html
<label>
    参数 a
    <input type="range"
           id="a"
           min="1"
           max="10"
           value="3">
</label>

<label>
    自变量 x
    <input type="range"
           id="x"
           min="-5"
           max="5"
           value="2">
</label>

<div id="formula"></div>

<div id="result"></div>

<script>
const $ = id => document.getElementById(id);

function update() {
    const a = Number($("a").value);
    const x = Number($("x").value);

    const y = a * x * x;

    katex.render(
        `f(x)=${a}x^2`,
        $("formula"),
        {
            displayMode: true,
            throwOnError: false
        }
    );

    katex.render(
        `f(${x})=${a}\\times(${x})^2=${y}`,
        $("result"),
        {
            displayMode: true,
            throwOnError: false
        }
    );
}

$("a").oninput = update;
$("x").oninput = update;

update();
</script>
````


## 12. 3Dmol.js：乙醇分子简版模型

内置 3Dmol.js（全局 $3Dmol）。用 addModel + setStyle + render，切换球棍/棍状/空间填充等显示方式。

````html
<label class="form-label">
  显示方式
  <select id="ethanol-mode">
    <option value="ball">球棍模型</option>
    <option value="space">空间填充模型</option>
    <option value="stick">棍状模型</option>
  </select>
</label>

<div
  id="ethanol-viewer"
  style="width:100%;position:relative;touch-action:none"
></div>

<script>
const xyz = `9
Ethanol illustrative geometry
C -0.760  0.000  0.000
C  0.760  0.000  0.000
O  1.237  1.348  0.000
H -1.123 -1.028  0.000
H -1.123  0.514  0.890
H -1.123  0.514 -0.890
H  1.123 -0.514  0.890
H  1.123 -0.514 -0.890
H  2.197  1.340  0.000`

const box = document.getElementById('ethanol-viewer')
const mode = document.getElementById('ethanol-mode')

const viewer = $3Dmol.createViewer(box, {
  backgroundAlpha: 0
})

viewer.addModel(xyz, 'xyz')

const colors = {
  C: vizHost.color('--viz-1'),
  O: vizHost.color('--destructive'),
  H: vizHost.color('--muted-foreground')
}

function update() {
  viewer.setStyle({}, {})

  for (const element of ['C', 'O', 'H']) {
    const color = colors[element]
    let style

    if (mode.value === 'space') {
      style = {
        sphere: { color, scale: 1 }
      }
    } else if (mode.value === 'stick') {
      style = {
        stick: { color, radius: 0.16 }
      }
    } else {
      style = {
        sphere: { color, scale: 0.28 },
        stick: { color, radius: 0.12 }
      }
    }

    viewer.setStyle({ elem: element }, style)
  }

  viewer.render()
}

function resize() {
  const width = box.clientWidth
  if (width <= 0) return

  box.style.height = Math.round(
    Math.min(width * 0.85, screen.availHeight / 2, 360)
  ) + 'px'

  viewer.resize()
  viewer.render()
}

mode.addEventListener('input', update)

new ResizeObserver(resize).observe(box)

resize()
viewer.zoomTo()
update()
</script>
````


## 13. Three.js 完整乙醇球棍模型（较长示例）

完整的 Three.js 教学模型：原子/化学键数据、球棍/棍状/空间填充切换、自动旋转、隐藏碳上的氢、突出羟基、恢复初始状态。用到 three 与 three/addons/controls/OrbitControls.js。

````html
<div class="viz-controls">
  <label class="form-label">
    显示模式
    <select id="ethanol-style">
      <option value="ball">球棍模型</option>
      <option value="stick">棍状模型</option>
      <option value="space">空间填充示意</option>
    </select>
  </label>
</div>

<div class="viz-row">
  <label>
    <input id="ethanol-spin" type="checkbox">
    自动旋转
  </label>

  <label>
    <input id="ethanol-hydrogen" type="checkbox" checked>
    显示碳上的氢
  </label>

  <label>
    <input id="ethanol-highlight" type="checkbox">
    突出羟基
  </label>

  <button id="ethanol-reset" type="button">恢复初始状态</button>
</div>

<div
  id="ethanol-scene"
  style="width:100%;overflow:hidden;touch-action:none"
></div>

<div class="viz-row text-small">
  <span style="color:var(--viz-1)">● 碳 C</span>
  <span style="color:var(--muted-foreground)">● 氢 H</span>
  <span style="color:var(--destructive)">● 氧 O</span>
</div>

<div class="card">
  <strong>乙醇 C₂H₆O</strong>
  <span id="ethanol-count" class="tabular-nums"></span>
  <p id="ethanol-info" class="text-small text-muted"></p>
</div>

<script type="module">
import * as THREE from 'three'
import { OrbitControls } from
  'three/addons/controls/OrbitControls.js'

const get = id => document.getElementById(id)

const container = get('ethanol-scene')
const styleInput = get('ethanol-style')
const spinInput = get('ethanol-spin')
const hydrogenInput = get('ethanol-hydrogen')
const highlightInput = get('ethanol-highlight')

// 1. 原子数据
// 每项依次为元素、x、y、z
// 使用近似教学坐标，长度单位按 Å 理解
const atoms = [
  ['C', -0.760,  0.000,  0.000],
  ['C',  0.760,  0.000,  0.000],
  ['O',  1.237,  1.348,  0.000],
  ['H', -1.123, -1.028,  0.000],
  ['H', -1.123,  0.514,  0.890],
  ['H', -1.123,  0.514, -0.890],
  ['H',  1.123, -0.514,  0.890],
  ['H',  1.123, -0.514, -0.890],
  ['H',  2.197,  1.340,  0.000]
]

// 2. 化学键数据
// 编号从 0 开始，全部为单键
const bonds = [
  [0, 1],
  [1, 2],
  [0, 3],
  [0, 4],
  [0, 5],
  [1, 6],
  [1, 7],
  [2, 8]
]

// 羟基由第 2 号氧原子和第 8 号氢原子组成
const hydroxyl = new Set([2, 8])

// 为了让模型居中，统一平移显示坐标
const positions = atoms.map(atom =>
  new THREE.Vector3(
    atom[1] - 0.32,
    atom[2] - 0.16,
    atom[3]
  )
)

// 3. 显示配置
const elementColors = {
  C: '--viz-1',
  O: '--destructive',
  H: '--muted-foreground'
}

const ballRadii = {
  C: 0.39,
  O: 0.36,
  H: 0.23
}

// 仅用于空间填充示意
const spaceRadii = {
  C: 1.55,
  O: 1.40,
  H: 1.05
}

// 4. 场景、相机、渲染器
const scene = new THREE.Scene()

const camera = new THREE.PerspectiveCamera(
  38,
  1,
  0.1,
  100
)

camera.position.set(1.7, 2.4, 8.5)

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true
})

renderer.setPixelRatio(
  Math.min(window.devicePixelRatio || 1, 2)
)

container.appendChild(renderer.domElement)

// 5. 相机旋转控制
const controls = new OrbitControls(
  camera,
  renderer.domElement
)

controls.enableDamping = true
controls.enablePan = false
controls.minDistance = 3.5
controls.maxDistance = 18
controls.autoRotateSpeed = 2
controls.saveState()

// 6. 光照
const neutralLight = new THREE.Color().setRGB(1, 1, 1)

scene.add(
  new THREE.AmbientLight(neutralLight, 1.7)
)

const mainLight = new THREE.DirectionalLight(
  neutralLight,
  2
)

mainLight.position.set(4, 6, 5)
scene.add(mainLight)

const backLight = new THREE.DirectionalLight(
  neutralLight,
  0.8
)

backLight.position.set(-4, -2, -4)
scene.add(backLight)

// 7. 可重复使用的几何体
const sphereGeometry = new THREE.SphereGeometry(
  1,
  40,
  28
)

const cylinderGeometry = new THREE.CylinderGeometry(
  1,
  1,
  1,
  24
)

const molecule = new THREE.Group()
scene.add(molecule)

const upDirection = new THREE.Vector3(0, 1, 0)

// 根据元素、突出状态创建材质
function createMaterial(atomIndex) {
  const element = atoms[atomIndex][0]

  const dimmed =
    highlightInput.checked &&
    !hydroxyl.has(atomIndex)

  return new THREE.MeshStandardMaterial({
    color: vizHost.color(elementColors[element]),
    roughness: 0.38,
    metalness: 0.02,
    transparent: dimmed,
    opacity: dimmed ? 0.18 : 1,
    depthWrite: !dimmed
  })
}

// 清除旧模型
// 球体和圆柱体几何数据会继续复用
function clearMolecule() {
  while (molecule.children.length > 0) {
    const mesh = molecule.children[0]

    molecule.remove(mesh)
    mesh.material.dispose()
  }
}

// 添加原子球体
function addAtom(index, radius) {
  const mesh = new THREE.Mesh(
    sphereGeometry,
    createMaterial(index)
  )

  mesh.position.copy(positions[index])
  mesh.scale.setScalar(radius)

  molecule.add(mesh)
}

// 在两个位置之间添加圆柱
function addBondPart(start, end, atomIndex, radius) {
  const direction = end.clone().sub(start)
  const length = direction.length()

  if (length === 0) return

  const mesh = new THREE.Mesh(
    cylinderGeometry,
    createMaterial(atomIndex)
  )

  mesh.position.copy(start).lerp(end, 0.5)

  mesh.scale.set(
    radius,
    length,
    radius
  )

  mesh.quaternion.setFromUnitVectors(
    upDirection,
    direction.normalize()
  )

  molecule.add(mesh)
}

// 是否显示某个原子
function isVisible(index) {
  if (hydrogenInput.checked) return true

  // 隐藏碳上的氢，同时保留羟基上的氢
  return index < 3 || index === 8
}

// 8. 根据控件值重新生成模型
function update() {
  clearMolecule()

  const mode = styleInput.value
  let visibleCount = 0

  atoms.forEach((atom, index) => {
    if (!isVisible(index)) return

    visibleCount += 1

    const element = atom[0]
    let radius

    if (mode === 'space') {
      radius = spaceRadii[element]
    } else if (mode === 'stick') {
      radius = 0.135
    } else {
      radius = ballRadii[element]
    }

    addAtom(index, radius)
  })

  if (mode !== 'space') {
    for (const [first, second] of bonds) {
      if (!isVisible(first) || !isVisible(second)) {
        continue
      }

      const start = positions[first]
      const end = positions[second]
      const middle = start.clone().lerp(end, 0.5)

      const radius = mode === 'stick'
        ? 0.13
        : 0.075

      // 每条键分成两半，分别使用两端元素的颜色
      addBondPart(start, middle, first, radius)
      addBondPart(middle, end, second, radius)
    }
  }

  molecule.scale.setScalar(
    mode === 'space' ? 0.79 : 1
  )

  controls.autoRotate = spinInput.checked

  get('ethanol-count').textContent =
    `显示 ${visibleCount} / 9 个原子`

  if (highlightInput.checked) {
    get('ethanol-info').textContent =
      '突出显示羟基中的氧原子、氢原子及其连接键。'
  } else if (mode === 'space') {
    get('ethanol-info').textContent =
      '空间填充示意采用显示半径，不用于精确测量。'
  } else {
    get('ethanol-info').textContent =
      '拖动旋转，滚轮或双指缩放。坐标为近似教学坐标。'
  }
}

// 9. 绑定控件
for (const input of [
  styleInput,
  spinInput,
  hydrogenInput,
  highlightInput
]) {
  input.addEventListener('input', update)
}

get('ethanol-reset').addEventListener('click', () => {
  controls.reset()

  styleInput.value = 'ball'
  spinInput.checked = false
  hydrogenInput.checked = true
  highlightInput.checked = false

  update()
})

// 10. 根据容器尺寸调整画面
function resize() {
  const width = container.clientWidth

  if (width <= 0) return

  const height = Math.round(
    Math.min(
      width * 0.85,
      screen.availHeight / 2,
      390
    )
  )

  renderer.setSize(width, height)

  camera.aspect = width / height
  camera.updateProjectionMatrix()
}

const resizeObserver = new ResizeObserver(resize)
resizeObserver.observe(container)

// 11. 初始显示与动画循环
update()
resize()

renderer.setAnimationLoop(() => {
  controls.update()
  renderer.render(scene, camera)
})
</script>
````
