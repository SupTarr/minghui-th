import { describe, it, expect } from "vitest";
import {
  parseArticleHtml,
  parseBreadcrumb,
  parsePureInsightHtml,
  parsePureInsightBreadcrumb,
  parsePureInsightDate,
  parsePureInsightNodeId,
  parsePureInsightCanonicalUrl,
  sourceBodyTextLength,
} from "./parseArticle";

// Fixture mirroring the real Minghui article DOM, including every `splitted`
// variant the parser must distinguish: metadata, image caption, poem quote, and
// ordinary prose — plus inline emphasis, links, and <br> line breaks.
const FIXTURE = `
<html><body>
  <h1 class="article-title">Sample Cultivation Story</h1>
  <div class="article-body margin-15">
    <div class="article-body-content">
      <p class="normal"><strong>(Minghui.org) </strong>First normal paragraph
        reading <em>Zhuan Falun</em> with a
        <a href="/html/articles/2025/2/3/225308.html">linked report</a> and a
        <a title="tooltip only">tooltip term</a>.</p>
      <p class="normal">Second normal paragraph.</p>

      <!-- <br> line break inside a plain paragraph (must not mash words) -->
      <p class="normal">Line A.<br>Line B.</p>

      <!-- Poem quote that is ALSO splitted — the screenshot case -->
      <p class="splitted quote">
        <span class="section">&ldquo;Pause for a moment of self-reflection,</span>
        <span class="section">and increase your righteous thoughts</span>
        <span class="section">Thoroughly analyze your shortcomings,</span>
        <span class="section">and progress with renewed diligence&rdquo;</span>
        <span class="section">(&ldquo;Rational and Awake,&rdquo; Hong Yin II)</span>
      </p>

      <!-- Plain quote (not splitted) with per-line spans -->
      <p class="quote">
        <span class="section">Line one of plain quote</span>
        <span class="section">Line two of plain quote</span>
      </p>

      <!-- Ordinary prose that happens to be tagged splitted -> MUST be kept -->
      <p class="splitted">
        <span class="section">First line of a real splitted paragraph.</span>
        <span class="section">Second line after a break.</span>
      </p>

      <!-- Image caption with an inner <em> book title: must not double-wrap -->
      <p class="splitted image-container">Master's portrait near <em>Zhuan Falun</em> at the conference (Minghui.org)</p>

      <!-- Trailing metadata: splitted + "published on" -> dropped -->
      <p class="splitted">Original article was published on June 29, 2023.</p>

      <!-- Copyright -> dropped -->
      <p class="copyright-notice">Copyright Minghui.org.</p>
    </div>
  </div>
</body></html>
`;

// Master Li's "jingwen" scripture template: no .article-title / .article-body-content.
const JINGWEN = `
<html><body>
  <h1 class="cBBlue timesNR">How Humankind Came To Be</h1>
  <div class="jingwenWrap"><div class="jingwenPaper"><div class="jingwenBody">
    <div class="jingwenNei timesNR">
      <p>The Creator cherishes all of the heavenly beings.</p>
      <p>New Year's would normally be a time for sharing remarks.</p>
    </div>
  </div></div></div>
</body></html>
`;

describe("parseArticleHtml", () => {
  const { title_en, content_en } = parseArticleHtml(FIXTURE);

  it("extracts the title", () => {
    expect(title_en).toBe("Sample Cultivation Story");
  });

  it("keeps normal paragraphs", () => {
    expect(content_en).toContain("First normal paragraph");
    expect(content_en).toContain("Second normal paragraph.");
  });

  it("keeps poems tagged 'splitted quote' (regression: previously dropped)", () => {
    expect(content_en).toContain("Pause for a moment of self-reflection");
    expect(content_en).toContain("Rational and Awake");
  });

  it("preserves poem line breaks as a multi-line blockquote", () => {
    // Each <span class="section"> becomes its own '> ' line — not mashed
    // together as ".text()" would do ("...self-reflection,and increase...").
    expect(content_en).toContain(
      "> “Pause for a moment of self-reflection,\n> and increase your righteous thoughts",
    );
    expect(content_en).not.toContain("self-reflection,and increase");
  });

  it("turns plain 'quote' paragraphs into blockquotes too", () => {
    expect(content_en).toContain(
      "> Line one of plain quote\n> Line two of plain quote",
    );
  });

  it("keeps ordinary 'splitted' prose paragraphs (regression: previously dropped)", () => {
    expect(content_en).toContain("First line of a real splitted paragraph.");
    expect(content_en).toContain("Second line after a break.");
  });

  it("keeps image captions as a single clean italic line (no nested markers)", () => {
    // Inner <em> must be flattened, not double-wrapped into `*… *Zhuan Falun**`.
    expect(content_en).toContain(
      "*Master's portrait near Zhuan Falun at the conference (Minghui.org)*",
    );
    expect(content_en).not.toContain("*Zhuan Falun**");
  });

  it("drops trailing metadata and copyright", () => {
    expect(content_en).not.toContain("Original article was published");
    expect(content_en).not.toContain("Copyright Minghui.org");
  });

  it("preserves inline emphasis as markdown without eating spaces", () => {
    expect(content_en).toContain("*Zhuan Falun*"); // <em> -> italic
    expect(content_en).toContain("**(Minghui.org)**"); // <strong> -> bold
    expect(content_en).toContain("**(Minghui.org)** First"); // separating space kept
  });

  it("preserves real links and resolves relative hrefs; ignores tooltip anchors", () => {
    expect(content_en).toContain(
      "[linked report](https://en.minghui.org/html/articles/2025/2/3/225308.html)",
    );
    // <a title> with no href contributes its text only, not a broken link.
    expect(content_en).toContain("tooltip term");
    expect(content_en).not.toContain("[tooltip term]");
  });

  it("turns <br> into a line break instead of mashing words", () => {
    expect(content_en).toContain("Line A.\nLine B.");
    expect(content_en).not.toContain("Line A.Line B.");
  });
});

describe("parseArticleHtml — Master Li jingwen template", () => {
  it("falls back to h1.cBBlue + .jingwenNei when the standard template is absent", () => {
    const { title_en, content_en } = parseArticleHtml(JINGWEN);
    expect(title_en).toBe("How Humankind Came To Be");
    expect(content_en).toContain(
      "The Creator cherishes all of the heavenly beings.",
    );
    expect(content_en).toContain("New Year's would normally be a time");
  });
});

// Minghui marks some section subheadings as a whole <p> wrapped entirely in
// emphasis rather than an <hN>. The parser promotes those to markdown headings.
const wrap = (body: string) =>
  `<html><body><h1 class="article-title">T</h1><div class="article-body-content">${body}</div></body></html>`;

describe("parseArticleHtml — emphasis-paragraph subheadings", () => {
  it("promotes a whole-paragraph bold+italic <p> to a heading (#### under an h3)", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<h3>Making It Through the Summer of 1999</h3>
         <p class="normal"><em><strong>Illness Karma Strikes</strong></em></p>
         <p class="normal">In the early summer of 1999 I was struck with illness.</p>`,
      ),
    );
    expect(content_en).toContain("### Making It Through the Summer of 1999");
    expect(content_en).toContain("#### Illness Karma Strikes");
    expect(content_en).not.toContain("***Illness Karma Strikes***");
  });

  it("promotes a guarded italic-only <p> to a heading", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<h3>Real Section</h3>
         <p class="normal"><em>School Leaders Quit the Party</em></p>
         <p class="normal">A prose paragraph explaining what happened in the section.</p>`,
      ),
    );
    expect(content_en).toContain("#### School Leaders Quit the Party");
    expect(content_en).not.toContain("*School Leaders Quit the Party*");
  });

  it("uses ### when the article has no real <h3> heading of its own", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="normal"><em>Story 1</em></p>
         <p class="normal">First story prose goes here.</p>
         <p class="normal"><em><strong>Story 2</strong></em></p>
         <p class="normal">Second story prose goes here.</p>`,
      ),
    );
    expect(content_en).toContain("### Story 1");
    expect(content_en).toContain("### Story 2");
    expect(content_en).not.toContain("#### Story");
  });

  it("does NOT promote an italic author byline (the 'By a …' false positive)", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<h3>My Door Opens</h3>
         <p class="normal"><em>By a Falun Dafa practitioner in Shaanxi Province, China</em></p>
         <p class="normal">The story begins here with ordinary prose.</p>`,
      ),
    );
    expect(content_en).toContain(
      "*By a Falun Dafa practitioner in Shaanxi Province, China*",
    );
    expect(content_en).not.toContain("#### By a Falun Dafa");
  });

  it("does NOT promote an italic editor's note or a punctuated/long sentence", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="normal"><em>Editor's note: the author's own understanding</em></p>
         <p class="normal">Body prose follows.</p>
         <p class="normal"><em>Falun Dafa is extraordinary and magnificent.</em></p>
         <p class="normal">More prose.</p>`,
      ),
    );
    expect(content_en).not.toContain("#### Editor");
    expect(content_en).not.toContain("### Editor");
    expect(content_en).toContain(
      "*Editor's note: the author's own understanding*",
    );
    // ends with a period -> stays an italic sentence, not a heading
    expect(content_en).toContain(
      "*Falun Dafa is extraordinary and magnificent.*",
    );
  });

  it("does NOT bold+italic-promote an italic <p> with a stray EMPTY <strong>", () => {
    // <em>Title</em><strong></strong> is two children -> not the single-wrapper
    // shape, so it must not be read as bold+italic.
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="normal"><em>Resolute Righteous Thoughts</em><strong></strong></p>
         <p class="normal">Prose body.</p>`,
      ),
    );
    expect(content_en).not.toContain("#### Resolute Righteous Thoughts");
    expect(content_en).not.toContain("*** ");
    expect(content_en).toContain("*Resolute Righteous Thoughts*");
  });
});

describe("parseArticleHtml — quote merging and dividers", () => {
  it("merges adjacent <p class='quote'> blocks into one blockquote (incl. a bare connector)", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="quote"><span class="section">First Master quote line</span></p>
         <p class="quote">and</p>
         <p class="quote"><span class="section">Second Master quote line</span></p>`,
      ),
    );
    expect(content_en).toContain(
      "> First Master quote line\n> and\n> Second Master quote line",
    );
    // The fragments must not become separate blockquote boxes.
    expect(content_en).not.toContain("> First Master quote line\n\n> and");
  });

  it("normalizes a symbol-only divider paragraph to a markdown rule", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="normal">Before the break.</p>
         <p class="normal">* * * * * * *</p>
         <p class="normal">After the break.</p>`,
      ),
    );
    expect(content_en).toContain("\n\n---\n\n");
    expect(content_en).not.toContain("* * * * * * *");
  });
});

describe("parseArticleHtml — images", () => {
  it("emits a single image with its caption as the alt (→ figcaption)", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="splitted image-container">
          <span class="section"><a href="/u/article_images/2026-5-11-x-0.jpg"><img src="/u/article_images/hashA.jpg" style="width:500px;"/></a></span>
          <span class="section">A single caption here. (Minghui.org)</span>
        </p>`,
      ),
    );
    expect(content_en).toContain(
      "![A single caption here. (Minghui.org)](https://en.minghui.org/u/article_images/hashA.jpg)",
    );
  });

  it("emits each image alt-less plus one italic caption when a container has several", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="splitted image-container">
          <span class="section"><a href="/u/article_images/x-0.jpg"><img src="/u/article_images/hash1.jpg" style="width:500px;"/></a></span>
          <span class="section"><a href="/u/article_images/x-1.jpg"><img src="/u/article_images/hash2.jpg"/></a></span>
          <span class="section">Two images caption here. (Minghui.org)</span>
        </p>`,
      ),
    );
    expect(content_en).toContain(
      "![](https://en.minghui.org/u/article_images/hash1.jpg)",
    );
    expect(content_en).toContain(
      "![](https://en.minghui.org/u/article_images/hash2.jpg)",
    );
    expect(content_en).toContain("*Two images caption here. (Minghui.org)*");
  });

  it("emits a bare image when the container has no caption (regression: image not dropped)", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="splitted image-container">
          <span class="section"><a href="/u/article_images/x-0.jpg"><img src="/u/article_images/solo.jpg" style="width:500px;"/></a></span>
        </p>`,
      ),
    );
    expect(content_en).toContain(
      "![](https://en.minghui.org/u/article_images/solo.jpg)",
    );
  });

  it("drops an unresolvable image src and keeps the caption italic", () => {
    const { content_en } = parseArticleHtml(
      wrap(
        `<p class="splitted image-container">
          <span class="section"><img src="relative-no-slash.jpg"/></span>
          <span class="section">Caption with bad image. (Minghui.org)</span>
        </p>`,
      ),
    );
    expect(content_en).not.toContain("![");
    expect(content_en).toContain("*Caption with bad image. (Minghui.org)*");
  });
});

describe("parseBreadcrumb", () => {
  const bc = (inner: string) =>
    `<html><body><div class="bread-crumb">${inner}</div></body></html>`;

  it("splits Home > Parent > Sub into category + subcategory", () => {
    const html = bc(
      `<a href="/">Home</a> &gt; <a href="/cc/24/">Cultivation</a> &gt; ` +
        `<a href="/cc/26/">Cultivation Insights</a>`,
    );
    expect(parseBreadcrumb(html)).toEqual({
      category: "Cultivation",
      subcategory: "Cultivation Insights",
    });
  });

  it("reads a non-Cultivation top-level section (e.g. About Dafa)", () => {
    const html = bc(
      `<a href="/">Home</a> &gt; <a href="/cc/15/">About Dafa</a> &gt; ` +
        `<a href="/cc/16/">Introduction to Falun Dafa</a>`,
    );
    expect(parseBreadcrumb(html)).toEqual({
      category: "About Dafa",
      subcategory: "Introduction to Falun Dafa",
    });
  });

  it("keeps the full sub-path for a 3+-level breadcrumb (News & Events case)", () => {
    const html = bc(
      `<a href="/">Home</a> &gt; <a href="/cc/33/">News &amp; Events</a> &gt; ` +
        `<a href="/cc/36/">World Falun Dafa Day</a> &gt; ` +
        `<a href="/cc/82/">Dafa Day Perspectives</a>`,
    );
    expect(parseBreadcrumb(html)).toEqual({
      category: "News & Events",
      subcategory: "World Falun Dafa Day › Dafa Day Perspectives",
    });
  });

  it("returns only the parent when the breadcrumb has a single section link", () => {
    const html = bc(
      `<a href="/">Home</a> &gt; <a href="/cc/24/">Cultivation</a>`,
    );
    expect(parseBreadcrumb(html)).toEqual({
      category: "Cultivation",
      subcategory: undefined,
    });
  });

  it("returns {} when there is no breadcrumb div", () => {
    expect(
      parseBreadcrumb("<html><body><p>No crumbs here.</p></body></html>"),
    ).toEqual({});
  });

  it("returns {} when the breadcrumb has no /cc/ section links (Home only)", () => {
    expect(parseBreadcrumb(bc(`<a href="/">Home</a>`))).toEqual({});
  });

  it("decodes HTML entities and collapses whitespace in section names", () => {
    const html = bc(
      `<a href="/">Home</a> &gt; <a href="/cc/99/">Health &amp;\n  Healing</a> &gt; ` +
        `<a href="/cc/100/">Recovery</a>`,
    );
    expect(parseBreadcrumb(html)).toEqual({
      category: "Health & Healing",
      subcategory: "Recovery",
    });
  });

  it("never throws on empty or malformed input", () => {
    expect(() => parseBreadcrumb("")).not.toThrow();
    expect(parseBreadcrumb("")).toEqual({});
  });
});

const PUREINSIGHT_FIXTURE = `
<html lang="en">
  <head>
    <link rel="canonical" href="https://pureinsight.org/article/journey-of-sacred-destiny-1-motian-kingdom-and-the-pyramid" />
    <meta property="article:published_time" content="2024-02-05T23:24:20-0500" />
  </head>
  <body>
    <ol class="breadcrumb">
      <li><a href="/">Home</a></li>
      <li><a href="/category/life-civilization">Life &amp; Civilization</a></li>
      <li><a href="/category/spirit">Spirit</a></li>
    </ol>
    <h1 class="page-header">
      <span>Journey of Sacred Destiny (1): Motian Kingdom and the Pyramid</span>
    </h1>
    <article data-history-node-id="7823" class="wenzhang full clearfix pi-article">
      <div class="pi-meta">
        <span class="pi-meta-author">Qihang</span>
        <time class="pi-meta-date" datetime="2024-02-05T23:24:20-05:00">February 5, 2024</time>
      </div>
      <div class="content">
        <div class="field field--name-body field--type-text-with-summary field--label-hidden field--item">
          <p><strong>[PureInsight.org] </strong>The Great Pyramid of Egypt has stood in the desert with a <a href="/node/1234">related link</a>.</p>
          <p><img src="/sites/default/files/pyramid.jpg" alt="The Great Pyramid" /></p>
          <p>(To be continued)</p>
          <p>Chinese version: https://www.zhengjian.org/node/115173<br />&nbsp;</p>
          <p>&nbsp;</p>
        </div>
      </div>
    </article>
  </body>
</html>
`;

describe("PureInsight parser and metadata extractors", () => {
  it("extracts title, body, relative links, images, and strips trailing Chinese version footer", () => {
    const { title_en, content_en } = parsePureInsightHtml(PUREINSIGHT_FIXTURE);
    expect(title_en).toBe(
      "Journey of Sacred Destiny (1): Motian Kingdom and the Pyramid",
    );
    expect(content_en).toContain(
      "**[PureInsight.org]** The Great Pyramid of Egypt",
    );
    expect(content_en).toContain("[related link](https://pureinsight.org/node/1234)");
    expect(content_en).toContain(
      "![The Great Pyramid](https://pureinsight.org/sites/default/files/pyramid.jpg)",
    );
    expect(content_en).toContain("(To be continued)");
    expect(content_en).not.toContain("Chinese version:");
    expect(content_en).not.toContain("zhengjian.org");
  });

  it("extracts breadcrumb hierarchy", () => {
    expect(parsePureInsightBreadcrumb(PUREINSIGHT_FIXTURE)).toEqual({
      category: "Life & Civilization",
      subcategory: "Spirit",
    });
  });

  it("extracts original publish date, node ID, and canonical URL", () => {
    expect(parsePureInsightDate(PUREINSIGHT_FIXTURE)).toBe("2024-02-05");
    expect(parsePureInsightNodeId(PUREINSIGHT_FIXTURE)).toBe("7823");
    expect(
      parsePureInsightCanonicalUrl(
        PUREINSIGHT_FIXTURE,
        "https://pureinsight.org/node/7823",
      ),
    ).toBe(
      "https://pureinsight.org/article/journey-of-sacred-destiny-1-motian-kingdom-and-the-pyramid",
    );
  });

  it("computes sourceBodyTextLength for PureInsight excluding Chinese version footer", () => {
    const len = sourceBodyTextLength(PUREINSIGHT_FIXTURE, "pureinsight");
    expect(len).toBeGreaterThan(50);
  });
});
