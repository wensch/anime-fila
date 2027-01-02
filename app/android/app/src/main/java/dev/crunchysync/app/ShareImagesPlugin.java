package dev.crunchysync.app;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.WindowManager;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Abre o "Compartilhar" do Android com as imagens ou o vídeo do recap. Vão com o tipo exato, para
 * WhatsApp e Instagram aparecerem na lista. Só aceita nomes de arquivo de cache/recap/, nunca caminhos.
 */
@CapacitorPlugin(name = "ShareImages")
public class ShareImagesPlugin extends Plugin {
    static boolean validName(String name) {
        return name != null && name.matches("[a-z0-9-]{1,60}\\.(jpg|mp4)");
    }

    @PluginMethod
    public void keepScreenOn(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        Context ctx = getContext();
        ArrayList<Uri> uris = new ArrayList<>();
        boolean video = false;
        try {
            JSArray names = call.getArray("names");
            List<String> list = names == null ? new ArrayList<>() : names.toList();
            File dir = new File(ctx.getCacheDir(), "recap");
            for (String name : list) {
                File f = new File(dir, name);
                if (!validName(name) || !f.isFile()) {
                    call.reject("Imagem inválida");
                    return;
                }
                video |= name.endsWith(".mp4");
                uris.add(FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f));
            }
        } catch (JSONException | IllegalArgumentException e) {
            call.reject("Lista de imagens inválida");
            return;
        }
        if (uris.isEmpty()) {
            call.reject("Nenhuma imagem");
            return;
        }
        Intent send = new Intent(uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
        send.setType(video ? "video/mp4" : "image/jpeg");
        if (uris.size() > 1) send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        else send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
        // A permissão de leitura acompanha o ClipData (é ele que o seletor do Android repassa).
        ClipData clip = ClipData.newRawUri("", uris.get(0));
        for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
        send.setClipData(clip);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            Intent chooser = Intent.createChooser(send, "Compartilhar o recap");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Não foi possível compartilhar: " + e.getMessage());
        }
    }
}
