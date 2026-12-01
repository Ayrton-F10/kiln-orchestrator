// Build elements from the formatting we display and treat report text as data.
const INLINE = /`(?<code>[^`\n]+)`|\*\*(?<strong>[^*\n]+)\*\*/gu;
const HEADING = /^#{1,6}\s+(?<title>.+)$/u;
const BULLET = /^\s*(?<marker>[-*+]|\d+\.)\s+(?<text>.+)$/u;

type ListElement = HTMLUListElement | HTMLOListElement;
type ListTag = "ol" | "ul";

interface BlockState {
  paragraph: string[];
  list: ListElement | undefined;
}

interface RenderContext {
  readonly output: HTMLElement;
  readonly state: BlockState;
}

const appendInline = (element: HTMLElement, text: string): void => {
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const code = match.groups?.["code"];
    const strong = match.groups?.["strong"];
    element.append(text.slice(end, match.index));
    const emphasis = document.createElement(
      code === undefined ? "strong" : "code",
    );
    emphasis.textContent = code ?? strong ?? "";
    element.append(emphasis);
    end = match.index + match[0].length;
  }
  element.append(text.slice(end));
};

export const reviewTextStyles = `
  .review-text { white-space: normal; overflow-wrap: anywhere; line-height: 1.6; }
  .review-text > * { margin-block: 0 8px; }
  .review-text > :last-child { margin-bottom: 0; }
  .review-text h4 { font-size: 13px; }
  .review-text p, .review-text li { white-space: pre-line; }
  .review-text ul, .review-text ol { padding-inline-start: 20px; }
  .review-text code { font: .92em var(--mono); background: var(--bg-elev); border-radius: 4px; padding: 1px 3px; }
  .review-text pre { background: var(--bg-elev); border-radius: 7px; overflow: auto; padding: 8px; }
  .review-text pre code { padding: 0; }
`;

const flush = (output: HTMLElement, state: BlockState): void => {
  if (state.paragraph.length === 0) {
    return;
  }
  const paragraph = document.createElement("p");
  appendInline(paragraph, state.paragraph.join("\n"));
  output.append(paragraph);
  state.paragraph = [];
};

const startList = (
  output: HTMLElement,
  state: BlockState,
  tag: ListTag,
): ListElement => {
  const { list } = state;
  if (list !== undefined && list.localName === tag) {
    return list;
  }
  const created = document.createElement(tag);
  state.list = created;
  output.append(created);
  return created;
};

const readCodeBlock = (
  lines: readonly string[],
  start: number,
): { readonly pre: HTMLPreElement; readonly next: number } => {
  const block: string[] = [];
  let index = start;
  while (index < lines.length && !lines[index].startsWith("```")) {
    block.push(lines[index]);
    index++;
  }
  const code = document.createElement("code");
  code.textContent = block.join("\n");
  const pre = document.createElement("pre");
  pre.append(code);
  return { pre, next: index };
};

const renderCodeBlock = (
  context: RenderContext,
  lines: readonly string[],
  index: number,
): number => {
  flush(context.output, context.state);
  const { pre, next } = readCodeBlock(lines, index + 1);
  context.output.append(pre);
  return next;
};

const renderHeading = (
  context: RenderContext,
  heading: RegExpExecArray,
  index: number,
): number => {
  flush(context.output, context.state);
  const title = document.createElement("h4");
  appendInline(title, heading.groups?.["title"] ?? "");
  context.output.append(title);
  return index;
};

const renderBullet = (
  context: RenderContext,
  bullet: RegExpExecArray,
  index: number,
): number => {
  flush(context.output, context.state);
  const marker = bullet.groups?.["marker"] ?? "";
  const text = bullet.groups?.["text"] ?? "";
  const tag: ListTag = /\d/u.test(marker) ? "ol" : "ul";
  const list = startList(context.output, context.state, tag);
  const item = document.createElement("li");
  appendInline(item, text);
  list.append(item);
  return index;
};

const renderLine = (
  context: RenderContext,
  lines: readonly string[],
  index: number,
): number => {
  const line = lines[index];
  const bullet = BULLET.exec(line);
  if (bullet === null) {
    context.state.list = undefined;
  }
  if (line.startsWith("```")) {
    return renderCodeBlock(context, lines, index);
  }
  const heading = HEADING.exec(line);
  if (heading !== null) {
    return renderHeading(context, heading, index);
  }
  if (bullet !== null) {
    return renderBullet(context, bullet, index);
  }
  if (line.trim() === "") {
    flush(context.output, context.state);
    return index;
  }
  context.state.paragraph.push(line);
  return index;
};

export const renderReviewText = (text: string): HTMLElement => {
  const output = document.createElement("div");
  output.className = "review-text";
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const context: RenderContext = {
    output,
    state: { paragraph: [], list: undefined },
  };
  for (let index = 0; index < lines.length; index++) {
    index = renderLine(context, lines, index);
  }
  flush(context.output, context.state);
  return output;
};
