import test from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@/generated/prisma";
import { ensureAdminBrowserInternal, excludeAdminLoginVisitors, excludeBrowserHistory, excludeVisitorAndHistory, exclusionRequestAllowed, exclusionVisitor } from "./analyticsExclusion";
import { hasAnalyticsExclusion } from "../analytics/exclusion";
import { isAdminPath } from "../analytics/events";
import { isSitePage } from "../analytics/acquisition";
import { orderAnalyticsContext } from "./orderAnalytics";
import { INTERNAL_BROWSER_COOKIE, adminSessionTokenHash, internalBrowserVisitor, signInternalBrowser } from "./internalTrafficCookie";

const req = (cookie = "v_id=visitor-owner-0001; s_id=session-owner-0001", origin = "https://delpasqua.com") => new Request("https://delpasqua.com/api/analytics/exclude/?visitorId=someone-else", {
  method: "POST", headers: { cookie, origin, "sec-fetch-site": "same-origin" },
});

test("permanent exclusion does not match similarly named cookies or false values", () => {
  assert(hasAnalyticsExclusion("v_id=visitor-owner; analytics_excluded=1; s_id=session-owner"));
  for (const header of ["", "analytics_excluded=0", "other_analytics_excluded=1", "analytics_excluded=10"]) assert.equal(hasAnalyticsExclusion(header), false);
});

test("exclusion only accepts same-origin POST and the existing anonymous cookie", () => {
  assert(exclusionRequestAllowed(req()));
  assert.equal(exclusionRequestAllowed(req("", "https://evil.example")), false);
  assert.equal(exclusionRequestAllowed(new Request(req(), { headers: { origin: "https://delpasqua.com", "sec-fetch-site": "cross-site" } })), false);
  assert.equal(exclusionVisitor(req()), "visitor-owner-0001");
  assert.equal(exclusionVisitor(req("v_id=%27%3BSELECT")), null);
  assert.equal(exclusionVisitor(req("")), null);
});

test("history exclusion is atomic, scoped to one browser/environment and idempotent", async () => {
  const calls: unknown[] = [];
  const markers = new Set<string>();
  let activeHistory = 12;
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<number>) => run({ analyticsEvent: {
      upsert: async (args: { where: { id: string }; create: { visitorId: string; isInternal: boolean; type: string; env: string } }) => {
        assert.equal(args.create.visitorId, "visitor-owner-0001");
        assert.equal(args.create.type, "analytics_excluded");
        assert.equal(args.create.env, "prod");
        assert.equal(args.create.isInternal, true);
        markers.add(args.where.id);
      },
      updateMany: async (args: unknown) => {
        calls.push(args);
        const count = activeHistory; activeHistory = 0;
        return { count };
      },
      findMany: async () => [],
    }, orderEvent: { findMany: async () => [] } }),
  } as unknown as Pick<PrismaClient, "$transaction">;
  assert.equal(await excludeBrowserHistory(db, req()), 12);
  assert.equal(await excludeBrowserHistory(db, req()), 0);
  assert.equal(markers.size, 1);
  assert.deepEqual(calls[0], { where: { OR: [{ visitorId: "visitor-owner-0001" }], env: "prod", isInternal: false }, data: { isInternal: true } });
  assert.equal(await excludeBrowserHistory({ $transaction: () => assert.fail("no identity means no query") } as unknown as Pick<PrismaClient, "$transaction">, req("")), 0);
});

test("a signed internal browser survives visitor and network changes and rejects modified or cross-environment cookies", () => {
  const secret = "fixture-signing-secret";
  const token = signInternalBrowser("prod", "visitor-owner-0001", secret);
  const browser = (value: string, host = "www.delpasqua.com") => new Request(`https://${host}/api/analytics`, {
    headers: { cookie: `${INTERNAL_BROWSER_COOKIE}=${value}; v_id=new-visitor`, "x-forwarded-for": "198.51.100.4" },
  });
  assert.equal(internalBrowserVisitor(browser(token), secret), "visitor-owner-0001");
  assert.equal(internalBrowserVisitor(browser(token.replace("owner", "other")), secret), null);
  assert.equal(internalBrowserVisitor(browser(token, "localhost"), secret), null);
  assert.equal(internalBrowserVisitor(browser(token), "different-secret"), null);
});

test("excluded browsers cannot attach an analytics identity to a commercial order", () => {
  assert(orderAnalyticsContext(req()));
  assert.equal(orderAnalyticsContext(req("v_id=visitor-owner-0001; s_id=session-owner-0001; analytics_excluded=1")), null);
});

test("admin login paths are excluded from storefront site traffic", () => {
  assert.equal(isAdminPath("/login/"), true);
  assert.equal(isAdminPath("/en/login/"), true);
  assert.equal(isSitePage("/login/"), false);
  assert.equal(isSitePage("/en/login/"), false);
});

test("adminSessionTokenHash hashes valid admin_session cookies and ignores missing or malformed ones", () => {
  assert.equal(adminSessionTokenHash(req("")), null);
  assert.equal(adminSessionTokenHash(req("admin_session=short")), null);
  const hash = adminSessionTokenHash(req("v_id=abc123456; admin_session=valid-admin-session-token-1234567890"));
  assert.match(hash ?? "", /^[a-f0-9]{64}$/);
});

test("ensureAdminBrowserInternal marks browser, preserves custom labels, reclassifies history and respects revocation on sync", async () => {
  const created: unknown[] = [];
  const updated: unknown[] = [];
  const existingRows = new Map<string, { type: string; data: unknown }>([
    ["ana-excluded-prod-visitor-custom", { type: "analytics_excluded", data: { label: "Leo Safari" } }],
    ["ana-excluded-prod-visitor-revoked", { type: "analytics_exclusion_revoked", data: { label: "Revoked" } }],
  ]);
  const makeDb = () => ({
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      analyticsEvent: {
        findFirst: async ({ where }: { where: { id: { in: string[] }; type: string } }) => {
          for (const id of where.id.in) {
            const row = existingRows.get(id);
            if (row && row.type === where.type) return { id };
          }
          return null;
        },
        findUnique: async ({ where }: { where: { id: string } }) => existingRows.get(where.id) ?? null,
        create: async (args: { data: { id: string; type: string; data: unknown } }) => {
          created.push(args.data);
          existingRows.set(args.data.id, { type: args.data.type, data: args.data.data });
          return args.data;
        },
        update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          updated.push(args);
          return args;
        },
        updateMany: async () => ({ count: 5 }),
        findMany: async () => [],
      },
      orderEvent: { findMany: async () => [] },
    }),
  }) as unknown as Pick<PrismaClient, "$transaction">;

  // 1. Respects revocation during automatic sync
  const revokedSync = await ensureAdminBrowserInternal(
    makeDb(),
    req("v_id=visitor-revoked; s_id=session-1"),
    { respectRevocation: true },
  );
  assert.equal(revokedSync.skipped, true);
  assert.equal(revokedSync.events, 0);

  // 2. Preserves existing custom label without overwriting
  const customSync = await ensureAdminBrowserInternal(
    makeDb(),
    req("v_id=visitor-custom; s_id=session-2"),
    { respectRevocation: true },
  );
  assert.equal(customSync.skipped, false);
  assert.equal(customSync.events, 5);
  assert.equal(updated.length, 0);

  // 3. Creates marker and reclassifies history for a brand-new admin browser
  const freshLogin = await ensureAdminBrowserInternal(
    makeDb(),
    new Request("https://delpasqua.com/api/auth/login", {
      method: "POST",
      headers: { cookie: "v_id=visitor-new-iphone; s_id=session-3", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7)" },
    }),
  );
  assert.equal(freshLogin.skipped, false);
  assert.equal(freshLogin.events, 5);
  assert.equal(created.length, 1);
  assert.deepEqual((created[0] as { data: unknown }).data, { label: "Account admin · Mobile" });
});

test("excludeAdminLoginVisitors and excludeVisitorAndHistory reclassify commercial visitors cleanly", async () => {
  const createdMarkers: string[] = [];
  const db = {
    analyticsEvent: {
      findMany: async () => [{ visitorId: "admin-iphone-1" }, { visitorId: "admin-desktop-2" }],
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      analyticsEvent: {
        findUnique: async () => null,
        create: async (args: { data: { visitorId: string } }) => {
          createdMarkers.push(args.data.visitorId);
          return args.data;
        },
        updateMany: async () => ({ count: 10 }),
        findMany: async () => [],
      },
      orderEvent: { findMany: async () => [] },
    }),
  } as unknown as Pick<PrismaClient, "$transaction" | "analyticsEvent">;

  const batchResult = await excludeAdminLoginVisitors(db, req());
  assert.deepEqual(batchResult, { browsers: 2, events: 20, checkouts: 0 });
  assert.deepEqual(createdMarkers, ["admin-iphone-1", "admin-desktop-2"]);

  const singleResult = await excludeVisitorAndHistory(db, req(), "single-visitor-3", "Escluso");
  assert.deepEqual(singleResult, { events: 10, checkouts: 0 });
  assert.equal(createdMarkers.includes("single-visitor-3"), true);
});
