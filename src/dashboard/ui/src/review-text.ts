// Build elements from the formatting we display and treat report text as data.
const appendInline = (element: HTMLElement, text: string): void => {
  let end = 0;
  for (const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/gu)) {
    element.append(text.slice(end, match.index));
    const emphasis = document.createElement(
      match[1] === undefined ? "strong" : "code",
    );
    emphasis.textContent = match[1] ?? match[2];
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

export const renderReviewText = (text: string): HTMLElement => {
  const output = document.createElement("div");
  output.className = "review-text";
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  let paragraph: string[] = [];
  let list: HTMLUListElement | HTMLOListElement | undefined;
  const flush = (): void => {
    if (paragraph.length === 0) return;
    const p = document.createElement("p");
    appendInline(p, paragraph.join("\n"));
    output.append(p);
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const heading = /^#{1,6}\s+(.+)$/u.exec(line);
    const bullet = /^\s*([-*+]|\d+\.)\s+(.+)$/u.exec(line);
    if (bullet === null) list = undefined;
    if (line.startsWith("```")) {
      flush();
      const code = document.createElement("code");
      const block: string[] = [];
      while (++index < lines.length && !lines[index].startsWith("```"))
        block.push(lines[index]);
      code.textContent = block.join("\n");
      const pre = document.createElement("pre");
      pre.append(code);
      output.append(pre);
    } else if (heading !== null) {
      flush();
      const title = document.createElement("h4");
      appendInline(title, heading[1]);
      output.append(title);
    } else if (bullet !== null) {
      flush();
      const tag = /\d/u.test(bullet[1]) ? "ol" : "ul";
      if (list?.localName !== tag) {
        list = document.createElement(tag);
        output.append(list);
      }
      const item = document.createElement("li");
      appendInline(item, bullet[2]);
      list.append(item);
    } else if (line.trim() === "") {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return output;
};
