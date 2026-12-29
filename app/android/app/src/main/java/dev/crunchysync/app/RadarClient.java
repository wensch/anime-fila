package dev.crunchysync.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Manda ao Radar de Animes o que foi visto (série, temporada, episódio e data). O código guardado
 * aqui só serve para isso: não lê a lista nem entra na conta do Radar. Nada da conta da Crunchyroll
 * é enviado.
 */
final class RadarClient {
    /** Endereço fixo: o código do aparelho nunca vai para outro lugar. */
    private static final String URL_RADAR = "https://isekanto.mawen.app/api/crunchy";
    private static final String PREFS = "crunchysync_radar";
    private static final int MAX_ROUNDS = 12;

    private RadarClient() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean validToken(String t) {
        return t != null && t.matches("[A-Za-z0-9_-]{40,60}");
    }

    static boolean connected(Context ctx) {
        return prefs(ctx).getString("token", null) != null;
    }

    static void connect(Context ctx, String token) {
        prefs(ctx).edit().clear().putString("token", token).apply();
    }

    static void disconnect(Context ctx) {
        prefs(ctx).edit().clear().apply();
    }

    static JSONObject status(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONObject o = new JSONObject();
        try {
            o.put("connected", p.getString("token", null) != null);
            o.put("lastOk", p.getLong("lastOk", 0L));
            o.put("changed", p.getInt("changed", 0));
            o.put("doubts", p.getInt("doubts", 0));
            o.put("error", p.getString("error", ""));
        } catch (Exception ignored) {
            // só tipos simples: não acontece
        }
        return o;
    }

    /**
     * Envia, se algo mudou desde o último envio (`force` manda de novo). Fora da thread principal.
     * O Radar resolve as séries novas aos poucos: repete enquanto sobrar e estiver diminuindo.
     */
    static synchronized void send(Context ctx, String data, boolean force) {
        SharedPreferences p = prefs(ctx);
        String token = p.getString("token", null);
        if (token == null || data == null || data.isEmpty()) return;
        String mark = data.length() + ":" + data.hashCode();
        // Com dúvidas abertas, pergunta de novo: a pessoa pode ter resolvido no site, e o número daqui ficaria velho.
        if (!force && mark.equals(p.getString("mark", "")) && p.getInt("doubts", 0) == 0) return;
        try {
            int changed = 0;
            int before = Integer.MAX_VALUE;
            JSONObject r = null;
            for (int i = 0; i < MAX_ROUNDS; i++) {
                r = post(token, data);
                changed += r.optInt("changed", 0);
                int left = r.optInt("left", 0);
                if (left == 0 || left >= before) break;
                before = left;
            }
            // Desconectou (ou trocou) enquanto enviava: não grava por cima.
            if (!token.equals(p.getString("token", null))) return;
            boolean complete = r.optInt("left", 0) == 0;
            p.edit().putString("mark", complete ? mark : "").putLong("lastOk", System.currentTimeMillis())
                    .putInt("changed", changed).putInt("doubts", r.optInt("doubts", 0)).putString("error", "").apply();
        } catch (Refused e) {
            if (token.equals(p.getString("token", null))) {
                p.edit().remove("token").putString("error", "O Isekanto não reconhece mais este aparelho. Conecte de novo.").apply();
            }
        } catch (Exception e) {
            p.edit().putString("error", "A conexão caiu no meio do envio. O app continua de onde parou, sozinho.").apply();
        }
    }

    private static final class Refused extends Exception {}

    private static JSONObject post(String token, String data) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(URL_RADAR).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setInstanceFollowRedirects(false); // o código não segue para outro endereço
            c.setConnectTimeout(15_000);
            c.setReadTimeout(65_000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Authorization", "Radar " + token);
            byte[] body = new JSONObject().put("d", data).toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            int code = c.getResponseCode();
            if (code == 401) throw new Refused();
            if (code != 200) throw new java.io.IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[4096];
                int n;
                while ((n = in.read(b)) > 0 && buf.size() < 100_000) buf.write(b, 0, n);
                return new JSONObject(buf.toString("UTF-8"));
            }
        } finally {
            c.disconnect();
        }
    }
}
