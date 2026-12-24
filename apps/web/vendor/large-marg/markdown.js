// Adapted from Fleet’s DOM-only Markdown renderer.
// textContent and never parses HTML, so model output can't inject markup or scripts; links
// are kept only for http(s) and mailto. Covered: paragraphs (single line breaks kept, as in
// chat), headings, bold, italic, strikethrough, inline and fenced code, links, ordered and
// unordered lists (nested by indentation), blockquotes, tables and rules. Rendering a partial
// message (while it streams) is safe: an unclosed fence runs to the end.

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

const indentOf = line => line.match(/^\s*/)[0].replace(/\t/g, "    ").length;
const isBlank = line => !line.trim();
const isTableStart = (lines, index) => lines[index].includes("|") && index + 1 < lines.length && lines[index + 1].includes("-") && TABLE_DIVIDER.test(lines[index + 1]);
const startsBlock = (lines, index) => {
  const line = lines[index];
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line) || isTableStart(lines, index);
};

export function renderMarkdown(text, document) {
  const fragment = document.createDocumentFragment();
  blocks(String(text ?? "").replace(/\r\n?/g, "\n").split("\n"), fragment, document);
  return fragment;
}

function blocks(lines, parent, document) {
  const element = (tag, className) => { const node = document.createElement(tag); if (className) node.className = className; return node; };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (isBlank(line)) { index++; continue; }

    const fence = line.match(FENCE);
    if (fence) {
      const body = [];
      for (index++; index < lines.length && !(lines[index].trim().startsWith(fence[1][0].repeat(fence[1].length)) && !lines[index].trim().replace(/[`~]/g, "")); index++) body.push(lines[index]);
      index++;
      const pre = element("pre"), code = element("code");
      if (fence[2]) { code.className = "language-" + fence[2]; pre.dataset.language = fence[2]; }
      code.textContent = body.join("\n");
      pre.append(code); parent.append(pre);
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      const node = element("h" + heading[1].length);
      inline(heading[2], node, document);
      parent.append(node); index++;
      continue;
    }

    if (RULE.test(line)) { parent.append(element("hr")); index++; continue; }

    if (QUOTE.test(line)) {
      const body = [];
      while (index < lines.length && !isBlank(lines[index]) && QUOTE.test(lines[index])) body.push(lines[index++].match(QUOTE)[1]);
      const quote = element("blockquote");
      blocks(body, quote, document);
      parent.append(quote);
      continue;
    }

    if (isTableStart(lines, index)) {
      const cells = row => row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
      const align = cells(lines[index + 1]).map(cell => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : "");
      const wrap = element("div", "md-table"), table = element("table"), head = element("thead"), body = element("tbody");
      const addRow = (section, values, tag) => {
        const tr = element("tr");
        align.forEach((alignment, column) => {
          const cell = element(tag);
          if (alignment) cell.style.textAlign = alignment;
          inline(values[column] ?? "", cell, document);
          tr.append(cell);
        });
        section.append(tr);
      };
      addRow(head, cells(lines[index]), "th");
      for (index += 2; index < lines.length && !isBlank(lines[index]) && lines[index].includes("|"); index++) addRow(body, cells(lines[index]), "td");
      table.append(head);
      if (body.children.length) table.append(body);
      wrap.append(table); parent.append(wrap);
      continue;
    }

    const item = line.match(ITEM);
    if (item) { index = list(lines, index, parent, document); continue; }

    // Paragraph: until a blank line or another block. Single line breaks are kept.
    const node = element("p");
    let first = true;
    while (index < lines.length && !isBlank(lines[index]) && (first || !startsBlock(lines, index))) {
      if (!first) node.append(element("br"));
      inline(lines[index].trim(), node, document);
      first = false; index++;
    }
    parent.append(node);
  }
}

// A list starting at lines[index]: items at its indent; deeper lines belong to the item above
// (continuations or nested lists). Returns the index after the list.
function list(lines, index, parent, document) {
  const [, space, marker] = lines[index].match(ITEM);
  const base = indentOf(space), ordered = /\d/.test(marker);
  const node = document.createElement(ordered ? "ol" : "ul");
  if (ordered && parseInt(marker, 10) !== 1) node.start = parseInt(marker, 10);
  const items = [];
  let loose = false; // items separated by blank lines render as paragraphs
  while (index < lines.length) {
    const line = lines[index];
    const match = line.match(ITEM);
    if (match && indentOf(match[1]) === base && /\d/.test(match[2]) === ordered) {
      items.push({ lines: [match[3]], width: base + match[2].length + 1, loose: false });
      index++;
      continue;
    }
    if (isBlank(line)) {
      // A blank line continues the list only if more of it follows.
      let next = index + 1;
      while (next < lines.length && isBlank(lines[next])) next++;
      const after = lines[next];
      const continues = after !== undefined && (indentOf(after) > base || (ITEM.test(after) && indentOf(after.match(ITEM)[1]) === base && /\d/.test(after.match(ITEM)[2]) === ordered));
      if (!continues) break;
      if (indentOf(after) <= base) loose = true;
      items.at(-1).lines.push(""); index++;
      continue;
    }
    if (indentOf(line) > base || (!startsBlock(lines, index) && items.at(-1).lines.at(-1) !== "")) {
      const item = items.at(-1);
      item.lines.push(indentOf(line) > base ? line.replace(/^\s+/, " ".repeat(Math.max(0, indentOf(line) - item.width))) : line.trim());
      index++;
      continue;
    }
    break;
  }
  for (const item of items) {
    const li = document.createElement("li");
    while (item.lines.length > 1 && item.lines.at(-1) === "") item.lines.pop();
    const rest = item.lines.slice(1);
    // A one-paragraph item in a tight list renders inline; anything more renders as blocks.
    if (!loose && !rest.includes("") && !rest.some((_, offset) => startsBlock(item.lines, offset + 1))) {
      item.lines.forEach((text, line) => { if (line) li.append(document.createElement("br")); inline(text.trim(), li, document); });
    } else {
      blocks(item.lines, li, document);
    }
    node.append(li);
  }
  parent.append(node);
  return index;
}

// Inline spans: code first (its contents stay literal), then emphasis and links.
const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__(?!\w)|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([\s\S]*?[^\s*])\*|(?<![\w])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\w])|\[([^\]]+)\]\(\s*([^)\s]+)\s*\)|\\([\\`*_{}[\]()#+\-.!|~>])/g;

function inline(text, parent, document) {
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) parent.append(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, , code, bold, boldAlt, strike, italic, italicAlt, label, href, escaped] = match;
    if (escaped !== undefined) { parent.append(escaped); continue; }
    if (code !== undefined) {
      const node = document.createElement("code");
      node.textContent = code.length > 2 && code.startsWith(" ") && code.endsWith(" ") ? code.slice(1, -1) : code;
      parent.append(node);
      continue;
    }
    if (label !== undefined) {
      const url = safeUrl(href);
      if (!url) { inline(label, parent, document); continue; }
      const node = document.createElement("a");
      node.href = url; node.target = "_blank"; node.rel = "noopener noreferrer";
      inline(label, node, document);
      parent.append(node);
      continue;
    }
    const tag = bold !== undefined || boldAlt !== undefined ? "strong" : strike !== undefined ? "del" : "em";
    const node = document.createElement(tag);
    inline(bold ?? boldAlt ?? strike ?? italic ?? italicAlt, node, document);
    parent.append(node);
  }
  if (last < text.length) parent.append(text.slice(last));
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
