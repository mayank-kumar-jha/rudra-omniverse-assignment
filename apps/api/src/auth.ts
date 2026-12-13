import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions, Request } from "express";
import type { Config } from "./config.js";

const lifetime = 8 * 60 * 60 * 1000;
export const cookieName = "socialops_session";

function same(left: string, right: string) {
  return timingSafeEqual(createHash("sha256").update(left).digest(), createHash("sha256").update(right).digest());
}

export function createAuth(config: Config) {
  const options: CookieOptions = { httpOnly: true, sameSite: "lax", secure: config.COOKIE_SECURE, path: "/" };
  const signature = (value: string) => createHmac("sha256", config.AUTH_SECRET).update(value).digest("base64url");

  return {
    options,
    lifetime,
    matches(email: string, password: string) {
      const emailMatches = same(email.toLowerCase(), config.DEMO_EMAIL.toLowerCase());
      return same(password, config.DEMO_PASSWORD) && emailMatches;
    },
    sign(id: string) {
      const value = id + "." + (Date.now() + lifetime);
      return value + "." + signature(value);
    },
    verify(req: Request) {
      const raw = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(cookieName + "="));
      const [id, expiry, mac, extra] = raw?.slice(cookieName.length + 1).split(".") ?? [];
      if (!id || !expiry || !mac || extra || !/^\d+$/.test(expiry) || Number(expiry) < Date.now()) return null;
      return same(mac, signature(id + "." + expiry)) ? id : null;
    },
  };
}
