import crypto from 'crypto';

const PEPPER = process.env.EYENOVA_PEPPER_KEY || 'EyeNova_Qatar_POS_2026_SecurePepper_#99';
const ITERATIONS = 100000;
const SALT_SIZE = 16;
const KEY_SIZE = 32;
const PREFIX = 'PBKDF2$';

/**
 * Hashes a plain numeric PIN using peppered PBKDF2-SHA256 matching the desktop POS.
 * Format: PBKDF2$100000$<salt_b64>$<hash_b64>
 */
export function hashPin(plainPin: string): string {
  const cleanPin = (plainPin || '').trim();
  if (!cleanPin) {
    throw new Error('PIN code is required');
  }
  const salt = crypto.randomBytes(SALT_SIZE);
  const pepperedBytes = Buffer.from(cleanPin + PEPPER, 'utf8');
  const hash = crypto.pbkdf2Sync(pepperedBytes, salt, ITERATIONS, KEY_SIZE, 'sha256');

  return `${PREFIX}${ITERATIONS}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/**
 * Verifies an entered PIN against stored database credentials without any hardcoded master bypass.
 * Matches desktop POS CredentialSecurity.VerifyPin behavior:
 * 1. Peppered PBKDF2-SHA256 (current standard)
 * 2. Unpeppered PBKDF2-SHA256 (flags needsUpgrade = true)
 * 3. Legacy plaintext PIN exact match (flags needsUpgrade = true)
 */
export function verifyPinWithUpgrade(
  inputPin: string,
  storedCredential?: string | null
): { valid: boolean; needsUpgrade: boolean } {
  if (!inputPin || !inputPin.trim() || !storedCredential || !storedCredential.trim()) {
    return { valid: false, needsUpgrade: false };
  }

  const cleanInput = inputPin.trim();
  const cleanStored = storedCredential.trim();

  if (cleanStored.toUpperCase().startsWith(PREFIX)) {
    try {
      const parts = cleanStored.split('$');
      if (parts.length !== 4) return { valid: false, needsUpgrade: false };

      const iter = parseInt(parts[1], 10);
      if (!Number.isFinite(iter) || iter <= 0) return { valid: false, needsUpgrade: false };

      const salt = Buffer.from(parts[2], 'base64');
      const expectedHash = Buffer.from(parts[3], 'base64');

      // 1. Standard peppered PBKDF2
      const pepperedBytes = Buffer.from(cleanInput + PEPPER, 'utf8');
      const actualHashPeppered = crypto.pbkdf2Sync(
        pepperedBytes,
        salt,
        iter,
        expectedHash.length,
        'sha256'
      );
      if (crypto.timingSafeEqual(actualHashPeppered, expectedHash)) {
        return { valid: true, needsUpgrade: false };
      }

      // 2. Unpeppered PBKDF2 legacy format (auto-upgrade to peppered)
      const unpepperedBytes = Buffer.from(cleanInput, 'utf8');
      const actualHashUnpeppered = crypto.pbkdf2Sync(
        unpepperedBytes,
        salt,
        iter,
        expectedHash.length,
        'sha256'
      );
      if (crypto.timingSafeEqual(actualHashUnpeppered, expectedHash)) {
        return { valid: true, needsUpgrade: true };
      }

      return { valid: false, needsUpgrade: false };
    } catch (err) {
      console.error('Error during PBKDF2 comparison:', err);
      return { valid: false, needsUpgrade: false };
    }
  }

  // 3. Exact plaintext legacy match (auto-upgrade to PBKDF2)
  const storedBuf = Buffer.from(cleanStored, 'utf8');
  const inputBuf = Buffer.from(cleanInput, 'utf8');
  if (storedBuf.length === inputBuf.length && crypto.timingSafeEqual(storedBuf, inputBuf)) {
    return { valid: true, needsUpgrade: true };
  }

  return { valid: false, needsUpgrade: false };
}

/**
 * Boolean convenience wrapper for PIN verification.
 */
export function verifyPin(inputPin: string, storedCredential?: string | null): boolean {
  return verifyPinWithUpgrade(inputPin, storedCredential).valid;
}

/**
 * Generate user initials from full name
 */
export function getUserInitials(fullName?: string | null): string {
  if (!fullName || !fullName.trim()) return 'OP';
  const parts = fullName.trim().split(/[\s\-_]+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/**
 * Get human readable role badge
 */
export function getRoleBadge(role?: string | null): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Super Admin';
    case 'STORE_ADMIN':
    case 'ADMIN':
      return 'Store Admin';
    case 'OPTOMETRIST':
      return 'Optometrist';
    case 'STAFF':
    default:
      return 'Staff / Cashier';
  }
}

export function isSuperAdminRole(role?: string | null): boolean {
  return role === 'SUPER_ADMIN';
}

export function isAdminRole(role?: string | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'STORE_ADMIN' || role === 'ADMIN';
}
