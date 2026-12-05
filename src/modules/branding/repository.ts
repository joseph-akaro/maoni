import { getDb, type Db } from "@/lib/db";
import type { SavedBranding } from "./resolve";

export function findForOrganization(organizationId: string, db: Db = getDb()): Promise<SavedBranding | null> {
  return db.branding.findUnique({
    where: { organizationId },
    select: { displayName: true, primaryColor: true, logoKey: true, thankYouText: true, disabledByOperator: true },
  });
}
