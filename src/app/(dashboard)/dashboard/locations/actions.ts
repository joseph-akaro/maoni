"use server";

import { revalidatePath } from "next/cache";
import * as locations from "@/modules/locations/service";
import { runAction, type ActionState } from "../_lib/action";

const PATH = "/dashboard/locations";

export async function createLocationAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => locations.createLocation(p, { name: form.get("name") }), "Location added");
  revalidatePath(PATH);
  return result;
}

export async function renameLocationAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction(
    (p) => locations.renameLocation(p, { locationId: form.get("locationId"), name: form.get("name") }),
    "Renamed",
  );
  revalidatePath(PATH);
  return result;
}

export async function deleteLocationAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => locations.deleteLocation(p, { locationId: form.get("locationId") }), "Deleted");
  revalidatePath(PATH);
  return result;
}

export async function setMemberLocationsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction(
    (p) =>
      locations.setMemberLocations(p, {
        clerkUserId: form.get("clerkUserId"),
        locationIds: form.getAll("locationIds"),
      }),
    "Access saved",
  );
  revalidatePath(PATH);
  return result;
}
