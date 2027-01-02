package dev.crunchysync.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.util.AtomicFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Mudança do app de nome interno (dev.crunchysync.app para app.mawen.crunchysync): para o Android são
 * dois apps, e nada passa de um para o outro sozinho. O antigo deixa uma cópia do histórico pronta; o
 * novo lê essa cópia ({@link MoveProvider}) e oferece desinstalar o antigo.
 */
@CapacitorPlugin(name = "Move")
public class MovePlugin extends Plugin {
    static final String OLD_PACKAGE = "dev.crunchysync.app";

    static File file(Context ctx) {
        return new File(ctx.getFilesDir(), "mudanca.json");
    }

    private boolean isOld() {
        return OLD_PACKAGE.equals(getContext().getPackageName());
    }

    /** O app antigo está instalado e é mesmo o nosso (mesma assinatura)? */
    private boolean oldInstalled() {
        PackageManager pm = getContext().getPackageManager();
        return !isOld()
                && pm.checkSignatures(getContext().getPackageName(), OLD_PACKAGE) == PackageManager.SIGNATURE_MATCH;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("isOld", isOld());
        r.put("oldInstalled", oldInstalled());
        call.resolve(r);
    }

    /** No app antigo: guarda a cópia do histórico (sem `data`, apaga). */
    @PluginMethod
    public void save(PluginCall call) {
        String data = call.getString("data");
        AtomicFile f = new AtomicFile(file(getContext()));
        if (data == null) {
            f.delete();
            call.resolve();
            return;
        }
        FileOutputStream out = null;
        try {
            out = f.startWrite();
            out.write(data.getBytes(StandardCharsets.UTF_8));
            f.finishWrite(out);
            call.resolve();
        } catch (IOException e) {
            if (out != null) f.failWrite(out);
            call.reject("Não foi possível guardar a cópia: " + e.getMessage());
        }
    }

    /** No app novo: lê a cópia do antigo; `data` nulo se ele não tem uma. */
    @PluginMethod
    public void read(PluginCall call) {
        JSObject r = new JSObject();
        if (!oldInstalled()) {
            call.resolve(r);
            return;
        }
        try (InputStream in = getContext().getContentResolver()
                .openInputStream(Uri.parse("content://" + OLD_PACKAGE + ".mudanca/historico"))) {
            if (in != null) {
                ByteArrayOutputStream all = new ByteArrayOutputStream();
                byte[] buf = new byte[32 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) all.write(buf, 0, n);
                r.put("data", new String(all.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch (IOException | SecurityException e) {
            // O antigo é de antes desta cópia existir, ou nunca carregou o histórico.
        }
        call.resolve(r);
    }

    /** Abre a confirmação do Android para desinstalar o app antigo. */
    @PluginMethod
    public void uninstallOld(PluginCall call) {
        if (oldInstalled()) {
            Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + OLD_PACKAGE));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        }
        call.resolve();
    }
}
