import "server-only";
import { getDb, type Db } from "@/lib/db";

// Services use this to group repository calls atomically without touching
// Prisma directly. The callback receives a handle to pass to repositories.
export type TxHandle = Db;

// Prisma's default 5 s limit is too tight when Neon's compute wakes from
// scale-to-zero. Keep transactions to a handful of queries regardless.
const OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

export function transaction<T>(fn: (tx: TxHandle) => Promise<T>): Promise<T> {
  return getDb().$transaction((tx) => fn(tx), OPTIONS);
}
