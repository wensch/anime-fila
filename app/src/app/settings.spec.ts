import '@angular/compiler';
import { Injector } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { SettingsService } from './settings.service';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

function setup() {
  (globalThis as any).localStorage = new MemoryStorage();
  const injector = Injector.create({
    providers: [{ provide: SettingsService, useClass: SettingsService, deps: [] }],
  });
  return injector.get(SettingsService);
}

describe('dono do histórico guardado', () => {
  let settings: SettingsService;
  beforeEach(() => {
    settings = setup();
  });

  it('grava a conta que gerou o histórico e apaga junto com ele', () => {
    settings.setSession({ accessToken: 't', expiresAt: Date.now() + 1000, accountId: 'conta-1' });
    expect(settings.historyOwner()).toBeNull();
    settings.saveHistoryCache([]);
    expect(settings.historyOwner()).toBe('conta-1');
    settings.clearHistoryCache();
    expect(settings.historyOwner()).toBeNull();
  });

  it('sem sessão não inventa dono (o histórico guardado antes continua do mesmo dono)', () => {
    settings.setSession({ accessToken: 't', expiresAt: Date.now() + 1000, accountId: 'conta-1' });
    settings.saveHistoryCache([]);
    settings.setSession(null);
    settings.saveHistoryCache([]);
    expect(settings.historyOwner()).toBe('conta-1');
  });
});
