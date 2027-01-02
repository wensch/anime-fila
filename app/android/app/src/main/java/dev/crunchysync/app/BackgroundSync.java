package dev.crunchysync.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Atualiza a fila dos widgets sem o app aberto. Abre um WebView escondido com o site da
 * Crunchyroll (a sessão e o cookie do Cloudflare são os mesmos do app), injeta o arquivo
 * assets/bg-sync.js (o mesmo código TypeScript do app: histórico, próximo episódio, fila) e
 * recebe a lista pronta, que vira o conteúdo dos widgets.
 */
final class BackgroundSync {
    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    /** Só repete uma atualização automática depois disso (a manual ignora). */
    private static final long MIN_INTERVAL_MS = 10 * 60_000L;

    private final Context ctx;
    private final boolean force;
    private final long timeoutMs;
    private final Runnable onFinish;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable timeout;

    private WebView web;
    private String cfgJson;
    private String home;
    /**
     * Código desta execução: só o nosso script o conhece. A ponte JavaScript fica visível para
     * qualquer script da página (inclusive de terceiros), então só aceita chamadas com este código.
     */
    private final String nonce = UUID.randomUUID().toString();
    private volatile boolean done = false;
    private volatile boolean started = false;
    private boolean showedBusy = false;
    private boolean attempted = false;
    /** Falhas de rede seguidas: a internet pode demorar um instante para voltar com a tela apagada. */
    private static final int MAX_LOADS = 3;
    private static final long RELOAD_MS = 3_000L;
    private int loads = 0;
    /** A página que abriu é a de erro do navegador, não a Crunchyroll. */
    private boolean loadFailed = false;

    private BackgroundSync(Context ctx, boolean force, long timeoutMs, Runnable onFinish) {
        this.ctx = ctx.getApplicationContext();
        this.force = force;
        this.timeoutMs = timeoutMs;
        this.onFinish = onFinish;
        this.timeout = () -> failNow(started ? "a busca demorou demais" : "página da Crunchyroll não abriu (verificação?)");
    }

    /**
     * Inicia uma atualização (em qualquer thread). `force` ignora o intervalo mínimo.
     * `onFinish` roda no fim, mesmo quando nada foi feito.
     */
    static void start(Context ctx, boolean force, long timeoutMs, Runnable onFinish) {
        final BackgroundSync job = new BackgroundSync(ctx, force, timeoutMs, onFinish);
        new Handler(Looper.getMainLooper()).post(job::begin);
    }

    private void begin() {
        if (!RUNNING.compareAndSet(false, true)) {
            onFinish.run(); // já há uma em andamento
            return;
        }
        cfgJson = SyncStore.configOrDefault(ctx);
        long now = System.currentTimeMillis();
        if (cfgJson == null) {
            failNow("sem configuração");
            return;
        }
        // Automática: só se há o que atualizar e faz mais de 10 min da última. Manual: sempre.
        if (!force && (!SyncStore.isActive(ctx) || now - SyncStore.lastOk(ctx) < MIN_INTERVAL_MS)) {
            finish(false);
            return;
        }
        attempted = true;
        SyncStore.setAttempt(ctx, now);
        try {
            JSONObject cfg = new JSONObject(cfgJson);
            String base = cfg.optString("baseUrl", "https://www.crunchyroll.com");
            // java.net.URI (não android.net.Uri): analisa o host do jeito estrito e deixa ver o userinfo.
            java.net.URI uri = new java.net.URI(base);
            String host = uri.getHost();
            if (!"https".equals(uri.getScheme()) || uri.getUserInfo() != null || host == null
                    || !(host.equals("crunchyroll.com") || host.endsWith(".crunchyroll.com"))) {
                failNow("endereço da API inválido");
                return;
            }
            if (force) {
                showedBusy = true;
                BaseContinueProvider.setBusy(ctx);
            }
            main.postDelayed(timeout, timeoutMs);
            web = new WebView(ctx);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            CookieManager.getInstance().setAcceptCookie(true);
            web.addJavascriptInterface(new Bridge(), "CSNative");
            web.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    checkReady();
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) retryLoad();
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    String h = request.getUrl().getHost();
                    return !(h != null && (h.equals("crunchyroll.com") || h.endsWith(".crunchyroll.com")));
                }
            });
            home = base + "/";
            load();
        } catch (Throwable t) {
            failNow("webview: " + t.getClass().getSimpleName());
        }
    }

    private void load() {
        if (done || web == null) return;
        loads++;
        loadFailed = false;
        web.loadUrl(home);
    }

    private void retryLoad() {
        if (done || started || loadFailed) return;
        loadFailed = true;
        if (loads < MAX_LOADS) main.postDelayed(this::load, RELOAD_MS);
        else failNow(Battery.blocks(ctx) ? "economia de bateria" : "sem internet");
    }

    /** Pronto quando a página carregou e não é a tela de verificação do Cloudflare. */
    private void checkReady() {
        if (done || started || loadFailed || web == null) return;
        web.evaluateJavascript("document.title", value -> {
            if (done || started || loadFailed) return;
            String title = value == null ? "" : value.toLowerCase();
            if (title.contains("just a moment") || title.contains("um momento")) {
                main.postDelayed(this::checkReady, 1500);
                return;
            }
            started = true;
            inject();
        });
    }

    private void inject() {
        try {
            JSONObject cfg = new JSONObject(cfgJson);
            cfg.put("next", new JSONObject(SyncStore.next(ctx)));
            cfg.put("radar", RadarClient.connected(ctx));
            // Dá folga para o tempo limite: o JS para de iniciar buscas antes dele.
            cfg.put("budgetMs", Math.max(8_000L, Math.min(45_000L, timeoutMs - 25_000L)));
            String js = readAsset("bg-sync.js")
                    + "\n;CSBG.run(" + cfg + ").then(function(r){CSNative.done(" + JSONObject.quote(nonce)
                    + ",JSON.stringify(r));},function(e){CSNative.fail(" + JSONObject.quote(nonce)
                    + ",String(e&&e.message?e.message:e));});";
            web.evaluateJavascript(js, null);
        } catch (Exception e) {
            failNow("script: " + shorten(e.getMessage()));
        }
    }

    private String readAsset(String name) throws Exception {
        try (InputStream in = ctx.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }

    private static String shorten(String s) {
        if (s == null) return "erro";
        return s.length() <= 48 ? s : s.substring(0, 48);
    }

    /** Registra o motivo da falha (aparece no widget e no Diagnóstico) e encerra. Thread principal. */
    private void failNow(String reason) {
        if (done) return;
        SyncStore.setError(ctx, reason);
        finish(false);
    }

    /** Sempre na thread principal. */
    private void finish(boolean ok) {
        if (done) return;
        done = true;
        main.removeCallbacks(timeout);
        try {
            if (web != null) {
                web.stopLoading();
                web.destroy();
                web = null;
            }
        } catch (Throwable ignored) {
            // WebView já liberado
        }
        if (attempted) BaseContinueProvider.renderAll(ctx); // tira o "Atualizando…" e mostra o resultado
        RUNNING.set(false);
        onFinish.run();
    }

    /** O perfil foi trocado no app durante a busca: o resultado é de outra pessoa. */
    private boolean profileChanged() throws Exception {
        String now = SyncStore.config(ctx);
        if (now == null) return false;
        return !new JSONObject(now).optString("profileId", "")
                .equals(new JSONObject(cfgJson).optString("profileId", ""));
    }

    private void applyResult(String json) {
        try {
            if (profileChanged()) {
                main.post(() -> failNow("o perfil mudou"));
                return;
            }
            JSONObject r = new JSONObject(json);
            JSONArray items = r.getJSONArray("items");
            SyncStore.saveNext(ctx, r.getJSONObject("next").toString());
            String acc = r.optString("accountId", "");
            if (!acc.isEmpty() && cfgJson != null) {
                JSONObject cfg = new JSONObject(cfgJson);
                cfg.put("accountId", acc);
                SyncStore.saveConfig(ctx, cfg.toString());
            }
            SyncStore.setLastOk(ctx, System.currentTimeMillis());
            SyncStore.setStatus(ctx, "ok");
            SyncStore.setError(ctx, "");
            SyncStore.setSource(ctx, r.optString("source", ""));
            HomeWidgetPlugin.apply(ctx, items); // baixa as miniaturas, guarda e redesenha os widgets
            // Por último, com os widgets já prontos: o Radar fora do ar não atrapalha nada aqui.
            main.removeCallbacks(timeout); // a busca já terminou: a demora do Radar não é falha dela
            RadarClient.send(ctx, r.optString("radar", ""), false);
            main.post(() -> finish(true));
        } catch (Exception e) {
            final String reason = "salvar: " + shorten(e.getMessage());
            main.post(() -> failNow(reason));
        }
    }

    private void applyFailure(String message) {
        final String reason;
        if (message != null && message.startsWith("SESSION")) {
            SyncStore.setStatus(ctx, "session"); // o widget avisa para entrar de novo no app
            reason = "sessão expirada";
        } else {
            reason = shorten(message);
        }
        main.post(() -> failNow(reason));
    }

    /** Ponte chamada pelo JavaScript injetado (em outra thread). */
    public final class Bridge {
        @JavascriptInterface
        public void done(final String code, final String json) {
            if (!nonce.equals(code) || !started || done) return; // chamada que não é do nosso script
            new Thread(() -> applyResult(json), "bg-sync-apply").start();
        }

        @JavascriptInterface
        public void fail(final String code, final String message) {
            if (!nonce.equals(code) || !started || done) return;
            applyFailure(message);
        }
    }
}
