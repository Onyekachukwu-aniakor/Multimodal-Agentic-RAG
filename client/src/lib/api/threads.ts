import { ThreadDetailResponseSchema, ThreadListResponseSchema, type ThreadDetailResponse, type ThreadDto } from "@mrag/shared";
import { api } from "../http/axios";

export async function listThreads(signal?: AbortSignal): Promise<ThreadDto[]> {
  return ThreadListResponseSchema.parse((await api.get("/threads", { signal })).data).threads;
}

export async function getThread(id: string, signal?: AbortSignal): Promise<ThreadDetailResponse> {
  return ThreadDetailResponseSchema.parse((await api.get(`/threads/${id}`, { signal })).data);
}

export async function deleteThread(id: string): Promise<void> {
  await api.delete(`/threads/${id}`);
}
