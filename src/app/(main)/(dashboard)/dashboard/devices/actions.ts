"use server";

import { revalidatePath } from "next/cache";
import * as devices from "@/modules/devices/service";
import type { PairingCode } from "@/modules/devices/service";
import type { Principal } from "@/lib/tenancy";
import { runAction, type ActionState } from "../_lib/action";

export type PairingState = ActionState & { pairing?: { code: string; expiresAt: string } };

const PATH = "/dashboard/devices";

async function withCode(fn: (principal: Principal) => Promise<PairingCode>, ok: string): Promise<PairingState> {
  let pairing: PairingCode | undefined;
  const result = await runAction(async (p) => {
    pairing = await fn(p);
  }, ok);
  revalidatePath(PATH);
  return pairing && result.status === "ok"
    ? { ...result, pairing: { code: pairing.code, expiresAt: pairing.expiresAt.toISOString() } }
    : result;
}

export async function createDeviceAction(_: PairingState, form: FormData): Promise<PairingState> {
  return withCode(
    (p) =>
      devices.createDevice(p, {
        name: form.get("name"),
        locationId: form.get("locationId"),
        surveyId: form.get("surveyId"),
      }),
    "Device added",
  );
}

export async function newPairingCodeAction(_: PairingState, form: FormData): Promise<PairingState> {
  return withCode((p) => devices.newPairingCode(p, { deviceId: form.get("deviceId") }), "New code ready");
}

export async function revokeDeviceAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => devices.revokeDevice(p, { deviceId: form.get("deviceId") }), "Revoked");
  revalidatePath(PATH);
  return result;
}
