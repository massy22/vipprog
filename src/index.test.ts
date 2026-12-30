import { describe, expect, it } from "vitest";
import { handleRequest, resolveWikiRedirect } from "./index";
import { INDIVIDUAL_REDIRECT_RULES } from "./redirect-rules";

function expectedUrl(target: string): string {
  const encoded = target
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://vipprog.net${encoded}`;
}

describe("vipprog-wiki root migration & legacy /wiki/* redirects", () => {
  it("contains all 184 individual rules from .htaccess", () => {
    expect(INDIVIDUAL_REDIRECT_RULES).toHaveLength(184);
  });

  it("redirects /wiki, /wiki/, /wiki/index.php, /wiki/index.html to /", () => {
    for (const path of ["/wiki", "/wiki/", "/wiki/index.php", "/wiki/index.html"]) {
      const res = resolveWikiRedirect(new URL(`https://vipprog.net${path}`));
      expect(res?.status, path).toBe(301);
      expect(res?.headers.get("Location"), path).toBe("https://vipprog.net/");
    }
  });

  it("redirects existing /wiki/docs/* and /wiki/sitemap.xml to root paths", () => {
    const docRes = resolveWikiRedirect(
      new URL("https://vipprog.net/wiki/docs/%E3%83%97%E3%83%AD%E3%82%B0%E3%83%A9%E3%83%9F%E3%83%B3%E3%82%B0%E8%A8%80%E8%AA%9E/C/")
    );
    expect(docRes?.status).toBe(301);
    expect(docRes?.headers.get("Location")).toBe(
      "https://vipprog.net/docs/%E3%83%97%E3%83%AD%E3%82%B0%E3%83%A9%E3%83%9F%E3%83%B3%E3%82%B0%E8%A8%80%E8%AA%9E/C/"
    );

    const smRes = resolveWikiRedirect(new URL("https://vipprog.net/wiki/sitemap.xml"));
    expect(smRes?.status).toBe(301);
    expect(smRes?.headers.get("Location")).toBe("https://vipprog.net/sitemap.xml");
  });

  it("returns 410 Gone for deprecated PukiWiki commands and system pages", () => {
    const goneUrls = [
      "https://vipprog.net/wiki/?cmd=edit&page=first",
      "https://vipprog.net/wiki/?plugin=rss",
      "https://vipprog.net/wiki/index.php?cmd=diff&page=faq",
      "https://vipprog.net/wiki/?MenuBar",
      "https://vipprog.net/wiki/?RecentChanges.html",
      "https://vipprog.net/wiki/MenuBar",
      "https://vipprog.net/wiki/InterWikiName.html",
      "https://vipprog.net/wiki/:config/plugin",
    ];
    for (const u of goneUrls) {
      const res = resolveWikiRedirect(new URL(u));
      expect(res?.status, u).toBe(410);
    }
  });

  it("redirects FrontPage and トップページ to /", () => {
    const urls = [
      "https://vipprog.net/wiki/?FrontPage",
      "https://vipprog.net/wiki/?FrontPage.html",
      "https://vipprog.net/wiki/?cmd=read&page=FrontPage",
      "https://vipprog.net/wiki/FrontPage",
      "https://vipprog.net/wiki/%E3%83%88%E3%83%83%E3%83%97%E3%83%9A%E3%83%BC%E3%82%B8.html",
    ];
    for (const u of urls) {
      const res = resolveWikiRedirect(new URL(u));
      expect(res?.status, u).toBe(301);
      expect(res?.headers.get("Location"), u).toBe("https://vipprog.net/");
    }
  });

  it("matches all 184 individual rules via query, cmd=read, and path forms", () => {
    for (const rule of INDIVIDUAL_REDIRECT_RULES) {
      const encodedSource = rule.source
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const target = expectedUrl(rule.target);

      const qRes = resolveWikiRedirect(new URL(`https://vipprog.net/wiki/?${encodedSource}`));
      expect(qRes?.status, `query:${rule.source}`).toBe(301);
      expect(qRes?.headers.get("Location"), `query:${rule.source}`).toBe(target);

      const cmdRes = resolveWikiRedirect(
        new URL(`https://vipprog.net/wiki/index.php?cmd=read&page=${encodedSource}`)
      );
      expect(cmdRes?.status, `cmd:${rule.source}`).toBe(301);
      expect(cmdRes?.headers.get("Location"), `cmd:${rule.source}`).toBe(target);

      const pRes = resolveWikiRedirect(new URL(`https://vipprog.net/wiki/${encodedSource}.html`));
      expect(pRes?.status, `path:${rule.source}`).toBe(301);
      expect(pRes?.headers.get("Location"), `path:${rule.source}`).toBe(target);
    }
  });

  it("handles generic .html path and query fallbacks", () => {
    const pRes = resolveWikiRedirect(
      new URL("https://vipprog.net/wiki/%E5%B0%82%E3%83%96%E3%83%A9%E9%96%8B%E7%99%BA%E3%81%B8%E3%81%AE%E9%81%93.html")
    );
    expect(pRes?.status).toBe(301);
    expect(pRes?.headers.get("Location")).toBe(expectedUrl("/docs/専ブラ開発への道/"));

    const qRes = resolveWikiRedirect(
      new URL("https://vipprog.net/wiki/?cmd=read&page=%E3%83%86%E3%82%B9%E3%83%88%E3%83%9A%E3%83%BC%E3%82%B8")
    );
    expect(qRes?.status).toBe(301);
    expect(qRes?.headers.get("Location")).toBe(expectedUrl("/docs/テストページ/"));

    const plainRes = resolveWikiRedirect(
      new URL("https://vipprog.net/wiki/?%E5%B0%82%E3%83%96%E3%83%A9%E9%96%8B%E7%99%BA%E3%81%B8%E3%81%AE%E9%81%93")
    );
    expect(plainRes?.status).toBe(301);
    expect(plainRes?.headers.get("Location")).toBe(expectedUrl("/docs/専ブラ開発への道/"));
  });

  it("returns 404 with custom 404.html body for unmatched paths", async () => {
    const mockAssets = {
      fetch: async (input: RequestInfo | URL) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (reqUrl.endsWith("/404.html")) {
          return new Response("<h1>404 Not Found</h1>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const res = await handleRequest(new Request("https://vipprog.net/does-not-exist"), mockAssets);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("404 Not Found");
  });
});
