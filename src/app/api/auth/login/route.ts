import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  verifyPinWithUpgrade,
  hashPin,
  getUserInitials,
  getRoleBadge,
  isAdminRole,
  isSuperAdminRole,
} from '@/lib/auth';
import { attachSessionCookie, writeAuditLog } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, pinCode, storeId } = body;

    if (!userId) {
      return NextResponse.json({ error: 'Please select an operator profile' }, { status: 400 });
    }
    if (!pinCode || !String(pinCode).trim()) {
      return NextResponse.json({ error: 'Please enter your security PIN code' }, { status: 400 });
    }

    const user = await prisma.userAccount.findUnique({
      where: { id: userId },
    });

    if (!user || !user.isActive) {
      return NextResponse.json({ error: 'User account not found or inactive' }, { status: 404 });
    }

    // Server-side persistent lockout check
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const remainingSec = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000));
      return NextResponse.json(
        { error: `Account locked due to failed attempts. Try again in ${remainingSec}s.` },
        { status: 429 }
      );
    }

    // Verify PIN (strict: zero master bypass)
    const { valid, needsUpgrade } = verifyPinWithUpgrade(String(pinCode), user.pinCode);

    if (!valid) {
      const newAttempts = (user.failedAttempts || 0) + 1;
      const maxAllowed = isAdminRole(user.role) ? 3 : 5;
      let lockedUntil: Date | null = null;
      let errorMsg = `Invalid PIN code. Attempt ${newAttempts} of ${maxAllowed}.`;

      if (newAttempts >= maxAllowed) {
        lockedUntil = new Date(Date.now() + 60 * 1000);
        errorMsg = 'Too many failed attempts. Account locked server-side for 60s.';
      }

      await prisma.userAccount.update({
        where: { id: userId },
        data: {
          failedAttempts: newAttempts,
          lockedUntil,
        },
      });

      await writeAuditLog(prisma, {
        action: 'LOGIN_FAILED',
        userId: user.id,
        cashierName: user.fullName,
        storeId: storeId || user.storeId || 'STORE-MAIN',
        entityType: 'UserAccount',
        entityId: user.id,
        details: `Failed PIN attempt #${newAttempts}/${maxAllowed} for user ${user.fullName}`,
      });

      return NextResponse.json({ error: errorMsg, failedAttempts: newAttempts, maxAllowed }, { status: 401 });
    }

    // Reset lockout & auto-upgrade legacy plaintext/unpeppered PIN to peppered PBKDF2
    const updateData: { failedAttempts: number; lockedUntil: null; pinCode?: string } = {
      failedAttempts: 0,
      lockedUntil: null,
    };
    if (needsUpgrade) {
      try {
        updateData.pinCode = hashPin(String(pinCode));
      } catch (upgradeErr) {
        console.warn('[Auth] Failed to auto-upgrade PIN hash:', upgradeErr);
      }
    }

    await prisma.userAccount.update({
      where: { id: userId },
      data: updateData,
    });

    // Resolve active branch store (SUPER_ADMIN has global null userStoreId but still binds active terminal store context)
    const isSuper = isSuperAdminRole(user.role);
    const resolvedStoreId = isSuper ? storeId || 'STORE-MAIN' : user.storeId || storeId || 'STORE-MAIN';
    let store = await prisma.store.findUnique({
      where: { id: resolvedStoreId },
    });
    if (!store) {
      store = await prisma.store.findFirst({ where: { isActive: true } });
    }
    const activeStoreId = store?.id || resolvedStoreId;

    await writeAuditLog(prisma, {
      action: 'LOGIN_SUCCESS',
      userId: user.id,
      cashierName: user.fullName,
      storeId: isSuper ? null : activeStoreId,
      entityType: 'UserAccount',
      entityId: user.id,
      details: `Staff ${user.fullName} (${user.role}) unlocked station at ${store?.name || '02 Mall, Al Kheesa'}`,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        roleBadge: getRoleBadge(user.role),
        initials: getUserInitials(user.fullName),
        storeId: isSuper ? null : user.storeId,
        storeName: isSuper ? 'All Stores (Enterprise)' : store?.name || '02 Mall, Al Kheesa',
      },
      store: store
        ? {
            id: store.id,
            name: store.name,
            code: store.code,
            address: store.address,
            phone: store.phone,
            isActive: store.isActive,
          }
        : null,
    });

    attachSessionCookie(response, {
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      userStoreId: isSuper ? null : user.storeId,
      activeStoreId,
    });

    return response;
  } catch (error: unknown) {
    console.error('Error logging in:', error);
    const message = error instanceof Error ? error.message : 'Login failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
