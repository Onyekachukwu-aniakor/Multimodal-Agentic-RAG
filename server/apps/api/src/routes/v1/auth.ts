import { Router, type Response } from "express";
import { RefreshToken, toPublicUser, User } from "@mrag/core";
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  type AuthResponse,
  type MeResponse,
  type PublicUser,
} from "@mrag/shared";
import { clearRefreshCookie, REFRESH_COOKIE, setRefreshCookie } from "../../auth/cookies.js";
import { requireAuth, requireTrustedOrigin } from "../../auth/middleware.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../../auth/passwords.js";
import { issueRefreshToken, revokeRefreshToken, rotateRefreshToken } from "../../auth/refreshTokens.js";
import { signAccessToken } from "../../auth/tokens.js";
import { AppError } from "../../http/errors.js";
import { limits } from "../../http/rateLimit.js";
import { withDb } from "../../http/withDb.js";

export const authRouter = Router();
authRouter.use(withDb);

const invalidCredentials = () => new AppError("UNAUTHORIZED", "Invalid email or password");

async function sendSession(res: Response, user: PublicUser, refreshToken: string, status = 200) {
  setRefreshCookie(res, refreshToken);
  const body: AuthResponse = {
    accessToken: await signAccessToken({ sub: user.id, role: user.role }),
    user,
  };
  res.status(status).json(body);
}

authRouter.post("/register", limits.register, async (req, res) => {
  const input = RegisterRequestSchema.parse(req.body);
  if (await User.exists({ email: input.email })) {
    throw new AppError("CONFLICT", "An account with this email already exists", {
      email: ["An account with this email already exists"],
    });
  }
  let created;
  try {
    created = await User.create({
      email: input.email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
    });
  } catch (err) {
    // Two registrations racing for the same email: the unique index decides.
    if ((err as { code?: number }).code === 11000) {
      throw new AppError("CONFLICT", "An account with this email already exists", {
        email: ["An account with this email already exists"],
      });
    }
    throw err;
  }
  const { token } = await issueRefreshToken(created._id);
  await sendSession(res, toPublicUser(created), token, 201);
});

authRouter.post("/login", limits.login, limits.loginFailures, async (req, res) => {
  const input = LoginRequestSchema.parse(req.body);
  const user = await User.findOne({ email: input.email }).select("+passwordHash");
  if (!user) {
    await burnPasswordCheck(input.password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(user.passwordHash, input.password))) throw invalidCredentials();

  const { token } = await issueRefreshToken(user._id);
  await sendSession(res, toPublicUser(user), token);
});

authRouter.post("/refresh", limits.session, requireTrustedOrigin, async (req, res) => {
  const presented: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof presented !== "string" || !presented) {
    throw new AppError("UNAUTHORIZED", "No active session");
  }
  try {
    const { userId, token } = await rotateRefreshToken(presented);
    const user = await User.findById(userId);
    if (!user) {
      await RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
      throw new AppError("UNAUTHORIZED", "No active session");
    }
    await sendSession(res, toPublicUser(user), token);
  } catch (err) {
    clearRefreshCookie(res);
    throw err;
  }
});

authRouter.post("/logout", limits.session, requireTrustedOrigin, async (req, res) => {
  const presented: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof presented === "string" && presented) await revokeRefreshToken(presented);
  clearRefreshCookie(res);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await User.findById(req.auth!.userId);
  if (!user) throw new AppError("UNAUTHORIZED", "Account no longer exists");
  const body: MeResponse = { user: toPublicUser(user) };
  res.json(body);
});
