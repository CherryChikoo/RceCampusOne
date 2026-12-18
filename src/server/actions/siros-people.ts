"use server";

/**
 * Siros Venture labour: the coolies and contractors registered at the gate.
 *
 * - Registered once, with a photo: coolie = name, gender, photo; contractor =
 *   name, phone (optional), photo.
 * - Each person gets a number, given automatically: the next one after the
 *   highest so far, shared by coolies and contractors, so a number always
 *   means one person. Next time they come, the guard types the name or number.
 * - Stored as small register records (no extra tables). The number is also in
 *   the record's unique token, so two guards registering at the same moment
 *   can never get the same number (the second one simply takes the next).
 *
 * Free plan: the list is one small read (cached in the browser for 30 s and
 * refreshed by a live ping when someone registers); registering is one write.
 */

import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { notifyLive } from "@/lib/realtime/notify";
import { istDateString, istDateToInstant } from "@/lib/time/ist";
import { createSignedPhotoUrl, isSafeStoragePath } from "@/lib/storage/storage-admin";
import { sirosInside } from "@/lib/registers/siros-inside";
import type { CoolieList } from "@/lib/registers/definitions";

const PEOPLE_KEY = "SIROS_PERSON";
const LIVE_TOPIC = "reg:SIROS_PERSON";
const PHONE_RE = /^\+?[0-9]{10,15}$/;
const PHOTO_RE = /^registers\/[A-Za-z0-9_\-./]+$/;

export type SirosPerson = {
  /** English spelling (names read from the paper register), for search */
  nameEnglish?: string | null;
  id: string;
  no: number;
  kind: "COOLIE" | "CONTRACTOR";
  name: string;
  gender: string | null;
  phone: string | null;
  /** The one shared coolie list (also every contractor) */
  list: CoolieList;
  /** Marked "Not working" (doesn't want to work now): can't be put on a new entry until marked working again */
  notWorking?: boolean;
};

/** Who marked the person Not working, when, and why (optional) */
export type NotWorkingMark = { at: string; by: string; reason?: string };

type PersonData = { no?: number; kind?: string; name?: string; gender?: string | null; phone?: string | null; photoUrl?: string; list?: string; mergedInto?: number; notWorking?: NotWorkingMark | null };

/** One shared list for both coolie books; the number is also in the record's unique token */
const TOKEN_PREFIX = "siros-person-";

function toPerson(r: { id: string; data: unknown }): SirosPerson | null {
  const d = (r.data ?? {}) as PersonData;
  if (typeof d.no !== "number" || !d.name || (d.kind !== "COOLIE" && d.kind !== "CONTRACTOR")) return null;
  // Old separate College-list rows not yet moved (or merged into someone) are not part of the shared list
  if (d.list === "COLLEGE" || d.mergedInto !== undefined) return null;
  return { id: r.id, no: d.no, kind: d.kind, name: d.name, nameEnglish: (d as { nameEnglish?: string }).nameEnglish ?? null, gender: d.gender ?? null, phone: d.phone ?? null, list: "SIROS", ...(d.notWorking ? { notWorking: true } : {}) };
}

/** Everyone registered (coolies and contractors), by number. */
export async function listSirosPeople() {
  await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  const rows = await prisma.registerEntry.findMany({
    where: { register: PEOPLE_KEY, kind: "ORIGINAL" },
    orderBy: { createdAt: "asc" },
    take: 8000,
    select: { id: true, data: true },
  });
  const people = rows.map(toPerson).filter((p): p is SirosPerson => !!p).sort((a, b) => a.no - b.no);
  return { success: true, people };
}

/** Who is inside now (on Siros entries not yet marked Out): small, refreshed after each save / Out. */
export async function getSirosInside() {
  await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  return { success: true, inside: await sirosInside() };
}

/** Register a new coolie or contractor (with a photo); returns them with their new number in their list. */
export async function addSirosPerson(input: { kind: string; name: string; gender?: string; phone?: string; photoUrl: string; list?: string }) {
  const user = await requireRole("SECURITY", "ADMIN");
  const kind = input?.kind === "CONTRACTOR" ? "CONTRACTOR" : input?.kind === "COOLIE" ? "COOLIE" : null;
  if (!kind) return { error: "Choose coolie or contractor" };
  const list: CoolieList = "SIROS";
  const name = typeof input?.name === "string" ? input.name.trim().replace(/\s+/g, " ").slice(0, 100) : "";
  if (name.length < 2) return { error: "Enter the name" };
  const photoUrl = typeof input?.photoUrl === "string" ? input.photoUrl.trim() : "";
  if (!photoUrl || !PHOTO_RE.test(photoUrl) || photoUrl.includes("..") || !isSafeStoragePath(photoUrl)) {
    return { error: "Take the photo first" };
  }
  let gender: string | null = null;
  let phone: string | null = null;
  if (kind === "COOLIE") {
    gender = input?.gender === "Male" || input?.gender === "Female" ? input.gender : null;
    if (!gender) return { error: "Choose the gender" };
  } else {
    const p = typeof input?.phone === "string" ? input.phone.replace(/[\s-]/g, "") : "";
    if (p && !PHONE_RE.test(p)) return { error: "Enter a valid phone number (10–15 digits)" };
    phone = p || null;
  }

  // The newest person has the highest number (numbers only ever go up)
  for (let attempt = 0; attempt < 5; attempt++) {
    // Highest number in the shared list (moved people keep their old creation time, so not "newest row")
    const all = await prisma.registerEntry.findMany({
      where: { register: PEOPLE_KEY, kind: "ORIGINAL", clientToken: { startsWith: TOKEN_PREFIX } },
      select: { data: true },
    });
    const top = all.reduce((m, x) => Math.max(m, Number((x.data as PersonData | null)?.no) || 0), 0);
    const no = top + 1 + attempt;
    try {
      const row = await prisma.registerEntry.create({
        data: {
          register: PEOPLE_KEY,
          kind: "ORIGINAL",
          entryDate: istDateToInstant(istDateString()),
          data: { no, kind, name, gender, phone, photoUrl, list },
          searchText: `${no} ${name}`.toLowerCase(),
          // The number is unique: a second person can never get it
          clientToken: `${TOKEN_PREFIX}${no}`,
          recordedById: user.profileId,
          recordedByName: user.name,
          recordedByRole: user.role,
        },
        select: { id: true },
      });
      notifyLive(LIVE_TOPIC);
      return { success: true, person: { id: row.id, no, kind, name, gender, phone, list } satisfies SirosPerson };
    } catch (err: any) {
      if (err?.code === "P2002") continue; // someone took this number a moment ago: the next one
      console.error("[addSirosPerson] failed:", err?.message);
      return { error: "Could not save. Please try again." };
    }
  }
  return { error: "Could not save. Please try again." };
}

/** Change a coolie's / contractor's name, gender / phone or photo. Number, kind and list never change. */
export async function updateSirosPerson(input: { no: number; list?: string; name?: string; gender?: string; phone?: string; photoUrl?: string }) {
  const user = await requireRole("SECURITY", "ADMIN");
  const n = Math.floor(Number(input?.no));
  if (!Number.isFinite(n) || n < 1) return { error: "Not found" };
  const row = await prisma.registerEntry.findUnique({
    where: { clientToken: `${TOKEN_PREFIX}${n}` },
    select: { id: true, register: true, data: true },
  });
  if (!row || row.register !== PEOPLE_KEY) return { error: "Not found" };
  const old = (row.data ?? {}) as PersonData & { previousPhotos?: string[] };
  const kind = old.kind === "CONTRACTOR" ? "CONTRACTOR" : "COOLIE";

  let name = old.name ?? "";
  if (input.name !== undefined) {
    name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ").slice(0, 100) : "";
    if (name.length < 2) return { error: "Enter the name" };
  }
  let gender = old.gender ?? null;
  let phone = old.phone ?? null;
  if (kind === "COOLIE") {
    if (input.gender !== undefined) {
      if (input.gender !== "Male" && input.gender !== "Female") return { error: "Choose the gender" };
      gender = input.gender;
    }
  } else if (input.phone !== undefined) {
    const p = typeof input.phone === "string" ? input.phone.replace(/[\s-]/g, "") : "";
    if (p && !PHONE_RE.test(p)) return { error: "Enter a valid phone number (10–15 digits)" };
    phone = p || null;
  }
  let photoUrl = old.photoUrl ?? "";
  let previousPhotos = Array.isArray(old.previousPhotos) ? old.previousPhotos : [];
  if (input.photoUrl !== undefined && input.photoUrl !== photoUrl) {
    const p = typeof input.photoUrl === "string" ? input.photoUrl.trim() : "";
    if (!p || !PHOTO_RE.test(p) || p.includes("..") || !isSafeStoragePath(p)) return { error: "Take the photo first" };
    if (photoUrl) previousPhotos = [photoUrl, ...previousPhotos].slice(0, 5);
    photoUrl = p;
  }
  if (name === (old.name ?? "") && gender === (old.gender ?? null) && phone === (old.phone ?? null) && photoUrl === (old.photoUrl ?? "")) {
    return { success: true, unchanged: true };
  }
  try {
    await prisma.registerEntry.update({
      where: { id: row.id },
      data: {
        data: {
          ...old,
          name,
          gender,
          phone,
          photoUrl,
          previousPhotos,
          editedBy: user.name,
          editedAt: new Date().toISOString(),
        },
        searchText: `${n} ${name}`.toLowerCase(),
      },
    });
  } catch (err: any) {
    console.error("[updateSirosPerson] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
  notifyLive(LIVE_TOPIC);
  return { success: true };
}

/** One coolie / contractor by number: photo, details, who registered them and when, and whether inside now. */
export async function getSirosPersonDetails(no: number, _list?: string) {
  await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  const n = Math.floor(Number(no));
  if (!Number.isFinite(n) || n < 1) return { error: "Not found" };
  const row = await prisma.registerEntry.findUnique({
    where: { clientToken: `${TOKEN_PREFIX}${n}` },
    select: { register: true, data: true, createdAt: true, recordedByName: true },
  });
  if (!row || row.register !== PEOPLE_KEY) return { error: "Not found" };
  const d = (row.data ?? {}) as PersonData;
  // The photo link only ("inside now" comes from the list the phone already has)
  const photo = d.photoUrl ? await createSignedPhotoUrl(d.photoUrl) : null;
  const kind = d.kind === "CONTRACTOR" ? "CONTRACTOR" : "COOLIE";
  const name = d.name ?? "";
  return {
    success: true,
    person: {
      no: n,
      kind,
      name,
      list: "SIROS",
      gender: d.gender ?? null,
      phone: d.phone ?? null,
      photo,
      registeredAt: row.createdAt.toISOString(),
      registeredBy: row.recordedByName ?? "",
      notWorking: d.notWorking ?? null,
    },
  };
}

/**
 * Mark a coolie / contractor Not working (doesn't want to work now; optional reason) or working again.
 * Not working: they can't be put on a new entry (the save checks it too) until marked working again.
 * Free plan: one small write and a live ping.
 */
export async function setSirosPersonWorking(input: { no: number; working: boolean; reason?: string }) {
  const user = await requireRole("SECURITY", "ADMIN");
  const n = Math.floor(Number(input?.no));
  if (!Number.isFinite(n) || n < 1) return { error: "Not found" };
  const row = await prisma.registerEntry.findUnique({
    where: { clientToken: `${TOKEN_PREFIX}${n}` },
    select: { id: true, register: true, data: true },
  });
  if (!row || row.register !== PEOPLE_KEY) return { error: "Not found" };
  const old = (row.data ?? {}) as PersonData & Record<string, unknown>;
  const working = !!input?.working;
  if (working === !old.notWorking) return { success: true, unchanged: true };
  const reason = typeof input?.reason === "string" ? input.reason.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const mark: NotWorkingMark | null = working ? null : { at: new Date().toISOString(), by: user.name, ...(reason ? { reason } : {}) };
  try {
    await prisma.registerEntry.update({
      where: { id: row.id },
      data: { data: { ...old, notWorking: mark, workingChangedBy: user.name, workingChangedAt: new Date().toISOString() } },
    });
  } catch (err: any) {
    console.error("[setSirosPersonWorking] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
  notifyLive(LIVE_TOPIC);
  return { success: true };
}
