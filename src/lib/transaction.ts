import "server-only";
import { getDb, type Db } from "@/lib/db";

// Services use this to group repository calls atomically without touching
// Prisma directly. The callback receives a handle to pass to repositories.
export type TxHandle = Db;

export function transaction<T>(fn: (tx: TxHandle) => Promise<T>): Promise<T> {
  return getDb().$transaction((tx) => fn(tx));
}
