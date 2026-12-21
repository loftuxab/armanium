// `test` for every spec: the client gets the product's shipped configuration files (src/configurator/shipped/), not the
// ones in public/, which a fork edits. A spec that routes one of them itself still wins: its page routes come before
// context routes, and its context routes are registered after this one.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test as base, type BrowserContext, type Request } from '@playwright/test';

export * from '@playwright/test';

const SHIPPED = new URL('../src/configurator/shipped/', import.meta.url);
const FILES = new Set(readdirSync(SHIPPED));

/** The shipped file a request asks for (app.config.json, theme.css… under any base path), or null. */
export function shippedFile(request: Request): string | null {
  const name = new URL(request.url()).pathname.split('/').pop()!;
  // A module the dev server serves (`…/shipped/x.json?import`) is code, not the file.
  return FILES.has(name) && request.resourceType() !== 'script' ? fileURLToPath(new URL(name, SHIPPED)) : null;
}

/** Serves the shipped files to `context`; the `context` fixture does it, a context made with browser.newContext() calls it. */
export async function serveShipped(context: BrowserContext) {
  await context.route(
    (url) => FILES.has(url.pathname.split('/').pop()!),
    (route) => {
      const path = shippedFile(route.request());
      return path ? route.fulfill({ path }) : route.fallback();
    },
  );
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await serveShipped(context);
    await use(context);
  },
});
