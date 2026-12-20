import crypto from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { AccessTokenClaimsSchema, type AccessTokenClaims } from "@mrag/shared";
import { authConfig } from "../config.js";

const ISSUER = "mrag-api";
const AUDIENCE = "mrag-web";

export async function signAccessToken(claims: AccessTokenClaims): Promise<string> {
  const { accessSecret, accessTtl } = authConfig();
  return new SignJWT({ role: claims.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(accessTtl)
    .sign(accessSecret);
}

/** Throws if the token is invalid or expired. */
export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, authConfig().accessSecret, {
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithms: ["HS256"],
  });
  return AccessTokenClaimsSchema.parse(payload);
}

/** Refresh tokens are opaque random strings, not JWTs. */
export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Only this keyed hash is stored, so a database leak doesn't expose usable tokens. */
export function hashRefreshToken(token: string): string {
  return crypto.createHmac("sha256", authConfig().refreshSecret).update(token).digest("hex");
}
