export type PlatformType = 'windows' | 'mac' | 'linux' | 'android' | 'ios' | 'unknown';

export function getPlatform(): PlatformType {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  if (/mac/i.test(ua)) return 'mac';
  if (/win/i.test(ua)) return 'windows';
  if (/linux/i.test(ua)) return 'linux';
  return 'unknown';
}

export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(
    navigator.userAgent
  );
}

export function isWindows(): boolean {
  return getPlatform() === 'windows';
}

export function getAppTagline(): string {
  const p = getPlatform();
  if (p === 'android' || p === 'ios') return 'No-Bloat Authenticator for Mobile';
  if (p === 'mac') return 'No-Bloat Authenticator for Mac';
  if (p === 'linux') return 'No-Bloat Authenticator for Linux';
  return 'No-Bloat Authenticator for PC';
}

/**
 * Platform-adaptive label for "Remember me" session persistence
 */
export function getRememberLabel(): string {
  const p = getPlatform();
  switch (p) {
    case 'android':
    case 'ios':
      return 'Remember me on this Device';
    case 'mac':
      return 'Remember me on this Mac';
    case 'linux':
      return 'Remember me on this Computer';
    case 'windows':
    default:
      return 'Remember me on this PC';
  }
}

/**
 * Platform-adaptive Biometric / Quick Unlock button label
 */
export function getBiometricUnlockLabel(): string {
  if (isWindows()) return 'Unlock with Windows Hello';
  if (getPlatform() === 'android') return 'Unlock with Fingerprint / Biometrics';
  return 'Unlock with your master password';
}

/**
 * Platform-adaptive error message on biometric unlock failure
 */
export function getBiometricErrorMessage(): string {
  if (isWindows()) {
    return 'Windows Hello verification was cancelled or failed. Use your master password instead.';
  }
  if (getPlatform() === 'android') {
    return 'Biometric unlock was cancelled or failed. Use your master password instead.';
  }
  return 'Quick unlock is not available on this platform. Use your master password.';
}

/**
 * Platform-adaptive settings autostart text
 */
export function getAutostartInfo(): { title: string; description: string; supported: boolean } {
  const p = getPlatform();
  if (p === 'android' || p === 'ios') {
    return {
      title: 'Background Service',
      description: 'Keeps 2FA verification and OTP engine responsive in background.',
      supported: false, // mobile handles background via OS lifecycle
    };
  }
  if (p === 'mac') {
    return {
      title: 'Launch on macOS Login',
      description: 'Not implemented on this platform yet.',
      supported: false,
    };
  }
  if (p === 'linux') {
    return {
      title: 'Launch on System Startup',
      description: 'Not implemented on this platform yet.',
      supported: false,
    };
  }
  return {
    title: 'Launch on Windows Startup',
    description: 'Automatically starts RYZ Auth in background when you sign in to Windows.',
    supported: true,
  };
}

/**
 * Platform-adaptive protection status in Settings
 */
export function getProtectionStatus(): { title: string; description: string; available: boolean } {
  const p = getPlatform();
  switch (p) {
    case 'android':
      return {
        title: 'Encrypted Vault Protection',
        description: 'Active. Accounts are encrypted with XChaCha20-Poly1305. Native Keystore quick unlock is not enabled yet.',
        available: false,
      };
    case 'ios':
      return {
        title: 'Encrypted Vault Protection',
        description: 'Active. Accounts are encrypted with XChaCha20-Poly1305. Native Keychain quick unlock is not enabled yet.',
        available: false,
      };
    case 'mac':
      return {
        title: 'Encrypted Vault Protection',
        description: 'Active. Accounts are encrypted with XChaCha20-Poly1305. Native Keychain quick unlock is not enabled yet.',
        available: false,
      };
    case 'linux':
      return {
        title: 'Encrypted Vault Protection',
        description: 'Active. Accounts are encrypted with XChaCha20-Poly1305. Native Secret Service quick unlock is not enabled yet.',
        available: false,
      };
    case 'windows':
    default:
      return {
        title: 'Windows Hello + DPAPI Protection',
        description: 'Active. Quick unlock requires Windows Hello verification before the DPAPI-wrapped vault key is released.',
        available: true,
      };
  }
}
