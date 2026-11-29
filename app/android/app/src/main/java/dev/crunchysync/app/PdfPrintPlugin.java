package dev.crunchysync.app;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Abre a impressão do Android para uma página HTML montada pelo app: o usuário escolhe "Salvar como
 * PDF" (ou outra impressora) e onde guardar. As imagens (https) são carregadas pelo próprio WebView.
 */
@CapacitorPlugin(name = "PdfPrint")
public class PdfPrintPlugin extends Plugin {
    /** Mantido vivo enquanto o sistema lê o conteúdo para gerar o PDF. */
    private WebView printView;

    @PluginMethod
    public void print(final PluginCall call) {
        final String html = call.getString("html");
        final String title = call.getString("title", "CrunchySync");
        if (html == null || html.isEmpty()) {
            call.reject("html ausente");
            return;
        }
        final Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                final WebView wv = new WebView(activity);
                wv.getSettings().setJavaScriptEnabled(false);
                final boolean[] printed = {false};
                wv.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(final WebView view, String url) {
                        if (printed[0]) return;
                        printed[0] = true;
                        // Pequena espera para as imagens terminarem de desenhar.
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            try {
                                PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                                PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(title);
                                PrintAttributes attrs = new PrintAttributes.Builder()
                                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                        .setMinMargins(new PrintAttributes.Margins(500, 500, 500, 500))
                                        .build();
                                pm.print(title, adapter, attrs);
                                call.resolve();
                            } catch (Exception e) {
                                call.reject("Não foi possível abrir a impressão: " + e.getMessage());
                            }
                        }, 800);
                    }
                });
                printView = wv;
                wv.loadDataWithBaseURL("https://www.crunchyroll.com/", html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                call.reject("Não foi possível preparar o PDF: " + e.getMessage());
            }
        });
    }
}
