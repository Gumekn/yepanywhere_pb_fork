import { describe, expect, it } from "vitest";
import {
  BlockDetector,
  type CompletedBlock,
} from "../../src/augments/block-detector.js";
import { renderMarkdownToHtml } from "../../src/augments/markdown-augments.js";
import {
  renderSafeInlineMarkdown,
  renderSafeMarkdown,
} from "../../src/augments/safe-markdown.js";
import { createStreamCoordinator } from "../../src/augments/stream-coordinator.js";

describe("KaTeX math rendering", () => {
  it("renders inline-positioned $$...$$ inside a nested Chinese list item without corrupting LaTeX escapes", async () => {
    const markdown = [
      "2. 极简“单 Token 截断对数概率差”替代全词表 KL：",
      "",
      "   - 冻结专家只需对学生刚生成的序列做一次批量 Prefill，不输出 15万–20万维的全词表分布，只取学生实际采样出的那个 Token 的对数概率差并做双侧截断： $$A_{i,t}^{(d)} = \\text{clip}\\!\\left(\\log \\pi_{\\text{expert}}^{(d)}(y_{i,t} \\mid x, y_{i,<t}) - \\log \\pi_{\\text{student}}(y_{i,t} \\mid x, y_{i,<t}),\\; c_{\\text{low}},\\; c_{\\text{high}}\\right)$$",
      "   - 反直觉的工程发现：在 3T + FP4 低精度多域合流下，**不做 Batch 中心化、不做标准差归一化**反而最稳。",
    ].join("\n");

    const fromSafe = renderSafeMarkdown(markdown);
    const fromAugments = await renderMarkdownToHtml(markdown);

    for (const html of [fromSafe, fromAugments]) {
      expect(html).toContain(
        'class="markdown-math-block markdown-math-block--inline"',
      );
      expect(html).toContain('class="katex-display"');
      expect(html).toContain('class="katex"');
      expect(html).toContain("<math ");
      // LaTeX spacing commands and `<t` subscript must remain intact inside TeX annotation.
      expect(html).toContain("\\text{clip}\\!\\left(");
      expect(html).toContain(",\\; c_{\\text{low}},\\; c_{\\text{high}}");
      expect(html).toContain("y_{i,&lt;t}");
      expect(html).not.toContain("$$A_{i,t}");
      expect(html).toContain(
        "<strong>不做 Batch 中心化、不做标准差归一化</strong>",
      );
    }
  });

  it("renders standalone single-line and multi-line $$ and \\[ display math blocks", async () => {
    const singleDollar = "$$E = mc^2$$";
    const multiDollar = [
      "$$",
      "\\begin{aligned}",
      "a &= b + c \\\\",
      "d &= e + f",
      "\\end{aligned}",
      "$$",
    ].join("\n");
    const multiBracket = ["\\[", "\\sum_{i=1}^{n} x_i = S", "\\]"].join("\n");

    for (const source of [singleDollar, multiDollar, multiBracket]) {
      const safeHtml = renderSafeMarkdown(source);
      const augmentHtml = await renderMarkdownToHtml(source);
      for (const html of [safeHtml, augmentHtml]) {
        expect(html).toContain(
          '<div class="markdown-math-block" tabindex="0">',
        );
        expect(html).toContain('class="katex-display"');
        expect(html).not.toContain("$$");
        expect(html).not.toContain("\\[");
      }
    }
  });

  it("renders inline $...$, \\(...\\), and inline \\[...\\] including adjacent CJK text", () => {
    const cjkInline = renderSafeMarkdown(
      "其中$x_i > 0$表示正数，且$a$和$b$满足 $a + b = c$。",
    );
    expect(cjkInline.match(/class="markdown-math-inline"/g)).toHaveLength(4);
    expect(cjkInline).not.toContain("$x_i");

    const parenInline = renderSafeMarkdown(
      "设 \\(f(x) = x^2\\) 且 \\[g(x) = \\sqrt{x}\\]。",
    );
    expect(parenInline).toContain('class="markdown-math-inline"');
    expect(parenInline).toContain(
      'class="markdown-math-block markdown-math-block--inline"',
    );
    expect(parenInline).not.toContain("\\(f(x)");
    expect(parenInline).not.toContain("\\[g(x)");

    const escapedDollarInMath = renderSafeMarkdown("价格公式 $\\$ + x$ 结束。");
    expect(escapedDollarInMath).toContain('class="markdown-math-inline"');
    expect(escapedDollarInMath).toContain("\\$ + x");
  });

  it("does not misparse currency, shell variables, escaped dollars, or code", () => {
    const nonMathCases = [
      "The price is between $5 and $10, or $20 total.",
      "Budget range: $100-$200 per month.",
      "Paths like $HOME/$PATH and $FOO and $BAR stay plain text.",
      "Escaped \\$x$ and \\$5 and \\$10 are not math.",
      "Inline code `$x^2$` and `$$a + b$$` and `\\(y\\)` must stay code.",
      "```latex\n$$E = mc^2$$\n```",
    ];

    for (const source of nonMathCases) {
      const html = renderSafeMarkdown(source);
      expect(html, `unexpected katex for: ${source}`).not.toContain("katex");
    }
  });

  it("renders math inside markdown tables and <details> blocks safely", () => {
    const tableHtml = renderSafeMarkdown(
      "| 名称 | 公式 |\n| --- | --- |\n| 概率 | $p(y \\mid x)$ |",
    );
    expect(tableHtml).toContain("<table>");
    expect(tableHtml).toContain('class="markdown-math-inline"');

    const detailsHtml = renderSafeMarkdown(
      "<details><summary>展开公式 $a + b$</summary>\n\n$$\nc = \\frac{1}{2}\n$$\n\n</details>",
    );
    expect(detailsHtml).toContain('class="markdown-details"');
    expect(detailsHtml).toContain('class="markdown-math-inline"');
    expect(detailsHtml).toContain(
      '<div class="markdown-math-block" tabindex="0">',
    );
  });

  it("keeps HTML sanitization strict, prevents placeholder forgery, and survives macro bombs", () => {
    const withScript = renderSafeMarkdown(
      "Prefix <script>alert(1)</script> $x^2 + 1$ <img src=x onerror=alert(2)>",
    );
    expect(withScript).not.toContain("<script>");
    expect(withScript).not.toContain("<img");
    expect(withScript).toContain("&lt;script&gt;");
    expect(withScript).toContain('class="markdown-math-inline"');

    const forged = renderSafeMarkdown("YEP_MARKDOWN_MATH_1_0_END $x^2$");
    expect(forged).toContain("YEP_MARKDOWN_MATH_1_0_END");
    expect(forged).toContain('class="markdown-math-inline"');

    const untrustedHref = renderSafeMarkdown(
      "$\\href{javascript:alert(1)}{click}$",
    );
    expect(untrustedHref).not.toContain("<a ");
    expect(untrustedHref).not.toContain("href=");

    const macroBomb = renderSafeMarkdown("$$\\def\\a{\\a}\\a$$");
    expect(macroBomb).toBeTruthy();
  });

  it("renders complete inline math in pending streaming text while keeping incomplete math raw", () => {
    const incomplete = renderSafeInlineMarkdown("正在推导 $x + \\frac{1}{");
    expect(incomplete).not.toContain("katex");
    expect(incomplete).toContain("$x + \\frac{1}{");

    const complete = renderSafeInlineMarkdown("结果是 $x + 1$");
    expect(complete).toContain('class="markdown-math-inline"');
  });
});

describe("BlockDetector and StreamCoordinator math blocks", () => {
  it("keeps multi-line $$ blocks intact across internal blank lines and matches char-by-char streaming", () => {
    const input = [
      "推导如下：",
      "$$",
      "a = 1",
      "",
      "b = 2",
      "$$",
      "后续说明。",
      "",
    ].join("\n");

    const wholeDetector = new BlockDetector();
    const wholeBlocks = [
      ...wholeDetector.feed(input),
      ...wholeDetector.flush(),
    ];

    const charDetector = new BlockDetector();
    const charBlocks: CompletedBlock[] = [];
    for (const ch of input) {
      charBlocks.push(...charDetector.feed(ch));
    }
    charBlocks.push(...charDetector.flush());

    expect(wholeBlocks).toHaveLength(3);
    expect(wholeBlocks[0]).toMatchObject({
      type: "paragraph",
      content: "推导如下：",
    });
    expect(wholeBlocks[1]).toMatchObject({
      type: "math",
      content: "$$\na = 1\n\nb = 2\n$$",
    });
    expect(wholeBlocks[2]).toMatchObject({
      type: "paragraph",
      content: "后续说明。",
    });
    expect(charBlocks).toEqual(wholeBlocks);
  });

  it("streams display math blocks through StreamCoordinator into KaTeX HTML", async () => {
    const coordinator = await createStreamCoordinator();
    const r1 = await coordinator.onChunk("公式：\n$$\nA_{i,t} = x\n");
    expect(r1.augments.some((a) => a.html.includes("公式："))).toBe(true);

    const r2 = await coordinator.onChunk("$$\n");
    expect(r2.augments).toHaveLength(1);
    expect(r2.augments[0]?.type).toBe("math");
    expect(r2.augments[0]?.html).toContain('class="markdown-math-block"');
    expect(r2.augments[0]?.html).toContain('class="katex-display"');
  });
});
