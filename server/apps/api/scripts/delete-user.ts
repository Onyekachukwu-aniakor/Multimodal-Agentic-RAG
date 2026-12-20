// Deletes one user and all their refresh tokens: pnpm --filter @mrag/api delete-user <email>
import "../src/loadEnv.js";
import { connectDb, disconnectDb, RefreshToken, User } from "@mrag/core";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: delete-user <email>");
  process.exit(1);
}
await connectDb();
const user = await User.findOne({ email });
if (!user) {
  console.log(`No user ${email}`);
} else {
  const { deletedCount } = await RefreshToken.deleteMany({ userId: user._id });
  await User.deleteOne({ _id: user._id });
  console.log(`Deleted ${email} and ${deletedCount} refresh token(s)`);
}
await disconnectDb();
