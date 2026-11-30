import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "crypto";
import type { Role } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createNotifications } from "@/lib/server/notifications";

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  passwordHash: string;
  isVerified?: boolean;
  isBanned?: boolean;
  warnings?: number;
  bio?: string;
  avatarUrl?: string;
  joinedAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isVerified: boolean;
  isBanned: boolean;
  warnings: number;
  bio: string;
  avatarUrl: string;
  joinedAt: string;
}

export function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isVerified: !!u.isVerified,
    isBanned: !!u.isBanned,
    warnings: u.warnings ?? 0,
    bio: u.bio ?? "",
    avatarUrl: u.avatarUrl ?? "",
    joinedAt: u.joinedAt,
  };
}

export function dataDir(): string {
  if (process.env.DATA_DIR) {
    return path.resolve(process.env.DATA_DIR);
  }
  if (
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.LAMBDA_TASK_ROOT ||
    process.env.NETLIFY
  ) {
    return path.join(os.tmpdir(), "sunlit-pages-data");
  }
  return path.join(process.cwd(), ".data");
}

const usersFile = () => path.join(dataDir(), "users.json");

/* ---------- password hashing (scrypt) ---------- */

function scrypt(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Used to burn the same CPU time when the email is unknown (avoids user-enumeration by timing).
let dummyHashPromise: Promise<string> | null = null;
export function dummyVerify(password: string): Promise<boolean> {
  dummyHashPromise ??= hashPassword("not-a-real-password");
  return dummyHashPromise.then((h) => verifyPassword(password, h)).then(() => false);
}

/* ---------- file-backed fallback store ---------- */

let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function readUsers(): Promise<StoredUser[]> {
  try {
    const raw = await fs.readFile(usersFile(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredUser[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function writeUsers(users: StoredUser[]): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${usersFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  await fs.rename(tmp, usersFile());
}

/* ---------- Supabase helpers ---------- */

interface SupabaseUserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  password_hash: string;
  is_verified: boolean;
  is_banned: boolean;
  warnings: number;
  bio?: string | null;
  avatar_url?: string | null;
  joined_at: string;
}

const USER_COLS =
  "id, name, email, role, password_hash, is_verified, is_banned, warnings, bio, avatar_url, joined_at";

function mapSupabaseUser(row: SupabaseUserRow): StoredUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
    isVerified: Boolean(row.is_verified),
    isBanned: Boolean(row.is_banned),
    warnings: Number(row.warnings ?? 0),
    bio: row.bio ?? "",
    avatarUrl: row.avatar_url ?? "",
    joinedAt: row.joined_at,
  };
}

/** Emails listed in ADMIN_EMAILS or ADMIN_EMAIL become admins. Never read from client input. */
export function adminEmails(): Set<string> {
  const combined = [process.env.ADMIN_EMAILS ?? "", process.env.ADMIN_EMAIL ?? ""].join(",");
  return new Set(
    combined
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  const normalized = email.toLowerCase().trim();
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select(USER_COLS)
      .eq("email", normalized)
      .maybeSingle();
    if (error) {
      console.error("[Supabase] findUserByEmail error:", error.message);
      throw new Error("Could not look up user.");
    }
    return data ? mapSupabaseUser(data as SupabaseUserRow) : null;
  }

  const users = await readUsers();
  return users.find((u) => u.email === normalized) ?? null;
}

export async function findUserById(id: string): Promise<StoredUser | null> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select(USER_COLS)
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("[Supabase] findUserById error:", error.message);
      throw new Error("Could not look up user.");
    }
    return data ? mapSupabaseUser(data as SupabaseUserRow) : null;
  }

  const users = await readUsers();
  return users.find((u) => u.id === id) ?? null;
}

export async function listUsers(): Promise<PublicUser[]> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select(USER_COLS)
      .order("joined_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listUsers error:", error.message);
      throw new Error("Could not list users.");
    }
    return ((data ?? []) as SupabaseUserRow[]).map((r) => toPublicUser(mapSupabaseUser(r)));
  }

  return (await readUsers()).map(toPublicUser);
}

export class DuplicateEmailError extends Error {
  constructor() {
    super("An account with this email already exists.");
  }
}

export async function createUser(input: { name: string; email: string; password: string }): Promise<StoredUser> {
  const email = input.email.toLowerCase().trim();
  const passwordHash = await hashPassword(input.password);
  const isAdmin = adminEmails().has(email);

  if (supabaseAdmin) {
    const existing = await findUserByEmail(email);
    if (existing) {
      throw new DuplicateEmailError();
    }

    const { data, error } = await supabaseAdmin
      .from("users")
      .insert({
        id: randomUUID(),
        name: input.name,
        email,
        role: isAdmin ? "admin" : "reader",
        password_hash: passwordHash,
        is_verified: isAdmin,
        is_banned: false,
        warnings: 0,
        joined_at: new Date().toISOString(),
      })
      .select(USER_COLS)
      .single();

    if (error || !data) {
      if (error?.code === "23505") throw new DuplicateEmailError();
      console.error("[Supabase] createUser insert error:", error?.message);
      throw new Error("Could not create the account.");
    }
    return mapSupabaseUser(data as SupabaseUserRow);
  }

  return serialize(async () => {
    const users = await readUsers();
    if (users.some((u) => u.email === email)) {
      throw new DuplicateEmailError();
    }
    const user: StoredUser = {
      id: randomUUID(),
      name: input.name,
      email,
      role: isAdmin ? "admin" : "reader",
      passwordHash,
      isVerified: isAdmin,
      joinedAt: new Date().toISOString(),
    };
    await writeUsers([...users, user]);
    return user;
  });
}

/** Ensure predetermined admin from ADMIN_EMAIL / ADMIN_PASSWORD exists in the store. */
export async function ensureEnvAdmin(): Promise<StoredUser | null> {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPass) return null;

  if (supabaseAdmin) {
    const existing = await findUserByEmail(adminEmail);
    if (existing) {
      if (existing.role !== "admin" || !existing.isVerified) {
        const { data } = await supabaseAdmin
          .from("users")
          .update({ role: "admin", is_verified: true })
          .eq("id", existing.id)
          .select(USER_COLS)
          .single();
        return data ? mapSupabaseUser(data as SupabaseUserRow) : existing;
      }
      return existing;
    }
    const passwordHash = await hashPassword(adminPass);
    const { data, error } = await supabaseAdmin
      .from("users")
      .insert({
        id: randomUUID(),
        name: process.env.ADMIN_NAME || "Head Curator",
        email: adminEmail,
        role: "admin",
        password_hash: passwordHash,
        is_verified: true,
        is_banned: false,
        warnings: 0,
        joined_at: new Date().toISOString(),
      })
      .select(USER_COLS)
      .single();
    if (error || !data) return null;
    return mapSupabaseUser(data as SupabaseUserRow);
  }

  return serialize(async () => {
    const users = await readUsers();
    const existing = users.find((u) => u.email === adminEmail);
    if (existing) {
      if (existing.role !== "admin") {
        existing.role = "admin";
        existing.isVerified = true;
        await writeUsers(users);
      }
      return existing;
    }
    const passwordHash = await hashPassword(adminPass);
    const adminUser: StoredUser = {
      id: randomUUID(),
      name: process.env.ADMIN_NAME || "Head Curator",
      email: adminEmail,
      role: "admin",
      passwordHash,
      isVerified: true,
      joinedAt: new Date().toISOString(),
    };
    await writeUsers([...users, adminUser]);
    return adminUser;
  });
}

export async function markUserVerified(email: string): Promise<StoredUser | null> {
  const normalized = email.toLowerCase().trim();
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ is_verified: true })
      .eq("email", normalized)
      .select(USER_COLS)
      .maybeSingle();
    if (error) {
      console.error("[Supabase] markUserVerified error:", error.message);
      return null;
    }
    return data ? mapSupabaseUser(data as SupabaseUserRow) : null;
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.email === normalized);
    if (idx < 0) return null;
    users[idx].isVerified = true;
    await writeUsers(users);
    return users[idx];
  });
}

export async function updateUserPassword(email: string, newPass: string): Promise<boolean> {
  const normalized = email.toLowerCase().trim();
  const passwordHash = await hashPassword(newPass);

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ password_hash: passwordHash })
      .eq("email", normalized)
      .select("id")
      .maybeSingle();
    if (error) {
      console.error("[Supabase] updateUserPassword error:", error.message);
      return false;
    }
    return Boolean(data);
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.email === normalized);
    if (idx < 0) return false;
    users[idx].passwordHash = passwordHash;
    await writeUsers(users);
    return true;
  });
}

export async function upsertAdmin(input: { name: string; email: string; password: string }): Promise<StoredUser> {
  const email = input.email.toLowerCase().trim();
  const passwordHash = await hashPassword(input.password);

  if (supabaseAdmin) {
    const existing = await findUserByEmail(email);
    if (existing) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .update({ role: "admin", password_hash: passwordHash, is_verified: true })
        .eq("id", existing.id)
        .select(USER_COLS)
        .single();
      if (error || !data) throw new Error("Could not update admin.");
      return mapSupabaseUser(data as SupabaseUserRow);
    }
    const { data, error } = await supabaseAdmin
      .from("users")
      .insert({
        id: randomUUID(),
        name: input.name,
        email,
        role: "admin",
        password_hash: passwordHash,
        is_verified: true,
        is_banned: false,
        warnings: 0,
        joined_at: new Date().toISOString(),
      })
      .select(USER_COLS)
      .single();
    if (error || !data) throw new Error("Could not create admin.");
    return mapSupabaseUser(data as SupabaseUserRow);
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.email === email);
    if (idx >= 0) {
      users[idx] = { ...users[idx], role: "admin", passwordHash };
      await writeUsers(users);
      return users[idx];
    }
    const user: StoredUser = {
      id: randomUUID(),
      name: input.name,
      email,
      role: "admin",
      passwordHash,
      joinedAt: new Date().toISOString(),
    };
    await writeUsers([...users, user]);
    return user;
  });
}

/** Promote users whose email is in ADMIN_EMAILS/ADMIN_EMAIL (idempotent). Never demotes. */
export async function syncEnvAdmin(user: StoredUser): Promise<StoredUser> {
  if (user.role === "admin" || !adminEmails().has(user.email)) return user;
  if (supabaseAdmin) {
    const { data } = await supabaseAdmin
      .from("users")
      .update({ role: "admin", is_verified: true })
      .eq("id", user.id)
      .select(USER_COLS)
      .maybeSingle();
    return data ? mapSupabaseUser(data as SupabaseUserRow) : user;
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.id === user.id);
    if (idx < 0) return user;
    users[idx] = { ...users[idx], role: "admin" };
    await writeUsers(users);
    return users[idx];
  });
}

export async function banUser(id: string, isBanned: boolean): Promise<StoredUser | null> {
  if (supabaseAdmin) {
    const existing = await findUserById(id);
    if (!existing) return null;
    if (existing.role === "admin") throw new Error("Cannot ban an administrator.");
    const patch: Record<string, unknown> = { is_banned: isBanned };
    if (!isBanned) patch.warnings = 0;

    const { data, error } = await supabaseAdmin
      .from("users")
      .update(patch)
      .eq("id", id)
      .select(USER_COLS)
      .single();
    if (error || !data) throw new Error("Could not update user.");
    return mapSupabaseUser(data as SupabaseUserRow);
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return null;
    if (users[idx].role === "admin") throw new Error("Cannot ban an administrator.");
    users[idx].isBanned = isBanned;
    if (!isBanned) {
      users[idx].warnings = 0;
    }
    await writeUsers(users);
    return users[idx];
  });
}

/**
 * Issues a formal warning to a user. Automatically bans the user on their 3rd warning
 * and dispatches a warning notification to their profile inbox.
 */
export async function warnUser(id: string): Promise<PublicUser | null> {
  let updated: PublicUser | null = null;

  if (supabaseAdmin) {
    const existing = await findUserById(id);
    if (!existing) return null;
    if (existing.role === "admin") throw new Error("Cannot warn an administrator.");

    const nextWarnings = (existing.warnings ?? 0) + 1;
    const { data, error } = await supabaseAdmin
      .from("users")
      .update({
        warnings: nextWarnings,
        is_banned: nextWarnings >= 3 ? true : existing.isBanned ?? false,
      })
      .eq("id", id)
      .select(USER_COLS)
      .single();
    if (error || !data) throw new Error("Could not warn user.");
    updated = toPublicUser(mapSupabaseUser(data as SupabaseUserRow));
  } else {
    updated = await serialize(async () => {
      const users = await readUsers();
      const idx = users.findIndex((u) => u.id === id);
      if (idx < 0) return null;
      if (users[idx].role === "admin") throw new Error("Cannot warn an administrator.");

      const nextWarnings = (users[idx].warnings ?? 0) + 1;
      users[idx].warnings = nextWarnings;
      if (nextWarnings >= 3) {
        users[idx].isBanned = true;
      }
      await writeUsers(users);
      return toPublicUser(users[idx]);
    });
  }

  if (updated) {
    const count = updated.warnings;
    await createNotifications([
      {
        userId: updated.id,
        type: "warning",
        title: updated.isBanned ? `Account Suspended (Warning ${count}/3)` : `Curator Warning (${count}/3)`,
        message: updated.isBanned
          ? "You have received 3 formal warnings from a curator and your account has been automatically banned from posting."
          : `You have received formal warning ${count} of 3 from a curator. Reaching 3 warnings results in an automatic ban.`,
        href: "/profile?tab=notifications",
      },
    ]).catch(() => {});
  }

  return updated;
}

export async function updateUserProfile(
  id: string,
  input: { name: string; bio: string; avatarUrl?: string }
): Promise<PublicUser | null> {
  const cleanName = input.name.trim();
  const cleanBio = input.bio.trim().slice(0, 400);
  const hasAvatar = input.avatarUrl !== undefined;
  const cleanAvatar = input.avatarUrl?.trim() ?? "";

  if (supabaseAdmin) {
    const patch: Record<string, string> = { name: cleanName, bio: cleanBio };
    if (hasAvatar) patch.avatar_url = cleanAvatar;
    const { data, error } = await supabaseAdmin
      .from("users")
      .update(patch)
      .eq("id", id)
      .select(USER_COLS)
      .maybeSingle();
    if (error || !data) return null;
    await Promise.all([
      supabaseAdmin.from("comments").update({ user_name: cleanName }).eq("user_id", id),
      supabaseAdmin.from("reviews").update({ user_name: cleanName }).eq("user_id", id),
    ]);
    return toPublicUser(mapSupabaseUser(data as SupabaseUserRow));
  }

  return serialize(async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return null;
    users[idx].name = cleanName;
    users[idx].bio = cleanBio;
    if (hasAvatar) users[idx].avatarUrl = cleanAvatar;
    await writeUsers(users);
    return toPublicUser(users[idx]);
  });
}

/** Batch lookup of user profile picture URLs by user ID. */
export async function getUserAvatarsByIds(userIds: string[]): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  if (supabaseAdmin) {
    const out: Record<string, string> = {};
    for (let i = 0; i < uniqueIds.length; i += 200) {
      const { data } = await supabaseAdmin
        .from("users")
        .select("id, avatar_url")
        .in("id", uniqueIds.slice(i, i + 200));
      for (const row of (data ?? []) as Array<{ id: string; avatar_url?: string | null }>) {
        if (row.avatar_url) out[row.id] = row.avatar_url;
      }
    }
    return out;
  }

  const users = await readUsers();
  const idSet = new Set(uniqueIds);
  const out: Record<string, string> = {};
  for (const u of users) {
    if (idSet.has(u.id) && u.avatarUrl) out[u.id] = u.avatarUrl;
  }
  return out;
}

export async function deleteUser(id: string): Promise<boolean> {
  if (supabaseAdmin) {
    const existing = await findUserById(id);
    if (!existing) return false;
    if (existing.role === "admin") throw new Error("Cannot delete an administrator account.");
    await supabaseAdmin.from("notifications").delete().eq("user_id", id);
    await supabaseAdmin.from("user_bookshelves").delete().eq("user_id", id);
    const { error } = await supabaseAdmin.from("users").delete().eq("id", id);
    if (error) throw new Error("Could not delete user.");
    return true;
  }

  return serialize(async () => {
    const users = await readUsers();
    const user = users.find((u) => u.id === id);
    if (!user) return false;
    if (user.role === "admin") throw new Error("Cannot delete an administrator account.");
    const filtered = users.filter((u) => u.id !== id);
    await writeUsers(filtered);
    return true;
  });
}
