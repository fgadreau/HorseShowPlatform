import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, expect } from "@playwright/test";
import { serverlessBrowser } from "../server/vet/serverless-browser.mjs";

const origin = "http://127.0.0.1:5211";
const api = "https://hsp-oauth-test.supabase.co";
const server = await createServer({
  configFile: false,
  envDir: false,
  plugins: [react()],
  define: {
    "import.meta.env.VITE_DEPLOY_ENV": JSON.stringify("staging"),
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("test-publishable-key"),
    "import.meta.env.VITE_SUPABASE_PROJECT_REF": JSON.stringify("hsp-oauth-test"),
    "import.meta.env.VITE_PRODUCTION_SUPABASE_PROJECT_REF": JSON.stringify("hsp-production-test"),
  },
  server: { host: "127.0.0.1", port: 5211, strictPort: true },
});

let browser;
try {
  await server.listen();
  browser = process.platform === "linux"
    ? await serverlessBrowser.launch()
    : await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem("horseshow.locale", "fr"));
  const errors = [];
  const callbacks = [];
  let googleEnabled = false;
  let settingsRequests = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "apikey,authorization,content-type,x-client-info",
      "access-control-allow-methods": "GET,OPTIONS,POST",
    };
    if (url.origin !== api) return route.abort();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === "/auth/v1/settings") {
      settingsRequests++;
      return route.fulfill({ headers: cors, json: { external: { google: googleEnabled } } });
    }
    if (url.pathname === "/auth/v1/authorize") {
      callbacks.push(url);
      const destination = new URL(url.searchParams.get("redirect_to"));
      expect(destination.origin).toBe(origin);
      destination.hash = "error=access_denied&error_description=User+canceled";
      return route.fulfill({ status: 302, headers: { location: destination.toString() } });
    }
    if (url.pathname.startsWith("/rest/v1/")) return route.fulfill({ headers: cors, json: [] });
    return route.abort();
  });

  await page.goto(`${origin}/?invitation=1`);
  await expect.poll(() => settingsRequests).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Continuer avec Google" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Créer un compte" })).toBeVisible();
  await expect(page.getByLabel("Courriel", { exact: true })).toBeVisible();

  googleEnabled = true;
  await page.goto(`${origin}/?invitation=1`);
  const googleButton = page.getByRole("button", { name: "Continuer avec Google" });
  await expect(googleButton).toBeEnabled();
  await expect(page.getByText(/compte Google qui utilise l’adresse de votre invitation/)).toBeVisible();
  await googleButton.click();
  await expect.poll(() => callbacks.length).toBe(1);
  expect(callbacks[0].searchParams.get("provider")).toBe("google");
  expect(callbacks[0].searchParams.get("prompt")).toBe("select_account");
  expect(callbacks[0].searchParams.get("redirect_to")).toBe(`${origin}/?oauth=google&invitation=1`);
  await expect(page.getByText(/La connexion avec Google n’a pas abouti/)).toBeVisible();
  await expect(page).toHaveURL(`${origin}/?invitation=1`);
  await expect(page.getByLabel("Courriel", { exact: true })).toBeVisible();

  await page.goto(origin);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connexion", exact: true })).toBeVisible();
  await googleButton.click();
  await expect.poll(() => callbacks.length).toBe(2);
  expect(callbacks[1].searchParams.get("redirect_to")).toBe(`${origin}/?oauth=google`);
  await expect(page.getByText(/La connexion avec Google n’a pas abouti/)).toBeVisible();
  await expect(page.getByLabel("Mot de passe", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  console.log("PASS: Google appears only when enabled, preserves invitation context, and returns to email sign-in after cancellation.");
} finally {
  await browser?.close();
  await server.close();
}
