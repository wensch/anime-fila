package dev.crunchysync.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;

/** Com a economia de bateria ligada, o Android corta a internet de quem não está liberado. */
final class Battery {
    private Battery() {}

    /** A pessoa já liberou o app para funcionar fechado ("Sem restrições"). */
    static boolean allowed(Context ctx) {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }

    static boolean blocks(Context ctx) {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isPowerSaveMode() && !allowed(ctx);
    }

    /** Abre a pergunta do próprio Android; se o aparelho não a tem, a lista de apps liberados. */
    @SuppressLint("BatteryLife") // app pessoal, fora da Play Store: buscar em segundo plano é a função dele
    static void ask(Activity activity) {
        try {
            activity.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + activity.getPackageName())));
        } catch (RuntimeException e) {
            activity.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        }
    }
}
