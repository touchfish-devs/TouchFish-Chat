// Regression tests for frontend/src/lib/markdown.ts (bundled on the fly with esbuild).
import { build } from 'file:///D:/TFAI/frontend/node_modules/esbuild/lib/main.js';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

const out = 'D:/TFAI/tests/_md_bundle.mjs';
await build({
  entryPoints: ['D:/TFAI/frontend/src/lib/markdown.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'silent',
});
const { renderMarkdown } = await import(pathToFileURL(out).href);
fs.rmSync(out, { force: true });

let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('  PASS', name);
  else { console.log('  FAIL', name, String(extra).slice(0, 300)); failed++; }
};
const katexCount = (html) => (html.match(/class="katex"/g) || []).length;

// 1. currency must stay literal (not math)
{
  const html = renderMarkdown('金额 $5，现价 $10 元，便宜了一半');
  check('currency not rendered as math', katexCount(html) === 0 && html.includes('$5，现价 $10'), html.slice(0, 200));
  const html2 = renderMarkdown('价格 $5 和 $10');
  check('two prices stay literal', katexCount(html2) === 0 && html2.includes('$5') && html2.includes('$10'), html2.slice(0, 200));
}

// 2. \[ \] inside inline code spans must not be converted
{
  const html = renderMarkdown('代码 `\\[x\\]` 和 `\\(y\\)` 结束');
  check('inline code keeps \\[x\\] literal', html.includes('\\[x\\]') && html.includes('\\(y\\)') && katexCount(html) === 0, html.slice(0, 300));
  const html2 = renderMarkdown('双反引号 ``a `\\[x\\]` b`` 结束');
  check('double-backtick code span untouched', html2.includes('\\[x\\]') && katexCount(html2) === 0, html2.slice(0, 300));
  const html3 = renderMarkdown('外面 \\[x^2\\] 要转换');
  check('real \\[...\\] still converts to math', katexCount(html3) >= 1, html3.slice(0, 200));
  const fenced = renderMarkdown('```\n\\[x\\]\n```\n\n之后 \\[y\\] 转换');
  check('fenced code keeps \\[x\\], later converts', fenced.includes('\\[x\\]') && katexCount(fenced) >= 1, fenced.slice(0, 300));
}

// 3. trailing text after closing $$ must be preserved
{
  const html = renderMarkdown('$$\nx=1\n$$ 后面还有文字');
  check('multiline display math keeps trailing text', katexCount(html) >= 1 && html.includes('后面还有文字'), html.slice(0, 300));
  const html2 = renderMarkdown('$$x+1=2$$ 尾巴文字留着');
  check('single-line display math keeps trailing text', katexCount(html2) >= 1 && html2.includes('尾巴文字留着'), html2.slice(0, 300));
  const html3 = renderMarkdown('前面文字 $$a+b$$ 中间 $$c$$ 后面');
  check('inline display math pair keeps surrounding text', katexCount(html3) >= 2 && html3.includes('前面文字') && html3.includes('中间') && html3.includes('后面'), html3.slice(0, 300));
}

// 4. unclosed $$ stays literal and doesn't swallow later content
{
  const html = renderMarkdown('$$\n未闭合的内容\n\n后续段落 $x$ 正常公式');
  check('unclosed $$ stays literal', html.includes('未闭合的内容') && html.includes('$$') && html.includes('后续段落'), html.slice(0, 300));
  check('math after unclosed $$ still renders', katexCount(html) >= 1, html.slice(0, 300));
  const html2 = renderMarkdown('段落里 $$ 未闭合只有一段内容');
  check('inline unclosed $$ literal', html2.includes('未闭合只有一段内容') && html2.includes('$$'), html2.slice(0, 200));
}

// 5. normal math still works
{
  const html = renderMarkdown('行内 $x^2 + y^2 = r^2$ 正常，独立 $$\\frac{1}{2}$$ 也正常');
  check('normal inline math', katexCount(html) >= 2, html.slice(0, 200));
  const html2 = renderMarkdown('价格与公式：$5 与 $x$ 和 $10');
  check('mixed currency and math renders', katexCount(html2) === 1 && html2.includes('$5') && html2.includes('$10') && !html2.includes('katex-error'), html2.slice(0, 300));
}

// 6. chemistry \ce{...} (mhchem) must render, not error
{
  const html = renderMarkdown('锌与稀硫酸反应：$\\ce{Zn + 2H+ -> Zn^2+ + H2 ^}$ 生成氢气');
  check('chem \\ce renders via mhchem', katexCount(html) === 1 && !html.includes('katex-error'), html.slice(0, 300));
  const html2 = renderMarkdown('$$\\ce{2H2 + O2 ->[点燃] 2H2O}$$');
  check('display chem equation renders', katexCount(html2) >= 1 && !html2.includes('katex-error'), html2.slice(0, 300));
}

console.log(failed ? `FAILED: ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
