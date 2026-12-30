"use client";

import { recoverQueuedWriteAction } from "@/lib/server/actions/entry-actions";
import { UnauthorizedError } from "@/lib/data/cloud/cloud-repositories";
import type { CreateEntryResult } from "@/lib/data/types";

export async function recoverQueuedWrite(input: {
  clientId: string;
  originalTrackerId: string;
  trackerId: string;
  amount: number;
  entryDate: string;
  note?: string;
}): Promise<CreateEntryResult> {
  try {
    const result = await recoverQueuedWriteAction(input);
    if (result.rejected) {
      const err = new Error(result.rejected.message) as Error & { code?: string };
      err.code = result.rejected.code;
      throw err;
    }
    return result;
  } catch (err) {
    const msg = (err as Error)?.message ?? "";
    if (/Not signed in|unauthorized/i.test(msg)) throw new UnauthorizedError(msg);
    throw err;
  }
}
