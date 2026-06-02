// Batches post view-count increments and flushes them to the DB every 30 s.
// This avoids one UPDATE per page-view under concurrent traffic.

import { prisma } from "../db";

const pending = new Map<number, number>(); // postId → accumulated count

export function bufferViewCount(postId: number): void {
  pending.set(postId, (pending.get(postId) ?? 0) + 1);
}

async function flush(): Promise<void> {
  if (pending.size === 0) return;
  const batch = [...pending.entries()];
  pending.clear();
  await Promise.all(
    batch.map(([id, count]) =>
      prisma.post
        .update({ where: { id }, data: { viewCount: { increment: count } } })
        .catch(() => {
          // Re-queue on failure so counts aren't silently lost.
          pending.set(id, (pending.get(id) ?? 0) + count);
        }),
    ),
  );
}

// Start the flush loop; .unref() lets the process exit cleanly during tests.
setInterval(() => void flush(), 30_000).unref();
