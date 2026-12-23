import katex, { type KatexOptions } from "katex";
import type {
  RendererThis,
  Token,
  TokenizerAndRendererExtension,
  TokenizerThis,
  Tokens,
} from "marked";

const KATEX_BASE_OPTIONS: KatexOptions = {
  throwOnError: false,
  strict: false,
  trust: false,
  output: "htmlAndMathml",
  maxSize: 500,
  maxExpand: 1000,
};

interface MathToken extends Tokens.Generic {
  type: "blockMath" | "inlineMath";
  raw: string;
  text: string;
  displayMode: boolean;
}

interface MathPlaceholderBucket {
  prefix: string;
  replacements: Map<string, string>;
}

// Synchronous stack supporting nested renderSafeMarkdown calls (e.g. inside <details>).
const mathCollectorStack: MathPlaceholderBucket[] = [];
let mathBatchSequence = 0;

/**
 * Run a synchronous Markdown parse + sanitize pass while collecting KaTeX HTML
 * into per-call placeholders so `sanitize-html` does not strip KaTeX's MathML,
 * SVG, or inline layout styles while untrusted HTML outside math remains strictly
 * sanitized.
 */
export function withSafeMathPlaceholders(
  source: string,
  renderAndSanitize: () => string,
): string {
  // Choose a prefix guaranteed not to appear in the input so untrusted markdown
  // can never forge or collide with a placeholder.
  let prefix = `YEP_MARKDOWN_MATH_${++mathBatchSequence}_`;
  while (source.includes(prefix)) {
    prefix = `YEP_MARKDOWN_MATH_${++mathBatchSequence}_`;
  }

  const bucket: MathPlaceholderBucket = {
    prefix,
    replacements: new Map(),
  };
  mathCollectorStack.push(bucket);
  try {
    const sanitized = renderAndSanitize();
    if (bucket.replacements.size === 0) {
      return sanitized;
    }
    return restoreMathPlaceholders(sanitized, bucket.replacements);
  } finally {
    mathCollectorStack.pop();
  }
}

function registerMathHtml(html: string): string {
  const active = mathCollectorStack.at(-1);
  if (!active) {
    return html;
  }
  const placeholder = `${active.prefix}${active.replacements.size}_END`;
  active.replacements.set(placeholder, html);
  return placeholder;
}

function restoreMathPlaceholders(
  html: string,
  replacements: ReadonlyMap<string, string>,
): string {
  let restored = html;
  for (const [placeholder, mathHtml] of replacements) {
    // Use split/join instead of String.prototype.replace with a string value so
    // `$` sequences inside KaTeX's `<annotation>` TeX source are never interpreted.
    restored = restored.split(placeholder).join(mathHtml);
  }
  return restored;
}

export function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && source[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

export function findUnescapedDelimiter(
  source: string,
  delimiter: "$$" | "\\]" | "\\)",
  fromIndex = 0,
): number {
  let idx = source.indexOf(delimiter, fromIndex);
  while (idx !== -1) {
    if (!isEscaped(source, idx)) {
      return idx;
    }
    idx = source.indexOf(delimiter, idx + 1);
  }
  return -1;
}

function hasBlankLine(text: string): boolean {
  return /\r?\n[ \t]*\r?\n/.test(text);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderKatexMarkup(
  expression: string,
  displayMode: boolean,
): string | null {
  try {
    return katex.renderToString(expression, {
      ...KATEX_BASE_OPTIONS,
      displayMode,
    });
  } catch {
    return null;
  }
}

function renderBlockMathHtml(expression: string, raw: string): string {
  const katexHtml = renderKatexMarkup(expression, true);
  if (!katexHtml) {
    return `<p>${escapeHtml(raw.trim())}</p>\n`;
  }
  return registerMathHtml(
    `<div class="markdown-math-block" tabindex="0">${katexHtml}</div>\n`,
  );
}

function renderInlineMathHtml(
  expression: string,
  displayMode: boolean,
  raw: string,
): string {
  const katexHtml = renderKatexMarkup(expression, displayMode);
  if (!katexHtml) {
    return escapeHtml(raw);
  }
  const wrapped = displayMode
    ? `<span class="markdown-math-block markdown-math-block--inline" tabindex="0">${katexHtml}</span>`
    : `<span class="markdown-math-inline">${katexHtml}</span>`;
  return registerMathHtml(wrapped);
}

function matchBlockMathDelimiter(
  src: string,
  openRegex: RegExp,
  closingDelimiter: "$$" | "\\]",
): { raw: string; text: string } | null {
  const openMatch = openRegex.exec(src);
  if (!openMatch) return null;

  const contentStart = openMatch[0].length;
  let searchFrom = contentStart;
  while (searchFrom < src.length) {
    const closeIdx = findUnescapedDelimiter(src, closingDelimiter, searchFrom);
    if (closeIdx === -1) return null;

    const afterClose = closeIdx + closingDelimiter.length;
    const lineEndIdx = src.indexOf("\n", afterClose);
    const trailingOnLine =
      lineEndIdx === -1
        ? src.slice(afterClose)
        : src.slice(afterClose, lineEndIdx);

    if (/^[ \t]*\r?$/.test(trailingOnLine)) {
      const expression = src.slice(contentStart, closeIdx).trim();
      if (!expression) return null;
      const rawEnd = lineEndIdx === -1 ? src.length : lineEndIdx + 1;
      return {
        raw: src.slice(0, rawEnd),
        text: expression,
      };
    }

    // Trailing non-whitespace text on the same line (e.g. `$$x$$ and more`)
    // means this is not a standalone math block; let inline math handle it.
    if (!src.slice(contentStart, closeIdx).includes("\n")) {
      return null;
    }

    searchFrom = afterClose;
  }

  return null;
}

function findNextInlineMathStart(src: string): number {
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "$" && !isEscaped(src, i)) {
      return i;
    }
    if (
      ch === "\\" &&
      (src[i + 1] === "(" || src[i + 1] === "[") &&
      !isEscaped(src, i)
    ) {
      return i;
    }
    i++;
  }
  return -1;
}

function tokenizeInlineDollar(
  src: string,
  tokens: Token[],
): MathToken | undefined {
  if (!src.startsWith("$") || src.startsWith("$$")) return undefined;

  const firstChar = src[1];
  if (!firstChar || /\s/.test(firstChar)) return undefined;

  // Avoid false positives when `$` is glued to an ASCII identifier/number or `$`
  // (e.g. `foo$bar`, `100$`, `\$$x$`), while allowing CJK punctuation/characters
  // directly before `$` (e.g. `其中$x > 0$表示`).
  const prevToken = tokens.at(-1);
  if (prevToken) {
    const prevChar = prevToken.raw.slice(-1);
    if (/[A-Za-z0-9$]/.test(prevChar)) {
      return undefined;
    }
  }

  for (let i = 1; i < src.length; i++) {
    if (src[i] === "\n") {
      // Do not span across blank lines.
      const rest = src.slice(i);
      if (/^\n[ \t]*\r?\n/.test(rest)) {
        return undefined;
      }
    }
    if (src[i] !== "$" || isEscaped(src, i)) continue;
    if (src[i + 1] === "$") {
      // Skip `$$` inside or after inline scan; not a valid single-dollar close.
      i++;
      continue;
    }
    const beforeClose = src[i - 1];
    if (!beforeClose || /\s/.test(beforeClose)) {
      continue;
    }
    const afterClose = src[i + 1];
    // Reject `$5 and $10` (digit after `$`) and `$HOME/$PATH` (letter after `$`),
    // while allowing whitespace, punctuation, and CJK characters (`$x$表示`).
    if (afterClose && /[A-Za-z0-9]/.test(afterClose)) {
      continue;
    }

    const expression = src.slice(1, i);
    if (!expression.trim()) return undefined;
    return {
      type: "inlineMath",
      raw: src.slice(0, i + 1),
      text: expression,
      displayMode: false,
    };
  }

  return undefined;
}

function tokenizeInlineMath(
  this: TokenizerThis,
  src: string,
  tokens: Token[],
): MathToken | undefined {
  // 1. Inline-positioned display math `$$...$$` (e.g. inside list items or paragraphs)
  if (src.startsWith("$$")) {
    const closeIdx = findUnescapedDelimiter(src, "$$", 2);
    if (closeIdx === -1) return undefined;
    const expression = src.slice(2, closeIdx).trim();
    if (!expression || hasBlankLine(expression)) return undefined;
    return {
      type: "inlineMath",
      raw: src.slice(0, closeIdx + 2),
      text: expression,
      displayMode: true,
    };
  }

  // 2. Inline-positioned display math `\[...\]`
  if (src.startsWith("\\[")) {
    const closeIdx = findUnescapedDelimiter(src, "\\]", 2);
    if (closeIdx === -1) return undefined;
    const expression = src.slice(2, closeIdx).trim();
    if (!expression || hasBlankLine(expression)) return undefined;
    return {
      type: "inlineMath",
      raw: src.slice(0, closeIdx + 2),
      text: expression,
      displayMode: true,
    };
  }

  // 3. Inline math `\(...\)`
  if (src.startsWith("\\(")) {
    const closeIdx = findUnescapedDelimiter(src, "\\)", 2);
    if (closeIdx === -1) return undefined;
    const expression = src.slice(2, closeIdx);
    if (!expression.trim() || hasBlankLine(expression)) return undefined;
    return {
      type: "inlineMath",
      raw: src.slice(0, closeIdx + 2),
      text: expression.trim(),
      displayMode: false,
    };
  }

  // 4. Inline math `$...$`
  return tokenizeInlineDollar(src, tokens);
}

export const blockMathExtension: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  start(src: string) {
    const match = /\n {0,3}(?:\$\$|\\\[)/.exec(src);
    return match ? match.index + 1 : undefined;
  },
  tokenizer(this: TokenizerThis, src: string): MathToken | undefined {
    const dollarMatch = matchBlockMathDelimiter(src, /^ {0,3}\$\$/, "$$");
    if (dollarMatch) {
      return {
        type: "blockMath",
        raw: dollarMatch.raw,
        text: dollarMatch.text,
        displayMode: true,
      };
    }

    const bracketMatch = matchBlockMathDelimiter(src, /^ {0,3}\\\[/, "\\]");
    if (bracketMatch) {
      return {
        type: "blockMath",
        raw: bracketMatch.raw,
        text: bracketMatch.text,
        displayMode: true,
      };
    }

    return undefined;
  },
  renderer(this: RendererThis, token: Tokens.Generic): string {
    const mathToken = token as MathToken;
    return renderBlockMathHtml(mathToken.text, mathToken.raw);
  },
};

export const inlineMathExtension: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  start(src: string) {
    const idx = findNextInlineMathStart(src);
    return idx === -1 ? undefined : idx;
  },
  tokenizer: tokenizeInlineMath,
  renderer(this: RendererThis, token: Tokens.Generic): string {
    const mathToken = token as MathToken;
    return renderInlineMathHtml(
      mathToken.text,
      mathToken.displayMode,
      mathToken.raw,
    );
  },
};
