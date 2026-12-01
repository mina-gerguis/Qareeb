import DOMPurify from "isomorphic-dompurify";

/**
 * Sanitize admin-authored rich-text HTML before it is rendered with
 * dangerouslySetInnerHTML.
 *
 * The blog/docs editors accept raw HTML (including a source view), so
 * rendering `content` unsanitized is stored XSS: any compromised admin
 * account — or any future writer role — could inject <script>, event
 * handlers, or javascript: links that run in every visitor's browser.
 *
 * Only formatting/content tags survive. Scripts, iframes, forms, event
 * handler attributes, inline styles, and javascript:/data: URLs are
 * stripped by DOMPurify. Links keep href/src; callers that need
 * target="_blank" links should add rel="noopener noreferrer" in markup.
 */
const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
  "img",
  "figure",
  "figcaption",
  "div",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "hr",
  "pre",
  "code",
  "sub",
  "sup",
  "mark",
];

const ALLOWED_ATTR = [
  "href",
  "src",
  "alt",
  "title",
  "class",
  "id",
  "target",
  "rel",
  "width",
  "height",
  "loading",
  "colspan",
  "rowspan",
  "start",
];

export function sanitizeHtml(html: string): string {
  if (!html) return "";
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ["script", "style", "iframe", "form", "input", "object", "embed", "link", "meta", "base"],
    FORBID_ATTR: ["style", "onerror", "onload"],
    ALLOW_DATA_ATTR: false,
    // Do NOT set KEEP_CONTENT: false — in this DOMPurify version it
    // strips the text content of allowed elements too. The default
    // (true) keeps text while still removing forbidden tags.
  });
}
