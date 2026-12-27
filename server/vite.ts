import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config.ts";
import { nanoid } from "nanoid";
import { log } from "./utils/log";
import { optionalAuth } from "./middleware/auth.middleware";
import { hasLeftThrough } from "./services/leftTrip";
import { withInvitePreview } from "./utils/openGraph";

const viteLogger = createLogger();

function isApiPath(url: string) {
  return url === "/api" || url.startsWith("/api/");
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const config = (viteConfig as any).default || viteConfig;
  log(`Vite root: ${config.root}`, "vite");
  log(`Vite config keys: ${Object.keys(config).join(", ")}`, "vite");

  const vite = await createViteServer({
    ...config,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    if (isApiPath(url)) {
      return next();
    }

    try {
      const clientTemplate = path.resolve(import.meta.dirname, "..", "client", "index.html");

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(`src="/src/main.tsx"`, `src="/src/main.tsx?v=${nanoid()}"`);
      const page = await withInvitePreview(
        await vite.transformIndexHtml(url, template),
        url,
        `${req.protocol}://${req.get("host")}`,
      );
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

let version: string | undefined;
/** The built app's version: the name of its main file, the same thing its pages go by. */
export function appVersion(): string {
  if (version === undefined) {
    const page = path.resolve(import.meta.dirname, "..", "dist", "public", "index.html");
    version = fs.existsSync(page)
      ? (fs.readFileSync(page, "utf-8").match(/src="\/assets\/([\w-]+)\.js"/)?.[1] ?? "")
      : "";
  }
  return version;
}

/** The page and the service worker decide which version opens: no copy may be kept. */
const NEVER_KEPT = "no-store, no-cache, must-revalidate";

export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "..", "dist", "public");

  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(
    express.static(distPath, {
      maxAge: "1y",
      immutable: true,
      // Only content-hashed build output (/assets/*) may be cached forever.
      // Installers, latest.json (the desktop updater manifest), the web
      // manifest, icons and robots.txt keep their names across releases and
      // were being cached as immutable for a year.
      setHeaders: (res, filePath) => {
        if (/[\\/]public[\\/](index\.html|sw\.js)$/.test(filePath))
          res.setHeader("Cache-Control", NEVER_KEPT);
        else if (!/[\\/]assets[\\/]/.test(filePath)) res.setHeader("Cache-Control", "no-cache");
      },
      // express.static's default `index: true` auto-serves index.html itself
      // whenever a request resolves to it (including "/") — WITH the same 1y
      // immutable cache meant for hashed asset filenames. Since that header is
      // "public", any CDN/shared cache in front of the app can then keep
      // serving a stale index.html (pointing at an old JS bundle) to every
      // visitor for up to a year after a deploy. index.html must always be
      // revalidated, so route it through the catch-all below instead, which
      // sets NEVER_KEPT.
      index: false,
    }),
  );

  // A file of another version. Answering with the page instead would put HTML
  // where a script belongs, in the browser and in the service worker's copies.
  app.use("/assets", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).type("text").send("Not found");
  });

  // Static download page lives at /download/index.html; serve it for the
  // bare /download URL too (express.static has index:false, so a directory
  // request would otherwise fall through to the SPA shell below).
  app.get(["/download", "/download/"], (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.resolve(distPath, "download", "index.html"));
  });

  // Invite links: the same page, plus a preview for WhatsApp and friends.
  app.get("/join/:token", optionalAuth, async (req, res, next) => {
    try {
      // They left by this link: not even the trip's name in the page.
      if (await hasLeftThrough(req, req.params.token)) {
        res.setHeader("Cache-Control", "no-store");
        return res.redirect(302, "/");
      }
      const html = await fs.promises.readFile(path.resolve(distPath, "index.html"), "utf-8");
      const page = await withInvitePreview(html, req.path, `${req.protocol}://${req.get("host")}`);
      res.setHeader("Cache-Control", NEVER_KEPT);
      res.type("html").send(page);
    } catch (err) {
      next(err);
    }
  });

  // fall through to index.html if the file doesn't exist
  app.use("*", (req, res) => {
    if (isApiPath(req.originalUrl)) {
      return res.status(404).json({ message: "API route not found" });
    }
    // sendFile would otherwise set its own header.
    res.setHeader("Cache-Control", NEVER_KEPT);
    res.sendFile(path.resolve(distPath, "index.html"), { cacheControl: false });
  });
}
