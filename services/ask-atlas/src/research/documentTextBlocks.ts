import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Parent = DefaultTreeAdapterTypes.ParentNode;

const omittedTags = new Set(["script", "style", "noscript", "template", "nav", "footer"]);

const blockTags = new Set(["p", "li", "h1", "h2", "h3", "h4", "td", "dd"]);

function* visibleNodes(root: Parent): Generator<DefaultTreeAdapterTypes.ChildNode> {
  const remaining = root.childNodes.slice().reverse();

  while (remaining.length) {
    const node = remaining.pop();

    if (!node) break;

    if ("tagName" in node) {
      if (
        omittedTags.has(node.tagName) ||
        node.attrs.some(
          ({ name, value }) => name === "hidden" || (name === "aria-hidden" && value === "true"),
        )
      )
        continue;

      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
        remaining.push(node.childNodes[index]);
      }
    }

    yield node;
  }
}

function elementText(root: Parent): string {
  const text: string[] = [];

  for (const node of visibleNodes(root)) {
    if (node.nodeName === "#text" && "value" in node) text.push(node.value);
  }

  return text.join("").replace(/\s+/g, " ").trim();
}

function contentRoot(document: DefaultTreeAdapterTypes.Document): Parent {
  let body: Parent = document;

  for (const node of visibleNodes(document)) {
    if (!("tagName" in node)) continue;

    if (node.tagName === "body") body = node;

    if (node.tagName === "main" || node.tagName === "article") return node;
  }

  return body;
}

export function documentTextBlocks(html: string): string[] {
  const root = contentRoot(parse(html, { scriptingEnabled: true }));
  const blocks: string[] = [];

  for (const node of visibleNodes(root)) {
    if ("tagName" in node && blockTags.has(node.tagName)) blocks.push(elementText(node));
  }

  return blocks;
}
