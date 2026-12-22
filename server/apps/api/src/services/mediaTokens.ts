import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

/**
 * Short-lived tokens for <audio>/<video> players, which can't send an Authorization header.
 * A token names one document of one user and is only accepted by GET /api/v1/play/:token.
 * It is a JWT signed with MEDIA_URL_SECRET (its own key and audience, so it can't pass as an access token).
 */
export const MEDIA_TOKEN_TTL_SEC = 5 * 60;
const ISSUER = "mrag-api";
const AUDIENCE = "mrag-media";

function secret(): Uint8Array {
  const value = process.env.MEDIA_URL_SECRET?.trim();
  if (!value || value.length < 32) throw new Error("MEDIA_URL_SECRET must be set (at least 32 characters)");
  return new TextEncoder().encode(value);
}

const Claims = z.object({ sub: z.string().regex(/^[a-f\d]{24}$/i), doc: z.string().regex(/^[a-f\d]{24}$/i), exp: z.number() });

export async function signMediaToken(userId: string, documentId: string): Promise<{ token: string; expiresAt: Date }> {
  const expiresAt = new Date(Math.floor(Date.now() / 1000 + MEDIA_TOKEN_TTL_SEC) * 1000);
  const token = await new SignJWT({ doc: documentId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(secret());
  return { token, expiresAt };
}

/** The token's user and document, or null if it's invalid or expired. */
export async function verifyMediaToken(token: string): Promise<{ userId: string; documentId: string } | null> {
  try {
    const { payload } = await jwtVerify(token, secret(), { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    const claims = Claims.parse(payload);
    return { userId: claims.sub, documentId: claims.doc };
  } catch {
    return null;
  }
}
