import { test, type Browser, type BrowserContext } from "@playwright/test";

export async function testContext(browser: Browser, baseURL: string, mediaOrigin?: string): Promise<BrowserContext> {
  const project = test.info().project.use;
  const context = await browser.newContext({
    ...project,
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return origin === baseURL || origin === mediaOrigin ? route.continue() : route.abort();
  });
  return context;
}

export async function explicitViewportContext(
  browser: Browser,
  baseURL: string,
  viewport: { width: number; height: number },
  touch = true,
): Promise<BrowserContext> {
  const project = test.info().project.use;
  const context = await browser.newContext({
    ...project,
    viewport,
    isMobile: touch,
    hasTouch: touch,
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return origin === baseURL ? route.continue() : route.abort();
  });
  return context;
}
