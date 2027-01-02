/**
 * Repositório de onde vêm as versões. Cada app tem a sua release fixa: um APK do outro não atualizaria
 * este, entraria como um segundo app.
 */
export const REPO = 'wensch/anime-fila';
export const OLD_APP_ID = 'dev.crunchysync.app';
export const releaseTag = (appId: string): string =>
  appId === OLD_APP_ID ? 'apk-latest' : 'crunchysync';
export const releaseApi = (tag: string): string =>
  `https://api.github.com/repos/${REPO}/releases/tags/${tag}`;
export const apkUrl = (tag: string): string =>
  `https://github.com/${REPO}/releases/download/${tag}/CrunchySync.apk`;

/** Lê "Build #12 do commit …" do texto da release. */
export function parseBuildNumber(body: unknown): number | null {
  const m = /Build\s*#(\d+)/i.exec(typeof body === 'string' ? body : '');
  return m ? Number(m[1]) : null;
}

/** Há versão nova? Build local (0) nunca pergunta. */
export function isNewer(remote: number | null, current: number): boolean {
  return current > 0 && remote !== null && remote > current;
}
