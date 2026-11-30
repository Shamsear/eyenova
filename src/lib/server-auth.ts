import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isAdminRole, isSuperAdminRole, verifyPinWithUpgrade, hashPin } from '@/lib/auth';

export const SESSION_COOKIE_NAME = 'eyenova_session';
const SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours
const SESSION_SECRET =
  process.env.EYENOVA_SESSION_SECRET ||
  process.env.EYENOVA_PEPPER_KEY ||
  'EyeNova_Qatar_Session_HMAC_2026_Secret_#99';

export interface ServerSessionUser {
  userId: string;
  username: string;
  fullName: string;
  role: string;
  userStoreId: string | null;
  activeStoreId: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

function signPayload(encodedPayload: string): string {
  return base64UrlEncode(crypto.createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest());
}

/**
 * Creates a signed HMAC-SHA256 token stored inside an HttpOnly cookie.
 */
export function createSessionToken(
  user: Omit<ServerSessionUser, 'iat' | 'exp'>,
  ttlSeconds = SESSION_TTL_SEC
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: ServerSessionUser = {
    ...user,
    iat: now,
    exp: now + ttlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 signed session token and returns decoded claims.
 */
export function verifySessionToken(token?: string | null): ServerSessionUser | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, sig] = parts;
  const expectedSig = signPayload(encoded);

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded).toString('utf8')) as ServerSessionUser;
    if (!parsed || !parsed.userId || !parsed.role) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function attachSessionCookie(
  response: NextResponse,
  session: Omit<ServerSessionUser, 'iat' | 'exp'>
): NextResponse {
  const token = createSessionToken(session);
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SEC,
  });
  return response;
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}

/**
 * Reads and verifies the current authenticated operator session from the HttpOnly cookie
 * and confirms the operator account is still active in Postgres.
 */
export async function getServerSession(): Promise<ServerSessionUser | null> {
  try {
    const cookieStore = await cookies();
    const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const decoded = verifySessionToken(rawCookie);
    if (!decoded) return null;

    const user = await prisma.userAccount.findUnique({
      where: { id: decoded.userId },
      select: { id: true, username: true, fullName: true, role: true, storeId: true, isActive: true },
    });

    if (!user || !user.isActive) return null;

    return {
      ...decoded,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      userStoreId: user.role === 'SUPER_ADMIN' ? null : user.storeId,
    };
  } catch {
    return null;
  }
}

export type SessionGuardResult =
  | { session: ServerSessionUser; errorResponse: null }
  | { session: null; errorResponse: NextResponse };

export async function requireSession(): Promise<SessionGuardResult> {
  const session = await getServerSession();
  if (!session) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Authentication required. Please unlock the terminal with your PIN.', code: 'UNAUTHORIZED' },
        { status: 401 }
      ),
    };
  }
  return { session, errorResponse: null };
}

export async function requireAdmin(): Promise<SessionGuardResult> {
  const auth = await requireSession();
  if (auth.errorResponse) return auth;

  if (!isAdminRole(auth.session.role)) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Administrator privileges required for this action.', code: 'FORBIDDEN' },
        { status: 403 }
      ),
    };
  }
  return auth;
}

export async function requireSuperAdmin(): Promise<SessionGuardResult> {
  const auth = await requireSession();
  if (auth.errorResponse) return auth;

  if (!isSuperAdminRole(auth.session.role)) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Super Administrator privileges required for this action.', code: 'FORBIDDEN' },
        { status: 403 }
      ),
    };
  }
  return auth;
}

/**
 * Verifies a Manager / Admin PIN override (used when staff initiates Refunds or Stock Audit).
 * Matches POS StoresRepo/StockCountViewModel pattern without accepting bypass PINs.
 */
export async function verifyManagerPinOverride(
  pinCode: string
): Promise<{ ok: boolean; manager?: { id: string; fullName: string; role: string } }> {
  const cleanPin = (pinCode || '').trim();
  if (!cleanPin) return { ok: false };

  const admins = await prisma.userAccount.findMany({
    where: {
      isActive: true,
      role: { in: ['SUPER_ADMIN', 'STORE_ADMIN', 'ADMIN'] },
    },
    select: { id: true, fullName: true, role: true, pinCode: true },
  });

  for (const admin of admins) {
    const check = verifyPinWithUpgrade(cleanPin, admin.pinCode);
    if (check.valid) {
      if (check.needsUpgrade) {
        try {
          await prisma.userAccount.update({
            where: { id: admin.id },
            data: { pinCode: hashPin(cleanPin) },
          });
        } catch {
          // Non-fatal
        }
      }
      return { ok: true, manager: { id: admin.id, fullName: admin.fullName, role: admin.role } };
    }
  }

  return { ok: false };
}

type DbLike = PrismaClient | Prisma.TransactionClient;

/**
 * Writes an immutable row to AuditLog inside or outside a Prisma transaction.
 */
export async function writeAuditLog(
  db: DbLike,
  entry: {
    action: string;
    userId?: string | null;
    cashierName?: string | null;
    storeId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    details?: string | null;
  }
): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        id: `AUDIT-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        action: entry.action,
        userId: entry.userId ?? null,
        cashierName: entry.cashierName ?? 'System',
        storeId: entry.storeId ?? null,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        details: entry.details ?? null,
        timestamp: new Date(),
      },
    });
  } catch (err) {
    console.warn('[AuditLog] Failed to write audit entry:', err);
  }
}
