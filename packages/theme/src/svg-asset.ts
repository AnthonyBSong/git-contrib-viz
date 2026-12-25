/**
 * Reads third-party SVG artwork and makes it safe to paste into our document.
 *
 * Theme artwork is untrusted: once themes can be installed from a marketplace,
 * an `.svg` is arbitrary markup running inside whatever page embeds the result.
 *
 * Characters XML does not allow, comments, processing instructions and the
 * DOCTYPE are cut out first. After that the cleaner reads the text into tags
 * and the text between them, keeps the parts it knows to be harmless, and
 * writes those back out itself. Nothing is taken out of a piece of text after
 * it was checked: what is checked is what is written, and what is written reads
 * the same to an XML parser and to an HTML one. Whatever the cleaner did not
 * understand is never copied through:
 *
 *  - only drawing elements are kept (`ALLOWED_ELEMENTS`). Anything else goes,
 *    with everything inside it: `<script>`, `<foreignObject>`, HTML, elements
 *    from other namespaces;
 *  - event handlers (`on*`), namespace declarations and attributes from other
 *    namespaces go;
 *  - references may only point inside this document, so artwork cannot phone
 *    home or leak a referrer when the animation renders;
 *  - CSS, in a `<style>` block or in an attribute, may only call known
 *    functions, and may not use escapes or an at-rule that fetches;
 *  - every `id` is prefixed, and so is every reference to one, so two sprites
 *    that both define `#gradient1` do not quietly steal each other's paint, and
 *    no sprite can point at anything outside itself;
 *  - `<style>` rules are scoped to the sprite that declared them, so one theme's
 *    `path { fill: red }` cannot repaint the rest of the chart;
 *  - tags are balanced, so a hand-edited file cannot break the document around it.
 */

/** The elements a drawing is made of. Anything not listed is removed, with what it contains. */
const ALLOWED_ELEMENTS = new Set([
  "g", "defs", "symbol", "use", "switch", "a",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "image",
  "text", "tspan", "textPath",
  "linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker",
  "filter", "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite", "feConvolveMatrix",
  "feDiffuseLighting", "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood",
  "feFuncA", "feFuncB", "feFuncG", "feFuncR", "feGaussianBlur", "feImage", "feMerge", "feMergeNode",
  "feMorphology", "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile", "feTurbulence",
  "animate", "animateTransform", "animateMotion", "mpath", "set",
  "style",
]);

/** Removed without a warning: they describe a drawing and are never part of it. */
const DESCRIPTIVE = new Set(["title", "desc", "metadata"]);

const ANIMATIONS = new Set(["animate", "animateTransform", "animateMotion", "set"]);

/**
 * The functions CSS may call. A browser reads `fill`, `transform`, `style` and
 * most other attributes as CSS, so this covers attribute values too. Functions
 * that can take an address (`image-set`, `src`, `attr`…) are left out on purpose.
 */
const ALLOWED_FUNCTIONS = new Set([
  "url", "var", "env", "calc", "min", "max", "clamp", "abs", "sign", "round", "mod", "rem",
  "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "pow", "sqrt", "hypot", "log", "exp",
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "light-dark",
  "translate", "translatex", "translatey", "translatez", "translate3d",
  "scale", "scalex", "scaley", "scalez", "scale3d",
  "rotate", "rotatex", "rotatey", "rotatez", "rotate3d",
  "skew", "skewx", "skewy", "matrix", "matrix3d", "perspective",
  "circle", "ellipse", "inset", "polygon", "path", "rect", "xywh", "ray",
  "blur", "brightness", "contrast", "drop-shadow", "grayscale", "hue-rotate", "invert", "opacity", "saturate", "sepia",
  "cubic-bezier", "steps", "linear", "repeat",
  // Written like functions, in selectors and in @media:
  "is", "not", "where", "has", "nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type", "lang",
  "and", "or",
]);

/** At-rules whose block holds rules, which are scoped like any other rule. */
const GROUP_RULES = new Set(["media", "supports"]);

/** `@keyframes`, and the same under a browser's own prefix. */
const KEYFRAMES = /^(-[a-z]+-)?keyframes$/;

/**
 * Properties that set or read a name the whole page shares: counters, scroll and view timelines, anchors,
 * view transitions. Scoping a rule to the sprite does not hold such a name in.
 */
const PAGE_WIDE =
  /(^|[;{\s])(counter-(increment|set|reset)|view-transition-name|(scroll|view)-timeline(-name)?|timeline-scope|animation-timeline|anchor-(name|scope)|position-anchor|animation-trigger|timeline-trigger(-name)?|trigger-scope)\s*:/i;

/** Quoted text in CSS. It ends on the line it starts on. */
const CSS_STRING = /"[^"\n\r\f]*"|'[^'\n\r\f]*'/g;

/** What `href` and `url()` may point at, besides a `#fragment` of this document. */
const ALLOWED_URI = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/i;

/** An id: letters and digits of any alphabet, and `_ : . / -`. */
const ID = /^[\p{L}\p{M}\p{N}_:.\/-]+$/u;
const FRAGMENT = /^#[\p{L}\p{M}\p{N}_:.\/-]+$/u;
/** An id as a selector writes it. There it ends at a "." or ":", which start a class or a state: "#badge.on:hover". */
const ID_SELECTOR = /#([\p{L}\p{M}\p{N}_-]+)/gu;
const PLAIN_NAME = /^[A-Za-z_][\w.-]*$/;
/**
 * A time with a dot in it that every browser reads as a time: "1.5s", "-0.5s", ".25min", or a clock in
 * two-digit fields, "00:01.5". Nothing looser: Chrome reads "1.5S" or "0:01.5" as an event on an element,
 * the one called "1" or "0:01", and Safari reads a number past 38 digits as one too.
 */
const CLOCK = /^[ \t\n\r]*([+-][ \t\n\r]*)?(\d{1,15}(\.\d*)?|\.\d+)(h|min|s|ms)?[ \t\n\r]*$/;
const CLOCK_VALUE = /^[ \t\n\r]*(\d\d:)?[0-5]\d:[0-5]\d(\.\d+)?[ \t\n\r]*$/;
/** What a begin or end may hold: times, events, "indefinite", {{placeholders}}. No brackets or quotes, and no spaces but the plain ones. */
const TIMING = /^[\w \t\n\r.:+-]*$/;
/** Selectors that count elements. A <use> leaves <style>, <defs> and the like out of what it draws, so they count differently there. */
const COUNTING = /:(nth-|first-child|last-child|only-child|first-of-type|last-of-type|only-of-type)/i;
/** A `url(…)` and what its brackets hold. No bracket inside, so a long run of unclosed ones is still read only once. */
const URL_REF = /url\(([^()]*)\)/gi;

/** A `{{name}}` that sprite.ts fills in later, in typed-in markup. */
const PLACEHOLDER = /\{\{\s*[a-zA-Z_]\w*\s*\}\}/g;

/**
 * The attribute names SVG spells with a capital. An HTML parser reads every
 * other name in lower case and puts these back as they are here.
 */
const CAPITALS = new Map(
  (
    "attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode " +
    "filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines " +
    "keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits " +
    "numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ " +
    "preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions " +
    "requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles " +
    "surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector " +
    "yChannelSelector zoomAndPan"
  )
    .split(" ")
    .map((name) => [name.toLowerCase(), name])
);

/** The roles that say a part of the drawing is a picture, or a part of one. */
const PICTURE_ROLES = new Set(["img", "image", "group", "presentation", "none", "graphics-document", "graphics-object", "graphics-symbol"]);

/**
 * The attributes SVG draws with, in lower case. Any other is left out: HTML gives some of them a meaning
 * on the page around the drawing (tabindex, aria-owns), and so do script libraries the page may load
 * (data-bs-toggle, hx-get, x-init).
 */
const ATTRIBUTES = new Set(
  (
    // what every element has, and where it points
    "id class style lang xml:space xml:lang href xlink:href version baseprofile zoomandpan " +
    "requiredextensions requiredfeatures systemlanguage " +
    // shapes and where they are
    "x y x1 y1 x2 y2 cx cy r rx ry fx fy fr d points pathlength width height viewbox preserveaspectratio transform " +
    // presentation attributes
    "alignment-baseline baseline-shift clip clip-path clip-rule color color-interpolation color-interpolation-filters " +
    "color-profile color-rendering cursor direction display dominant-baseline enable-background fill fill-opacity " +
    "fill-rule filter flood-color flood-opacity font font-family font-size font-size-adjust font-stretch font-style " +
    "font-variant font-weight glyph-orientation-horizontal glyph-orientation-vertical image-rendering isolation kerning " +
    "letter-spacing lighting-color marker marker-end marker-mid marker-start mask mask-type mix-blend-mode opacity " +
    "overflow paint-order pointer-events shape-rendering stop-color stop-opacity stroke stroke-dasharray " +
    "stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor " +
    "text-decoration text-overflow text-rendering transform-box transform-origin unicode-bidi vector-effect visibility " +
    "white-space word-spacing writing-mode " +
    // text
    "dx dy rotate textlength lengthadjust startoffset method spacing side " +
    // gradients, patterns, clips, masks and markers
    "gradientunits gradienttransform spreadmethod offset patternunits patterncontentunits patterntransform " +
    "clippathunits maskunits maskcontentunits markerunits markerwidth markerheight refx refy orient " +
    // filters
    "filterunits primitiveunits in in2 result stddeviation edgemode operator k1 k2 k3 k4 type values tablevalues " +
    "slope intercept amplitude exponent mode scale xchannelselector ychannelselector basefrequency numoctaves seed " +
    "stitchtiles surfacescale diffuseconstant specularconstant specularexponent kernelmatrix kernelunitlength order " +
    "divisor bias targetx targety preservealpha radius azimuth elevation pointsatx pointsaty pointsatz " +
    "limitingconeangle z " +
    // animation
    "attributename attributetype begin dur end min max restart repeatcount repeatdur calcmode keytimes keysplines " +
    "from to by additive accumulate path keypoints origin"
  ).split(" ")
);

/** What only an `<svg>` tag can use. A nested one is written as a group, and so is what the file's own tag carries. */
const VIEWPORT = new Set(["viewbox", "width", "height", "x", "y", "preserveaspectratio", "version", "baseprofile"]);

/** A cleaned drawing is never longer than this. Renaming makes ids and selectors longer, a small file full of them a great deal longer. */
const MAX_CLEANED = 16 * 1024 * 1024;
const TOO_LONG = "the drawing comes to more than 16 MB once its ids and style rules are renamed: it has too many of them";

/**
 * Elements are never nested deeper than this. An HTML parser stops nesting at
 * 512 and an XML parser gives up on the whole file somewhere past that. A real
 * drawing is a few dozen deep at most.
 */
const DEEPEST = 100;

/** The selectors of one style rule are never longer than this. Each of them gets the sprite's name in front. */
const LONGEST_SELECTORS = 16 * 1024;

export interface SvgAsset {
  /** Drawing content, sanitized — no enclosing `<svg>` element. */
  inner: string;
  /** The source's own coordinate box, when it declared one. */
  viewBox?: string;
  /** The attributes of the file's own `<svg>` tag, as they were written, but for a transform. Not cleaned. */
  rootAttributes?: string;
}

/** Collects everything the loader changed or refused, for the caller to surface. */
export interface SanitizeReport {
  warnings: string[];
}

// ─── Reading a document ──────────────────────────────────────────────────────

/**
 * Pulls the drawable content out of an SVG document.
 *
 * Tolerates the junk real-world exports carry: repeated XML declarations, a
 * DOCTYPE, wrapper elements outside the root `<svg>`. Content outside the root
 * element is dropped rather than trusted — so a file whose wrapper `<g>` is
 * mis-nested (a common flip-by-hand mistake) loads as its *unflipped* artwork
 * instead of emitting unbalanced markup. That case is reported, because the
 * drawing silently loses whatever the stray wrapper was doing.
 */
export function parseSvgDocument(source: string, report?: SanitizeReport): SvgAsset {
  const text = stripPreamble(source.replace(NOT_XML, ""));

  const start = text.search(/<svg\b/i);
  const end = text.indexOf(">", start);
  if (start === -1 || end === -1) {
    // Not a document — treat the whole thing as bare markup in cell coordinates.
    return { inner: text.trim() };
  }
  const open = text.slice(start, end + 1);

  if (/<[a-z]/i.test(text.slice(0, start))) {
    report?.warnings.push("markup before the root <svg> was dropped (mis-nested wrapper element)");
  }

  const close = text.lastIndexOf("</svg");
  const inner = close < end ? text.slice(end + 1) : text.slice(end + 1, close);

  const written = attrValue(open, "viewBox");
  const viewBox = readViewBox(written ?? "");
  if (written !== undefined && viewBox === undefined) {
    report?.warnings.push(`the viewBox could not be read, so it is not used: ${truncate(written)}`);
  }
  // The outermost <svg> turns about the middle of the picture, and the group its attributes are written on would
  // turn about the corner, and carry the drawing out of its cell.
  if (attrValue(open, "transform") !== undefined) {
    report?.warnings.push("the transform on the file's <svg> tag is not applied: put it on a <g> around the drawing");
  }
  // A background is something only the outermost <svg> paints.
  if (/(^|[;{ \t\n\r])background(-color)?[ \t\n\r]*:/i.test(attrValue(open, "style") ?? "")) {
    report?.warnings.push("the background on the file's <svg> tag is not drawn: put a <rect> behind the drawing");
  }
  // Only an <svg> tag's attributes are carried. "<svg:svg …>" is a tag of another name, and is cleaned as one.
  const rootAttributes = new RegExp(`^<svg(${GAP}|/|>)`, "i").test(open)
    ? open.slice("<svg".length, open.endsWith("/>") ? -2 : -1).replace(new RegExp(`${GAP}transform${GAP}*=${GAP}*("[^"]*"|'[^']*')`, "i"), "")
    : undefined;
  return { inner: inner.trim(), viewBox: viewBox ?? boxFromSize(open), rootAttributes };
}

/** Removes comments, processing instructions and the DOCTYPE. */
function stripPreamble(source: string): string {
  const text = cut(cut(source, "<!--", "-->"), "<?", "?>");

  const start = text.search(/<!DOCTYPE/i);
  if (start === -1) return text;
  // A DOCTYPE that declares entities ends at "]>", not at its first ">".
  const rest = text.slice(start);
  const end = (/^[^>[]*\[/.test(rest) ? /\]\s*>/ : />/).exec(rest);
  return text.slice(0, start) + (end ? rest.slice(end.index + end[0].length) : "");
}

/**
 * Removes every `open … close` stretch, leaving `gap` where each one was. One
 * that is never closed takes the rest of the text with it, as it does in a
 * browser. This is a plain search rather than a pattern so that a file full of
 * unclosed ones cannot stall the cleaner.
 */
function cut(text: string, open: string, close: string, gap = ""): string {
  let out = "";
  let at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start === -1) return out + text.slice(at);
    out += text.slice(at, start) + gap;
    const end = text.indexOf(close, start + open.length);
    if (end === -1) return out;
    at = end + close.length;
  }
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

/** No drawing is measured in more units than this. It keeps every size that is worked out from one finite. */
const LARGEST_SIZE = 1e9;

/** A viewBox as four plain numbers, the last two above zero. Undefined when the text is not one. */
export function readViewBox(text: string): string | undefined {
  if (text.length > 200) return undefined;
  const parts = text.trim().split(/[\s,]+/);
  const numbers = parts.map(Number);
  const valid =
    parts.length === 4 &&
    parts.every((part) => NUMBER.test(part)) &&
    numbers.every((number) => Math.abs(number) <= LARGEST_SIZE) &&
    numbers[2] > 0 &&
    numbers[3] > 0;
  return valid ? numbers.join(" ") : undefined;
}

/** How many of the drawing's own units one of each fixed unit is. One unit is one px. */
const UNITS: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/**
 * Falls back to `width`/`height` when the root `<svg>` has no viewBox. "24",
 * "24px" and "2in" say how many of its own units the drawing is wide. A size in
 * percent or em depends on where the drawing is shown, and says nothing.
 */
function boxFromSize(openTag: string): string | undefined {
  const size = (name: string): number => {
    const [, number, unit] = /^(.*?)(px|pt|pc|mm|cm|in)?$/is.exec((attrValue(openTag, name) ?? "").trim())!;
    // Rounded, so that 25.4mm is 96 and not 95.99999999999999.
    return NUMBER.test(number) ? Math.round(Number(number) * UNITS[(unit ?? "").toLowerCase()] * 1e6) / 1e6 : NaN;
  };
  const w = size("width");
  const h = size("height");
  if (!(w > 0 && w <= LARGEST_SIZE && h > 0 && h <= LARGEST_SIZE)) return undefined;
  return `0 0 ${w} ${h}`;
}

export function attrValue(tag: string, name: string): string | undefined {
  const m = new RegExp(`${GAP}${name}${GAP}*=${GAP}*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? m[2] ?? m[3] : undefined;
}

// ─── Markup as tokens ────────────────────────────────────────────────────────

interface Attribute {
  /** The whitespace written before it, kept so untouched artwork comes out as it went in. */
  space: string;
  name: string;
  /** Unescaped: `&amp;` has become `&`. */
  value: string;
}

/** One piece of markup: an opening tag, a closing tag, or the text between tags. */
type Token =
  | { kind: "open"; name: string; attributes: Attribute[]; tail: string; selfClosing: boolean }
  | { kind: "close"; name: string }
  | { kind: "text"; text: string; broken?: boolean };

/**
 * What separates the parts of a tag: the white space XML knows, and no other.
 * A no-break space is a gap to JavaScript's \s and a letter to an HTML parser,
 * which would read on through it and find attributes nobody checked.
 */
const GAP = "[ \\t\\n\\r]";
const OPEN_TAG = new RegExp(`<([A-Za-z_][\\w:.-]*)((?:${GAP}+[^\\s"'<>/=]+${GAP}*=${GAP}*(?:"[^"]*"|'[^']*'))*)(${GAP}*)(/?)>`, "y");
const CLOSE_TAG = new RegExp(`</([A-Za-z_][\\w:.-]*)${GAP}*>`, "y");
const ATTRIBUTE = new RegExp(`(${GAP}+)([^\\s"'<>/=]+)${GAP}*=${GAP}*(?:"([^"]*)"|'([^']*)')`, "g");

/**
 * Splits markup into tokens. Only well-formed tags count as tags: a `<` that
 * does not start one is text, and is escaped like any other text on the way out.
 */
function tokenize(markup: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;

  while (at < markup.length) {
    const lt = markup.indexOf("<", at);
    if (lt === -1) {
      tokens.push({ kind: "text", text: unescape(markup.slice(at)) });
      break;
    }
    if (lt > at) tokens.push({ kind: "text", text: unescape(markup.slice(at, lt)) });

    if (markup.startsWith("<![CDATA[", lt)) {
      // A CDATA section is text that was written without escaping.
      const end = markup.indexOf("]]>", lt);
      tokens.push({ kind: "text", text: markup.slice(lt + 9, end === -1 ? markup.length : end) });
      at = end === -1 ? markup.length : end + 3;
      continue;
    }

    OPEN_TAG.lastIndex = lt;
    CLOSE_TAG.lastIndex = lt;
    const open = OPEN_TAG.exec(markup);
    const close = open ? null : CLOSE_TAG.exec(markup);
    if (open) {
      // An XML parser reads a line break or tab in an attribute as a space, and an HTML parser keeps it.
      // Written as a space, it is the same to both, and to the checks here.
      const attributes = [...open[2].matchAll(ATTRIBUTE)].map(
        (m): Attribute => ({ space: m[1], name: m[2], value: unescape(m[3] ?? m[4]).replace(/[\t\n\r]/g, " ") })
      );
      tokens.push({ kind: "open", name: open[1], attributes, tail: open[3], selfClosing: open[4] === "/" });
      at = lt + open[0].length;
    } else if (close) {
      tokens.push({ kind: "close", name: close[1] });
      at = lt + close[0].length;
    } else {
      tokens.push({ kind: "text", text: "<", broken: true });
      at = lt + 1;
    }
  }
  return tokens;
}

const NAMED_CHARACTERS = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"]]);

/**
 * Turns `&amp;`, `&#38;` and `&#x26;` into the characters they stand for. Other
 * references stay as text. One that stands for a character XML does not allow
 * stands for nothing.
 */
function unescape(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (all, ref: string) => {
    if (ref[0] !== "#") return NAMED_CHARACTERS.get(ref) ?? all;
    const code = /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code).replace(NOT_XML, "") : all;
  });
}

/**
 * Characters XML does not allow at all, even written as a reference. They are
 * taken out where text comes in, before anything is checked. Taking them out
 * afterwards would join the text around them into something nobody checked:
 * "url", one of these, "(" would be written as "url(".
 */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** Whether every character of a piece of text is one XML allows. */
export function isXmlText(text: string): boolean {
  return text.replace(NOT_XML, "") === text;
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

// ─── Cleaning ────────────────────────────────────────────────────────────────

/** What the cleaning steps share. */
interface Cleaning {
  /** Every id the artwork declares. */
  ids: Set<string>;
  rename: (id: string) => string;
  warn: (message: string) => void;
}

/**
 * Strips active content and rewrites every identifier and reference so the
 * markup is inert and cannot collide with anything else in the document.
 *
 * @param idPrefix prepended to every `id` the markup declares.
 * @param scopeSelector CSS selector that `<style>` rules are scoped under, e.g.
 *        `#sprite-corgi`. Without one, `<style>` blocks are removed: there is
 *        nothing to keep their rules from reaching the rest of the document.
 */
export function sanitizeSvgMarkup(
  markup: string,
  idPrefix: string,
  scopeSelector?: string,
  report?: SanitizeReport
): string {
  const tokens = tokenize(stripPreamble(markup.replace(NOT_XML, "")));
  const said = new Set(report?.warnings);
  const cleaning: Cleaning = {
    ids: collectIds(tokens),
    rename: (id) => `${idPrefix}-${id}`,
    warn: (message) => {
      if (!said.has(message)) report?.warnings.push(message);
      said.add(message);
    },
  };

  let out = "";
  const open: string[] = []; // the elements written so far that are still open
  const openCount = new Map<string, number>(); // how many of each name, so a stray closing tag is known at once
  let stray = 0;
  let unclosed = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === "text") {
      if (token.broken) cleaning.warn("a tag that is not well-formed XML was read as text, which draws nothing");
      out += escapeText(token.text);
    } else if (token.kind === "close") {
      const name = outputName(token.name);
      if (!openCount.get(name)) {
        stray++;
        continue;
      }
      // Close everything opened since, then the element itself.
      for (;;) {
        const closed = open.pop()!;
        openCount.set(closed, openCount.get(closed)! - 1);
        out += `</${closed}>`;
        if (closed === name) break;
        unclosed++;
      }
    } else if (!isKept(token)) {
      const warning = removalWarning(token.name);
      if (warning) cleaning.warn(warning);
      i = endOfElement(tokens, i);
    } else if (token.name === "style") {
      const end = endOfElement(tokens, i);
      const css = tokens.slice(i + 1, end).map((inside) => (inside.kind === "text" ? inside.text : "")).join("");
      out += cleanStyle(css, scopeSelector, cleaning);
      i = end;
    } else {
      const name = outputName(token.name);
      if (token.name === "svg" && token.attributes.some((a) => ["x", "y", "viewbox"].includes(a.name.toLowerCase()))) {
        cleaning.warn("a nested <svg> is drawn as a plain group: its x, y, width, height and viewBox are not applied");
      }
      out += `<${name}${cleanAttributes(token, cleaning)}${token.tail}${token.selfClosing ? "/>" : ">"}`;
      if (!token.selfClosing) {
        open.push(name);
        openCount.set(name, (openCount.get(name) ?? 0) + 1);
        if (open.length > DEEPEST) throw new Error(`the drawing has elements nested more than ${DEEPEST} deep`);
      }
    }
    if (out.length > MAX_CLEANED) throw new Error(TOO_LONG);
  }

  unclosed += open.length;
  while (open.length > 0) out += `</${open.pop()}>`;

  if (stray > 0) cleaning.warn(`dropped ${stray} unmatched closing tag(s)`);
  if (unclosed > 0) cleaning.warn(`closed ${unclosed} unclosed element(s)`);
  return out;
}

function collectIds(tokens: Token[]): Set<string> {
  const ids = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "open") continue;
    for (const { name, value } of token.attributes) {
      if (name.toLowerCase() === "id" && ID.test(value.trim())) ids.add(value.trim());
    }
  }
  return ids;
}

/** A nested `<svg>` brings its own viewport. It is written as a plain group, so the sprite stays one drawing. */
function outputName(name: string): string {
  return name === "svg" ? "g" : name;
}

/** What to say about an element that is removed, or undefined to say nothing. */
function removalWarning(name: string): string | undefined {
  if (DESCRIPTIVE.has(name)) return undefined;
  if (ANIMATIONS.has(name)) return `removed <${name}> element(s) that would change something other than how the drawing looks`;
  // Editor extras (sodipodi:namedview, rdf:RDF) go quietly. A drawing element under a prefix does not.
  if (name.includes(":") && !ALLOWED_ELEMENTS.has(name.slice(name.indexOf(":") + 1))) return undefined;
  return `removed <${name}> element(s)`;
}

function isKept(tag: { name: string; attributes: Attribute[] }): boolean {
  if (!ALLOWED_ELEMENTS.has(outputName(tag.name))) return false;
  if (!ANIMATIONS.has(tag.name)) return true;

  // An animation may change how a drawing looks, never where it points or what it runs.
  for (const { name, value } of tag.attributes) {
    if (name.toLowerCase() !== "attributename") continue;
    const target = value.trim().toLowerCase();
    if (!ATTRIBUTES.has(target) || ["href", "xlink:href", "style", "id"].includes(target)) return false;
  }
  return true;
}

/**
 * The index of the token that closes the element opened at `start`: the last
 * token, when nothing does. Only tags with the element's own name are counted,
 * so an unclosed tag inside it does not carry the end past its closing tag.
 */
function endOfElement(tokens: Token[], start: number): number {
  const first = tokens[start];
  const name = first.kind === "open" ? first.name : "";
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === "open" && token.name === name && !token.selfClosing) depth++;
    if (token.kind === "close" && token.name === name) depth--;
    if (depth <= 0) return i;
  }
  return tokens.length - 1;
}

/** Writes out the attributes of a tag that may stay. */
function cleanAttributes(tag: { name: string; attributes: Attribute[] }, cleaning: Cleaning): string {
  let out = "";
  const seen = new Set<string>();
  for (const { space, name, value } of tag.attributes) {
    const lower = name.toLowerCase();
    // An XML parser reads a name as it is written, and an HTML parser reads "FILL" as fill and "viewbox" as viewBox.
    // A name the two read differently did nothing in the file as its author saw it, and is not written.
    if (name !== (CAPITALS.get(lower) ?? lower)) continue;
    if (seen.has(lower)) continue; // two attributes with one name are not XML: the first is kept
    seen.add(lower);
    const kept = cleanAttribute(tag.name, lower, value, cleaning);
    if (kept !== undefined) out += `${space}${name}="${escapeAttribute(kept)}"`;
  }
  return out;
}

/** The value an attribute is written with, or undefined when the attribute goes. */
function cleanAttribute(element: string, name: string, value: string, cleaning: Cleaning): string | undefined {
  const { ids, rename, warn } = cleaning;

  // Namespace declarations, and attributes from other namespaces (inkscape:label, xml:base).
  if (name === "xmlns") return undefined;
  const known = name === "xlink:href" || name === "xml:space" || name === "xml:lang";
  if (!known && !PLAIN_NAME.test(name)) return undefined;

  if (name.startsWith("on")) {
    warn("removed inline event handler");
    return undefined;
  }
  // What a screen reader says about the drawing. None of these points anywhere. A role may only say that something is a
  // picture: as a button, a link or an alert, a figure would pass for a part of the page.
  if (name === "aria-label" || name === "aria-hidden") return value;
  if (name === "role") {
    if (PICTURE_ROLES.has(value.trim().toLowerCase())) return value;
    warn(`removed the role ${truncate(value)}: a drawing may only say it is a picture`);
    return undefined;
  }
  // Labels an editor leaves behind, like data-name="Layer 1 (copy)". Nothing draws from them, and a script on the page might act on them.
  if (name.startsWith("data-")) return undefined;
  if (!ATTRIBUTES.has(name)) {
    warn(`removed the attribute ${truncate(name)}: SVG does not draw with it`);
    return undefined;
  }

  if (outputName(element) === "g" && VIEWPORT.has(name)) return undefined;

  if (name === "id") {
    const id = value.trim();
    if (ids.has(id)) return rename(id);
    if (id) warn("removed ids that are not plain names (letters, digits and _ : . / -)");
    return undefined;
  }

  // References: same-document fragments are rewritten, everything else dropped.
  if (name === "href" || name === "xlink:href") {
    const target = value.trim();
    if (element === "a") {
      // Without its address a link is not a link. It stays as the group it also is.
      warn(`removed a link: ${truncate(target)}`);
      return undefined;
    }
    // Renamed whether or not the drawing declares the id: a reference never reaches outside it.
    if (FRAGMENT.test(target)) return `#${rename(target.slice(1))}`;
    if (ALLOWED_URI.test(target)) return target;
    const what = target.startsWith("#")
      ? "a reference to an id that is not a plain name"
      : /^data:/i.test(target)
        ? "an embedded file that is not a PNG, JPEG, GIF or WebP image"
        : "external reference";
    warn(`removed ${what}: ${truncate(target)}`);
    return undefined;
  }

  // Ids are renamed, and the name an animation waits for is not: SMIL reads the "-" in a renamed id as a minus.
  // "wheel.end" names an id, "1.5s" is a time.
  // A part that waits for another element is taken out, and so is one that is not plainly a time or an event,
  // a {{placeholder}} among them: filled in, it could name an element. When nothing is left, the animation waits.
  if (name === "begin" || name === "end") {
    const { kept, odd, waits } = sortTiming(value);
    if (waits.length > 0) {
      warn(`an animation waits for another element by its id, which never happens here because ids are renamed: ${name}="${truncate(value)}" (use a time instead)`);
    }
    if (odd.length > 0) warn(`removed what is neither a time nor an event from ${name}: ${truncate(odd.join(";"))}`);
    value = kept.join(";").trim() || "indefinite";
  }

  // A comment is cut out of what is written, not only of what is checked: one
  // that opens inside quoted text would hide whatever stands before its end.
  const css = cut(value, "/*", "*/", " ");
  const written = rewriteUrlRefs(css, cleaning);
  // A style attribute holds settings, not rules. A rule in one could name elements outside the sprite.
  const holdsRule = name === "style" && css.replace(PLACEHOLDER, "").includes("{");
  // The text is checked as it came and as it is written, so that rewriting a url() cannot uncover anything.
  const problem = holdsRule ? "it has a rule inside it" : placeholderProblem(css) ?? cssProblem(css) ?? cssProblem(written);
  if (problem) {
    warn(`removed the attribute ${name}: ${problem}`);
    // Without a begin an animation starts at once. The one written did not start at all, or not on its own.
    return name === "begin" ? "indefinite" : undefined;
  }
  return written;
}

/**
 * The parts of a begin or end: those that stay, those that are not plainly a time or an event, and those that
 * wait for another element. A {{placeholder}} counts as a number here; what it is filled with is checked again
 * then, by refilled().
 */
function sortTiming(value: string): { kept: string[]; odd: string[]; waits: string[] } {
  const sorted = { kept: [] as string[], odd: [] as string[], waits: [] as string[] };
  for (const part of value.split(";")) {
    const read = part.replace(PLACEHOLDER, "0");
    if (!TIMING.test(read)) sorted.odd.push(part);
    else if (waitsElsewhere(read)) sorted.waits.push(part);
    else sorted.kept.push(part);
  }
  return sorted;
}

/**
 * An attribute of typed-in markup, checked again once a figure's values are in it. A value holds no bracket,
 * quote or colon, but with a ";" it can start a setting of its own in a style ("{{c}}: 41" filled with
 * "red; counter-set"), and with a dot it can name an element in a begin ("host.go"). Takes and gives the value
 * as it is written in the markup. Undefined leaves the attribute out.
 */
export function refilled(name: "style" | "begin" | "end", written: string): string | undefined {
  if (name === "style") {
    const css = written.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return cssProblem(cut(css, "/*", "*/", " ")) ? undefined : written;
  }
  return sortTiming(written).kept.join(";").trim() || "indefinite";
}

/**
 * Whether a part of a begin or end may wait for another element. A dot is what names one ("wheel.end"), so a
 * part with none waits for nothing else, and a time ("1.5s") holds one that names nothing. An event on the
 * element itself may be followed by a time, "click+0.5s": its dot is in the time. Anything else with a dot goes,
 * as "1.5S" or "0:01.5" do: a browser reads them as an event on the element called "1" or "0:01".
 */
function waitsElsewhere(part: string): boolean {
  if (!part.includes(".") || CLOCK.test(part) || CLOCK_VALUE.test(part)) return false;
  const at = part.includes("+") ? part.indexOf("+") : part.indexOf("-");
  return at < 0 || part.slice(0, at).includes(".") || !CLOCK.test(part.slice(at + 1));
}

/**
 * Why the {{placeholders}} in an attribute cannot stay where they are. A value
 * is filled in after the attribute was checked. It holds no bracket, quote or
 * colon, but it could still finish a name the markup left half written in front
 * of a bracket ("u{{x}}(…)" filled with "rl"), and an empty one would join the
 * two halves of a comment mark.
 */
function placeholderProblem(css: string): string | undefined {
  if (/\}\}[\w\-\u{80}-\u{10FFFF}]*\(/u.test(css)) return "a {{placeholder}} touches the name of a function";
  if (/\/(\{\{[^{}]*\}\})+\*|\*(\{\{[^{}]*\}\})+\//.test(css)) return "a {{placeholder}} stands inside a comment mark";
  return undefined;
}

// ─── CSS ─────────────────────────────────────────────────────────────────────

/** Why a piece of CSS, with its comments already cut out, cannot be kept. Undefined when it can. */
function cssProblem(css: string): string | undefined {
  if (css.includes("\\")) return "it uses a backslash escape";

  // A sprite could renumber the page's headings, or stop its scroll animations.
  if (PAGE_WIDE.test(css)) return "it sets or reads a name the whole page shares (a counter, timeline, anchor or view transition)";

  // A name followed by a bracket, unless it is the name of an at-rule: "@media (…)".
  // Quoted text is only text: a font called "Noto Sans (Display)" calls nothing.
  for (const [, name] of css.replace(CSS_STRING, "").matchAll(/(?<![@\w-])([\w-]+)\s*\(/g)) {
    if (!ALLOWED_FUNCTIONS.has(name.toLowerCase())) return `it calls ${name}()`;
  }

  if (unreadableUrl(css)) return "it has a url() that cannot be read";

  return undefined;
}

/** Whether some url( is written in a way rewriteUrlRefs cannot read. It would be left as it is. */
function unreadableUrl(css: string): boolean {
  const written = css.match(/url\s*\(/gi) ?? [];
  const readable = [...css.matchAll(URL_REF)].filter(([, inside]) => urlTarget(inside) !== undefined);
  return written.length !== readable.length;
}

/** The address a `url(…)` holds, without its quotes. Undefined when it is not written in a way we read. */
function urlTarget(inside: string): string | undefined {
  const text = cssTrim(inside);
  const quoted = text.length > 1 && (text[0] === '"' || text[0] === "'") && text.endsWith(text[0]);
  const target = quoted ? text.slice(1, -1) : text;
  return /["']/.test(target) ? undefined : cssTrim(target);
}

/**
 * Without the whitespace around it, as CSS counts whitespace. A no-break space
 * is not whitespace there: a browser reads `url(` + one + `#a)` as a file name.
 */
function cssTrim(text: string): string {
  const space = " \t\n\r\f";
  let start = 0;
  let end = text.length;
  while (start < end && space.includes(text[start])) start++;
  while (end > start && space.includes(text[end - 1])) end--;
  return text.slice(start, end);
}

/**
 * Rewrites `url(#id)` to the renamed id, whether or not the drawing declares
 * that id. An allowed `data:` image is left as it is. Any other `url()` becomes `none`.
 */
function rewriteUrlRefs(css: string, cleaning: Cleaning): string {
  const { rename, warn } = cleaning;
  const written = css.replace(URL_REF, (all, inside: string) => {
    const target = urlTarget(inside) ?? "";
    if (FRAGMENT.test(target)) return `url(#${rename(target.slice(1))})`;
    // A picture in a url() is a cursor or a mask, and a cursor is drawn over the page. Pictures go in <image href>.
    const what = target.startsWith("#") ? "to an id that is not a plain name" : "that is not an #id in the drawing";
    warn(`removed a url() ${what}: ${truncate(target)}`);
    return "none";
  });
  // A renamed id is many times as long as "a". This stops before anything reads the longer text.
  if (written.length > MAX_CLEANED) throw new Error(TOO_LONG);
  return written;
}

/**
 * Cleans the contents of a `<style>` block and scopes its rules to the sprite.
 * A rule with anything doubtful in it is removed and the rest stays. The whole
 * block goes only when it cannot be told where its rules begin and end.
 */
function cleanStyle(source: string, scopeSelector: string | undefined, cleaning: Cleaning): string {
  if (!scopeSelector) {
    cleaning.warn("removed a <style> block: only a drawing with its own viewBox can carry one");
    return "";
  }

  const css = cut(source, "/*", "*/", " ");
  const problem = styleSheetProblem(css);
  if (problem) {
    cleaning.warn(`removed a <style> block: ${problem}`);
    return "";
  }
  const rules = scopeRules(rewriteUrlRefs(css, cleaning), scopeSelector, cleaning);
  return rules ? `<style>${escapeText(rules)}</style>` : "";
}

/** Why a style sheet cannot be read rule by rule, or undefined when it can. */
function styleSheetProblem(css: string): string | undefined {
  if (css.includes("\\")) return "it uses a backslash escape";

  // A value filled in later could add a selector that nothing has scoped.
  if (css.includes("{{")) return "it has a {{placeholder}}: those go in attributes";

  // scopeRules counts braces, so quoted text has to be what a browser would read
  // it as: closed on the line it opens on, and holding no brace.
  if (/["']/.test(css.replace(/"[^"\n\r\f{}]*"|'[^'\n\r\f{}]*'/g, ""))) {
    return "it has quoted text that holds a brace or is left open";
  }

  // A brace inside a url() is one a browser does not count. rewriteUrlRefs takes every url() it can read out of the way.
  if (unreadableUrl(css)) return "it has a url() that cannot be read";

  if (!bracesStandAlone(css.replace(URL_REF, ""))) return "it has a bracket that is left open or holds a brace";

  return undefined;
}

/**
 * Whether a browser counts the braces of a style sheet the way scopeRules does.
 * It does not count one inside ( ) or [ ], and one of those left open takes in
 * every brace after it. So each has to be closed, by its own kind, before the
 * next brace.
 */
function bracesStandAlone(css: string): boolean {
  const open: string[] = [];
  for (const ch of css.replace(CSS_STRING, "")) {
    if (ch === "(") open.push(")");
    else if (ch === "[") open.push("]");
    else if (ch === ")" || ch === "]") {
      if (open.pop() !== ch) return false;
    } else if ((ch === "{" || ch === "}") && open.length > 0) return false;
  }
  return open.length === 0;
}

/**
 * Writes out a style sheet rule by rule, each with `scope` in front of its
 * selectors. The rules inside `@media` and `@supports` are scoped the same way.
 * `@keyframes` blocks cannot be scoped by prefixing: they are kept as they are
 * and reported, so a theme author knows their keyframes are shared with the
 * whole document. Everything else that is not a plain rule is left out.
 */
function scopeRules(css: string, scope: string, cleaning: Cleaning): string {
  let out = "";
  let head = 0; // where the text since the last rule ended starts: selectors, or an at-rule's own line
  let body = 0; // where the inside of the rule being read starts, one past its opening brace
  let depth = 0; // how deep inside that rule's braces
  let groups = 0; // how many @media and @supports blocks are open
  let quote = ""; // the mark that opened the quoted text a head is in the middle of

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (depth > 0) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
      if (depth === 0) {
        out += scopedRule(css.slice(head, body - 1), css.slice(body, i), scope, cleaning);
        if (out.length > MAX_CLEANED) throw new Error(TOO_LONG);
        head = i + 1;
      }
    } else if (quote || ch === '"' || ch === "'") {
      quote = quote === "" ? ch : ch === quote ? "" : quote;
    } else if (ch === ";") {
      // The end of a line like @import "…"; or @charset "…";
      const line = css.slice(head, i);
      const name = atRuleName(line);
      if (line.trim()) cleaning.warn(`removed ${name ? `@${name}` : "text that is not a rule"} from a <style> block`);
      head = i + 1;
    } else if (ch === "{") {
      const line = css.slice(head, i);
      if (GROUP_RULES.has(atRuleName(line) ?? "") && !cssProblem(line)) {
        out += `${line.trim()} {`;
        groups++;
        head = i + 1;
      } else {
        depth = 1;
        body = i + 1;
      }
    } else if (ch === "}") {
      head = i + 1; // it closes a group, or nothing: then it goes, with what led up to it
      if (groups > 0) {
        out += "}";
        groups--;
      }
    }
  }

  if (depth > 0) out += scopedRule(css.slice(head, body - 1), css.slice(body), scope, cleaning); // a rule the end of the sheet closes
  return out + "}".repeat(groups);
}

/** The name of the at-rule a head starts with: "media" for "@media (…)". Undefined for a plain rule. */
function atRuleName(head: string): string | undefined {
  return /^\s*@([\w-]+)/.exec(head)?.[1].toLowerCase();
}

/** One rule written out under `scope`, or nothing, with a warning, when it cannot be kept. */
function scopedRule(head: string, body: string, scope: string, cleaning: Cleaning): string {
  const { ids, rename, warn } = cleaning;
  const own = head.trim();
  const atRule = atRuleName(own);

  const problem = ruleProblem(own, body, atRule);
  if (problem) {
    warn(`removed a rule from a <style> block: ${problem}`);
    return "";
  }
  if (atRule) {
    warn(`the animation in ${truncate(own)} is named for the whole page the chart is shown on: give it a name no page would use, such as one that starts with your theme's id`);
    return `${own} {${body}}`;
  }

  if (COUNTING.test(own)) warn(`a style rule counts elements, and a drawing shown as a sprite has fewer of them (no <style> or <defs>): use a class instead: ${truncate(own)}`);

  // Every comma gets the scope, also one inside :is(…) or quoted text. Too much scope cannot leak, and too little can.
  const selectors = own.split(",").map((selector) => {
    const one = selector.trim().replace(ID_SELECTOR, (all, id: string) => (ids.has(id) ? `#${rename(id)}` : all));
    // ":root" and "svg" are the whole drawing, and here the whole drawing is the sprite's own element.
    const root = ROOT.exec(one);
    return root ? scope + one.slice(root[1].length) : `${scope} ${one}`;
  });
  return `${selectors.join(", ")} {${body}}`;
}

/** ":root" or "svg" on its own, or leading down into the drawing. Not ":root ~ x", which would lead out to its neighbours. */
const ROOT = /^(:root|svg)(\s*>|\s+[^\s+~]|\s*$)/i;

/** What a @keyframes block holds: steps, each with one pair of braces. */
const STEPS = /^([^{}]*\{[^{}]*\})*[^{}]*$/;

/** Why one rule of a style sheet cannot be kept, or undefined when it can. */
function ruleProblem(head: string, body: string, atRule: string | undefined): string | undefined {
  if (head.length > LONGEST_SELECTORS) return "its selectors run to more than 16 KB";
  // Only @keyframes is kept as a rule of its own. @media and @supports get here when their own line is the problem.
  if (atRule && !KEYFRAMES.test(atRule)) return (GROUP_RULES.has(atRule) && cssProblem(head)) || `it is an @${atRule} rule`;
  const problem = cssProblem(`${head} {${body}}`);
  if (problem) return problem;
  if (atRule) return STEPS.test(body) ? undefined : "its keyframes hold more than steps";

  // A rule inside a rule takes its selectors from the outer one in ways that prefixing does not cover.
  if (body.includes("{")) return "it has another rule inside it";

  // Every comma ends a selector here, so one inside quoted text would cut that text in two.
  if ((head.match(CSS_STRING) ?? []).some((quoted) => quoted.includes(","))) return "its selector has a comma inside quoted text";
  const selectors = head.replace(CSS_STRING, "").split(",");
  // With nothing after the scope, the rule would paint the whole sprite. A browser drops such a rule.
  if (selectors.some((selector) => selector.trim() === "")) return "it has an empty selector";
  // A selector that starts with one of these picks the sprite's neighbours, not its contents.
  if (selectors.some((selector) => /^\s*[>+~]/.test(selector))) return "its selector starts with >, + or ~";

  return undefined;
}

/** Text from a theme, shortened and on one line, for a message. A name from theme.json can be as long as the file. */
export function truncate(value: string, most = 60): string {
  const plain = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  return plain.length > most ? `${plain.slice(0, most - 1)}…` : plain;
}
