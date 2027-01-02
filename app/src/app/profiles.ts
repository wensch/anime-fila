/** Perfis da conta da Crunchyroll: cada um tem histórico e fila próprios. */
export interface Profile {
  id: string;
  name: string;
}

/** Lê a lista de perfis. null = formato inesperado. */
export function normalizeProfiles(
  body: unknown,
): { profiles: Profile[]; selected: string | null } | null {
  const list = (body as { profiles?: unknown } | null)?.profiles;
  if (!Array.isArray(list)) return null;
  const profiles: Profile[] = [];
  let selected: string | null = null;
  for (const p of list) {
    if (typeof p?.profile_id !== 'string' || !p.profile_id) continue;
    const name = [p.profile_name, p.username].find((n) => typeof n === 'string' && n.trim());
    profiles.push({ id: p.profile_id, name: name?.trim() ?? `Perfil ${profiles.length + 1}` });
    if (p.is_selected === true) selected = p.profile_id;
  }
  return profiles.length > 0 ? { profiles, selected } : null;
}

/** O cookie do site abre sempre num perfil só: para usar outro, é preciso trocar o token. */
export const mustSwitch = (
  token: { profile_id?: string },
  wanted: string | null,
): wanted is string => wanted !== null && token.profile_id !== wanted;

/** Pedido que troca o token recém-obtido pelo do perfil escolhido. */
export const switchForm = (refreshToken: string, profileId: string, deviceId: string): string =>
  new URLSearchParams({
    grant_type: 'refresh_token_profile_id',
    refresh_token: refreshToken,
    profile_id: profileId,
    scope: 'offline_access',
    device_id: deviceId,
    device_type: 'Chrome on Android',
  }).toString();
