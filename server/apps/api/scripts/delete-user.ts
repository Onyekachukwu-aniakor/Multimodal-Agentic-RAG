// Deletes one user with their refresh tokens, conversations (threads, checkpoints and images) and feedback:
//   pnpm --filter @mrag/api delete-user <email>
// Documents are not touched: delete them through the API first (that also removes chunks and blobs).
import "../src/loadEnv.js";
import { connectDb, disconnectDb, Feedback, RefreshToken, Thread, User } from "@mrag/core";
import { deleteThreadCheckpoints } from "../src/graph/checkpointer.js";
import { deleteBlobPrefix } from "../src/services/blobStore.js";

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
  const threads = await Thread.find({ userId: user._id }, { _id: 1 }).lean();
  for (const t of threads) await deleteThreadCheckpoints(t._id.toString());
  await Thread.deleteMany({ userId: user._id });
  const images = await deleteBlobPrefix(`users/${user._id.toString()}/threads/`);
  await Feedback.deleteMany({ userId: user._id });
  const { deletedCount } = await RefreshToken.deleteMany({ userId: user._id });
  await User.deleteOne({ _id: user._id });
  console.log(`Deleted ${email}, ${threads.length} conversation(s), ${images} conversation image(s) and ${deletedCount} refresh token(s)`);
}
await disconnectDb();
