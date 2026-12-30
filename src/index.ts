import { INDIVIDUAL_REDIRECT_RULES } from "./redirect-rules";

export interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

const STATIC_ASSET_EXT_PATTERN =
  /\.(?:css|js|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|xml|txt|json)$/i;

const DIRECT_ROOT_SUBPATHS = [
  "/docs/",
  "/categories/",
  "/tags/",
  "/assets/",
  "/katex/",
  "/icons/",
  "/asciinema/",
];

const GONE_CMD_PATTERN = /^(?:cmd|plugin)=(?!read\b)/i;

const GONE_PAGE_PATTERN =
  /^(?::config(?:\/.*)?|MenuBar|RecentChanges|RecentDeleted|InterWiki.*|SandBox|FormattingRules|Help|test)(?:\.html)?$/i;

const FRONTPAGE_QUERY_PATTERN =
  /^(?:(?:cmd|plugin)=read&(?:amp;)?(?:page=)?)?(?:FrontPage|トップページ)(?:\.html)?$/i;

const FRONTPAGE_PATH_PATTERN = /^(?:FrontPage|トップページ)(?:\.html)?$/i;

const READ_PREFIX_PATTERN = /^(?:plugin|cmd)=read&(?:amp;)?page=(.+)$/i;

const GENERIC_QUERY_READ_PATTERN = /^(?:plugin|cmd)=read&(?:amp;)?page=([^&]+)/i;
const GENERIC_QUERY_PAGE_PATTERN = /^page=([^&]+)/i;
const GENERIC_QUERY_PLAIN_PATTERN = /^([^&=]+?)(?:\.html)?$/;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(safeDecode(segment)))
    .join("/");
}

function redirect301(origin: string, decodedPath: string): Response {
  const encodedPath = encodePathSegments(decodedPath);
  return Response.redirect(new URL(encodedPath, origin).toString(), 301);
}

function redirect301Raw(origin: string, rawPath: string): Response {
  return Response.redirect(new URL(rawPath, origin).toString(), 301);
}

function matchIndividualRule(candidate: string): string | null {
  for (const rule of INDIVIDUAL_REDIRECT_RULES) {
    if (rule.pattern.test(candidate)) {
      return rule.target;
    }
  }
  return null;
}

export function resolveWikiRedirect(url: URL): Response | null {
  if (url.pathname !== "/wiki" && !url.pathname.startsWith("/wiki/")) {
    return null;
  }

  const rawSubPath = url.pathname === "/wiki" ? "/" : url.pathname.slice("/wiki".length);
  const decodedSubPath = safeDecode(rawSubPath);
  const rawQuery = url.search.startsWith("?") ? url.search.slice(1) : "";
  const decodedQuery = safeDecode(rawQuery);

  // 1. Existing Hugo site paths moved from /wiki/* to root /*
  if (
    rawSubPath === "/sitemap.xml" ||
    DIRECT_ROOT_SUBPATHS.some((prefix) => decodedSubPath.startsWith(prefix)) ||
    (rawSubPath !== "/index.php" &&
      rawSubPath !== "/index.html" &&
      rawSubPath !== "/404.html" &&
      STATIC_ASSET_EXT_PATTERN.test(decodedSubPath))
  ) {
    return redirect301Raw(url.origin, rawSubPath);
  }

  const isWikiEntrypoint = rawSubPath === "/" || rawSubPath === "/index.php";

  // 2. Deprecated PukiWiki functions & system pages -> 410 Gone
  if (isWikiEntrypoint && rawQuery) {
    if (GONE_CMD_PATTERN.test(rawQuery) || GONE_PAGE_PATTERN.test(decodedQuery)) {
      return new Response("Gone", { status: 410 });
    }
  }

  const relativePath = decodedSubPath.replace(/^\/+/, "");
  if (relativePath && GONE_PAGE_PATTERN.test(relativePath)) {
    return new Response("Gone", { status: 410 });
  }

  // 3. FrontPage / トップページ -> /
  if (isWikiEntrypoint && rawQuery && FRONTPAGE_QUERY_PATTERN.test(decodedQuery)) {
    return redirect301Raw(url.origin, "/");
  }
  if (relativePath && FRONTPAGE_PATH_PATTERN.test(relativePath)) {
    return redirect301Raw(url.origin, "/");
  }

  // 4. Individual 184 rules (RewriteMap / RenameLog / SlugDiff)
  if (isWikiEntrypoint && rawQuery) {
    const readMatch = rawQuery.match(READ_PREFIX_PATTERN);
    const queryCandidate = safeDecode(readMatch ? readMatch[1] : rawQuery);
    const target = matchIndividualRule(queryCandidate);
    if (target) {
      return redirect301(url.origin, target);
    }
  }

  if (relativePath && rawSubPath !== "/index.php") {
    const target = matchIndividualRule(relativePath);
    if (target) {
      return redirect301(url.origin, target);
    }
  }

  // 5. Generic fallback: /wiki/<page>.html -> /docs/<page>/
  if (
    relativePath &&
    relativePath !== "index.html" &&
    relativePath !== "404.html" &&
    relativePath.endsWith(".html")
  ) {
    const pageName = relativePath.slice(0, -".html".length);
    return redirect301(url.origin, `/docs/${pageName}/`);
  }

  // 6. Generic fallback: query string on /wiki, /wiki/, /wiki/index.php
  if (isWikiEntrypoint && rawQuery) {
    const readMatch = rawQuery.match(GENERIC_QUERY_READ_PATTERN);
    if (readMatch) {
      return redirect301(url.origin, `/docs/${safeDecode(readMatch[1])}/`);
    }

    const pageMatch = rawQuery.match(GENERIC_QUERY_PAGE_PATTERN);
    if (pageMatch) {
      return redirect301(url.origin, `/docs/${safeDecode(pageMatch[1])}/`);
    }

    const plainMatch = rawQuery.match(GENERIC_QUERY_PLAIN_PATTERN);
    if (plainMatch) {
      return redirect301(url.origin, `/docs/${safeDecode(plainMatch[1])}/`);
    }
  }

  // 7. Root /wiki, /wiki/, /wiki/index.php, /wiki/index.html without matching query -> /
  if (
    rawSubPath === "/" ||
    rawSubPath === "/index.php" ||
    rawSubPath === "/index.html"
  ) {
    return redirect301Raw(url.origin, "/");
  }

  return null;
}

export async function handleRequest(request: Request, assets: AssetFetcher): Promise<Response> {
  const url = new URL(request.url);
  const redirectResponse = resolveWikiRedirect(url);
  if (redirectResponse) {
    return redirectResponse;
  }

  // Render custom 404.html for unmatched paths (not_found_handling: "none")
  const notFoundReq = new Request(new URL("/404.html", url.origin), {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers: request.headers,
  });
  const notFoundAsset = await assets.fetch(notFoundReq);
  if (notFoundAsset.ok) {
    return new Response(request.method === "HEAD" ? null : notFoundAsset.body, {
      status: 404,
      headers: notFoundAsset.headers,
    });
  }
  return new Response("Not Found", { status: 404 });
}

export default {
  async fetch(request, env): Promise<Response> {
    return handleRequest(request, env.ASSETS);
  },
} satisfies ExportedHandler<Env>;
