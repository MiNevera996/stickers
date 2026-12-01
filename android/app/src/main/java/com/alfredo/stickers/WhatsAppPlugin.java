package com.alfredo.stickers;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Puente JS → WhatsApp: comprobar instalación y lanzar "Añadir pack". */
@CapacitorPlugin(name = "WhatsApp")
public class WhatsAppPlugin extends Plugin {
    private static final String CONSUMER = "com.whatsapp";
    private static final String BUSINESS = "com.whatsapp.w4b";

    private boolean installed(String pkg) {
        try {
            ApplicationInfo ai = getContext().getPackageManager().getApplicationInfo(pkg, 0);
            return ai.enabled;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /** Pregunta a WhatsApp si ya tiene el pack (mismo mecanismo que el ejemplo oficial). */
    private boolean packAddedIn(String pkg, String id) {
        if (!installed(pkg)) return false;
        Context ctx = getContext();
        String authority = pkg + ".provider.sticker_whitelist_check";
        ProviderInfo pi = ctx.getPackageManager().resolveContentProvider(authority, PackageManager.GET_META_DATA);
        if (pi == null) return false;
        Uri q = new Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(authority)
                .appendPath("is_whitelisted")
                .appendQueryParameter("authority", StickerContentProvider.AUTHORITY)
                .appendQueryParameter("identifier", id).build();
        try (Cursor c = ctx.getContentResolver().query(q, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getInt(c.getColumnIndexOrThrow("result")) == 1;
            }
        } catch (Exception ignored) { }
        return false;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("whatsapp", installed(CONSUMER));
        r.put("business", installed(BUSINESS));
        String id = call.getString("id");
        if (id != null) {
            r.put("added", packAddedIn(CONSUMER, id) || packAddedIn(BUSINESS, id));
        }
        call.resolve(r);
    }

    @PluginMethod
    public void addPack(PluginCall call) {
        String id = call.getString("id");
        String name = call.getString("name");
        if (id == null || name == null) { call.reject("Faltan id/name"); return; }

        String pkg = installed(CONSUMER) ? CONSUMER : (installed(BUSINESS) ? BUSINESS : null);
        if (pkg == null) { call.reject("WhatsApp no está instalado", "NO_WHATSAPP"); return; }

        Intent intent = new Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK");
        intent.putExtra("sticker_pack_id", id);
        intent.putExtra("sticker_pack_authority", StickerContentProvider.AUTHORITY);
        intent.putExtra("sticker_pack_name", name);
        intent.setPackage(pkg);
        try {
            startActivityForResult(call, intent, "addPackResult");
        } catch (Exception e) {
            call.reject("No se pudo abrir WhatsApp: " + e.getMessage(), "NO_WHATSAPP");
        }
    }

    @ActivityCallback
    private void addPackResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK) {
            r.put("added", true);
            call.resolve(r);
            return;
        }
        Intent data = result.getData();
        String err = data != null ? data.getStringExtra("validation_error") : null;
        if (err != null) {
            call.reject(err, "VALIDATION");
        } else {
            r.put("added", false);  // el usuario canceló
            call.resolve(r);
        }
    }
}
