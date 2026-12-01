package com.alfredo.stickers;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/**
 * Proveedor que WhatsApp consulta para leer nuestros packs.
 * A diferencia del ejemplo oficial (packs fijos en assets/), aquí los packs se crean
 * desde la app: viven en files/packs/<id>/pack.json + archivos .webp + tray.png.
 * Los nombres de columnas y rutas NO se pueden cambiar: son el contrato con WhatsApp.
 */
public class StickerContentProvider extends ContentProvider {
    private static final String TAG = "StickerProvider";
    public static final String AUTHORITY = "com.alfredo.stickers.stickercontentprovider";

    private static final String METADATA = "metadata";
    private static final String STICKERS = "stickers";
    private static final String STICKERS_ASSET = "stickers_asset";

    private static final int METADATA_CODE = 1;
    private static final int METADATA_CODE_FOR_SINGLE_PACK = 2;
    private static final int STICKERS_CODE = 3;
    private static final int STICKERS_ASSET_CODE = 4;

    private static final UriMatcher MATCHER = new UriMatcher(UriMatcher.NO_MATCH);

    static {
        MATCHER.addURI(AUTHORITY, METADATA, METADATA_CODE);
        MATCHER.addURI(AUTHORITY, METADATA + "/*", METADATA_CODE_FOR_SINGLE_PACK);
        MATCHER.addURI(AUTHORITY, STICKERS + "/*", STICKERS_CODE);
        MATCHER.addURI(AUTHORITY, STICKERS_ASSET + "/*/*", STICKERS_ASSET_CODE);
    }

    // --- Modelo mínimo leído de pack.json ---
    static class Sticker {
        String file;
        String emojis;
        String a11y;
    }

    static class Pack {
        String identifier, name, publisher, tray, version;
        boolean animated;
        List<Sticker> stickers = new ArrayList<>();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    private File packsDir() {
        return new File(getContext().getFilesDir(), "packs");
    }

    private static boolean safeName(String s) {
        return !TextUtils.isEmpty(s) && !s.contains("/") && !s.contains("..");
    }

    @Nullable
    private Pack readPack(String id) {
        if (!safeName(id)) return null;
        File f = new File(new File(packsDir(), id), "pack.json");
        if (!f.isFile()) return null;
        try {
            JSONObject o = new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
            Pack p = new Pack();
            p.identifier = o.getString("identifier");
            p.name = o.getString("name");
            p.publisher = o.optString("publisher", "Stickers");
            p.tray = o.optString("tray", "tray.png");
            p.animated = o.optBoolean("animated", false);
            p.version = String.valueOf(o.optInt("version", 1));
            JSONArray arr = o.optJSONArray("stickers");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject s = arr.getJSONObject(i);
                    Sticker st = new Sticker();
                    st.file = s.getString("file");
                    JSONArray em = s.optJSONArray("emojis");
                    List<String> list = new ArrayList<>();
                    if (em != null) for (int j = 0; j < em.length(); j++) list.add(em.getString(j));
                    st.emojis = TextUtils.join(",", list);
                    st.a11y = s.optString("a11y", "");
                    p.stickers.add(st);
                }
            }
            return p;
        } catch (Exception e) {
            Log.e(TAG, "pack.json roto: " + f, e);
            return null;
        }
    }

    private List<Pack> readAllPacks() {
        List<Pack> out = new ArrayList<>();
        File[] dirs = packsDir().listFiles();
        if (dirs == null) return out;
        for (File d : dirs) {
            if (!d.isDirectory()) continue;
            Pack p = readPack(d.getName());
            if (p != null) out.add(p);
        }
        return out;
    }

    @Override
    public Cursor query(@NonNull Uri uri, @Nullable String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        switch (MATCHER.match(uri)) {
            case METADATA_CODE:
                return packInfo(uri, readAllPacks());
            case METADATA_CODE_FOR_SINGLE_PACK: {
                List<Pack> list = new ArrayList<>();
                Pack p = readPack(uri.getLastPathSegment());
                if (p != null) list.add(p);
                return packInfo(uri, list);
            }
            case STICKERS_CODE:
                return stickersOf(uri, readPack(uri.getLastPathSegment()));
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    private Cursor packInfo(Uri uri, List<Pack> packs) {
        MatrixCursor c = new MatrixCursor(new String[]{
                "sticker_pack_identifier", "sticker_pack_name", "sticker_pack_publisher",
                "sticker_pack_icon", "android_play_store_link", "ios_app_download_link",
                "sticker_pack_publisher_email", "sticker_pack_publisher_website",
                "sticker_pack_privacy_policy_website", "sticker_pack_license_agreement_website",
                "image_data_version", "whatsapp_will_not_cache_stickers", "animated_sticker_pack",
        });
        for (Pack p : packs) {
            c.newRow()
                    .add(p.identifier).add(p.name).add(p.publisher).add(p.tray)
                    .add("").add("").add("").add("").add("").add("")
                    .add(p.version).add(0).add(p.animated ? 1 : 0);
        }
        c.setNotificationUri(getContext().getContentResolver(), uri);
        return c;
    }

    private Cursor stickersOf(Uri uri, @Nullable Pack p) {
        MatrixCursor c = new MatrixCursor(new String[]{"sticker_file_name", "sticker_emoji", "sticker_accessibility_text"});
        if (p != null) {
            for (Sticker s : p.stickers) c.addRow(new Object[]{s.file, s.emojis, s.a11y});
        }
        c.setNotificationUri(getContext().getContentResolver(), uri);
        return c;
    }

    @Nullable
    @Override
    public AssetFileDescriptor openAssetFile(@NonNull Uri uri, @NonNull String mode) {
        if (MATCHER.match(uri) != STICKERS_ASSET_CODE) return null;
        List<String> seg = uri.getPathSegments();
        if (seg.size() != 3) return null;
        String id = seg.get(1), file = seg.get(2);
        Pack p = readPack(id);
        if (p == null || !safeName(file)) return null;
        // Solo servimos archivos que estén declarados en el pack
        boolean listed = file.equals(p.tray);
        for (Sticker s : p.stickers) if (file.equals(s.file)) listed = true;
        if (!listed) return null;
        File f = new File(new File(packsDir(), id), file);
        try {
            ParcelFileDescriptor pfd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
            return new AssetFileDescriptor(pfd, 0, f.length());
        } catch (Exception e) {
            Log.e(TAG, "No puedo abrir " + f, e);
            return null;
        }
    }

    @Override
    public String getType(@NonNull Uri uri) {
        switch (MATCHER.match(uri)) {
            case METADATA_CODE:
                return "vnd.android.cursor.dir/vnd." + AUTHORITY + "." + METADATA;
            case METADATA_CODE_FOR_SINGLE_PACK:
                return "vnd.android.cursor.item/vnd." + AUTHORITY + "." + METADATA;
            case STICKERS_CODE:
                return "vnd.android.cursor.dir/vnd." + AUTHORITY + "." + STICKERS;
            case STICKERS_ASSET_CODE:
                return uri.getLastPathSegment().endsWith(".png") ? "image/png" : "image/webp";
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    @Override
    public Uri insert(@NonNull Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }

    @Override
    public int delete(@NonNull Uri uri, String s, String[] a) { throw new UnsupportedOperationException(); }

    @Override
    public int update(@NonNull Uri uri, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
