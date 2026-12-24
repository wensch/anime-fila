package dev.crunchysync.app;

import android.content.Context;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

/** Ligação com o Radar de Animes: guarda o código do aparelho e envia o que foi visto. */
@CapacitorPlugin(name = "Radar")
public class RadarPlugin extends Plugin {
    private void reply(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(RadarClient.status(getContext())));
        } catch (JSONException e) {
            call.reject("estado inválido");
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        reply(call);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String token = call.getString("token");
        if (!RadarClient.validToken(token)) {
            call.reject("código inválido");
            return;
        }
        RadarClient.connect(getContext(), token);
        reply(call);
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        RadarClient.disconnect(getContext());
        reply(call);
    }

    /** Volta para onde a pessoa estava (o Radar, no navegador). */
    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void send(final PluginCall call) {
        final Context ctx = getContext().getApplicationContext();
        final String data = call.getString("data", "");
        final boolean force = Boolean.TRUE.equals(call.getBoolean("force", false));
        new Thread(() -> {
            RadarClient.send(ctx, data, force);
            reply(call);
        }, "radar-send").start();
    }
}
