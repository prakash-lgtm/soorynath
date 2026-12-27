import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  PRIVACY_CONSENT_STORAGE_KEY,
  OPEN_PRIVACY_PREFERENCES_EVENT,
  loadSavedConsent,
  saveConsentPreferences,
  openPrivacyPreferencesModal,
} from '../components/common/PrivacyConsentModal';
import { FOOTER_COLUMNS } from '../components/layout/SiteFooter';
import { POLICY_TOC } from '../pages/PrivacyPolicyPage';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

describe('SORYNTH Privacy Consent, Footer & Legal Navigation', () => {
  let dispatchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mockStorage = createMemoryStorage();
    dispatchSpy = vi.fn();

    class MockCustomEvent {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    }

    Object.defineProperty(globalThis, 'CustomEvent', {
      value: MockCustomEvent,
      configurable: true,
      writable: true,
    });

    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: mockStorage,
        dispatchEvent: dispatchSpy,
      },
      configurable: true,
      writable: true,
    });
  });

  it('returns null on first visit when no consent decision is saved', () => {
    expect(loadSavedConsent()).toBeNull();
  });

  it('Accept All enables all optional categories and keeps essential=true', () => {
    const saved = saveConsentPreferences({ uiPreferences: true, diagnostics: true });
    expect(saved.essential).toBe(true);
    expect(saved.uiPreferences).toBe(true);
    expect(saved.diagnostics).toBe(true);

    const loaded = loadSavedConsent();
    expect(loaded).not.toBeNull();
    expect(loaded?.essential).toBe(true);
    expect(loaded?.uiPreferences).toBe(true);
    expect(loaded?.diagnostics).toBe(true);
  });

  it('Reject Optional disables all optional categories while keeping essential=true', () => {
    saveConsentPreferences({ uiPreferences: false, diagnostics: false });
    const loaded = loadSavedConsent();
    expect(loaded?.essential).toBe(true);
    expect(loaded?.uiPreferences).toBe(false);
    expect(loaded?.diagnostics).toBe(false);
  });

  it('persists individual category preferences independently', () => {
    saveConsentPreferences({ uiPreferences: true, diagnostics: false });
    let loaded = loadSavedConsent();
    expect(loaded?.uiPreferences).toBe(true);
    expect(loaded?.diagnostics).toBe(false);

    saveConsentPreferences({ uiPreferences: false, diagnostics: true });
    loaded = loadSavedConsent();
    expect(loaded?.uiPreferences).toBe(false);
    expect(loaded?.diagnostics).toBe(true);
  });

  it('does not overwrite saved consent when user cancels without saving', () => {
    saveConsentPreferences({ uiPreferences: true, diagnostics: false });
    // Simulating Cancel: no saveConsentPreferences call is made
    const loaded = loadSavedConsent();
    expect(loaded?.uiPreferences).toBe(true);
    expect(loaded?.diagnostics).toBe(false);
  });

  it('dispatches reopen event when Privacy Preferences is triggered from footer', () => {
    openPrivacyPreferencesModal();
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const evt = dispatchSpy.mock.calls[0][0] as { type: string };
    expect(evt.type).toBe(OPEN_PRIVACY_PREFERENCES_EVENT);
  });

  it('handles malformed or incomplete localStorage data safely', () => {
    globalThis.window.localStorage.setItem(PRIVACY_CONSENT_STORAGE_KEY, '{invalid-json');
    expect(loadSavedConsent()).toBeNull();

    globalThis.window.localStorage.setItem(
      PRIVACY_CONSENT_STORAGE_KEY,
      JSON.stringify({ essential: true })
    );
    expect(loadSavedConsent()).toBeNull();
  });

  it('ensures footer columns are deduplicated and have valid non-placeholder destinations', () => {
    expect(FOOTER_COLUMNS).toHaveLength(3);
    const allLinks = FOOTER_COLUMNS.flatMap((c) => c.links);
    expect(allLinks.map((l) => l.label)).toEqual([
      'About SORYNTH',
      'Features',
      'Citizen App',
      'Staff Portal',
      'Privacy Policy',
      'Terms & Conditions',
      'Cookie Policy',
      'Accessibility',
      'Contact / Support',
    ]);

    for (const link of allLinks) {
      expect(link.to).not.toBe('#');
      expect(link.to).not.toContain('javascript:');
      expect(link.to.startsWith('/')).toBe(true);
    }

    const privacyLink = allLinks.find((l) => l.label === 'Privacy Policy');
    expect(privacyLink?.to).toBe('/privacy-policy');
  });

  it('ensures Privacy Policy Table of Contents covers all required legal sections', () => {
    const ids = POLICY_TOC.map((t) => t.id);
    expect(ids).toContain('information-collected');
    expect(ids).toContain('how-we-use');
    expect(ids).toContain('data-protection');
    expect(ids).toContain('data-retention');
    expect(ids).toContain('third-party');
    expect(ids).toContain('cookies');
    expect(ids).toContain('privacy-rights');
    expect(ids).toContain('contact');
  });
});
